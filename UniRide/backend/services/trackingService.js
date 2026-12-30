'use strict';
const config = require('../config');
const db = require('./db');
const { getRealtimeDb } = require('./firebase');
const { haversineKm, getEta } = require('./routingService');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

// Compute nearest upcoming stop and ETAs along the route stops
function computeEta(lat, lng, stops = [], speedKmh = 28) {
  if (!Array.isArray(stops) || !stops.length) return { nextStop: null, distanceKm: null, etaMinutes: null, stopEtas: [] };
  const effectiveSpeed = Math.max(Number(speedKmh) || 0, 15); // fallback city bus speed 15-28 km/h
  let nearestIdx = 0;
  let nearestDist = Infinity;
  stops.forEach((s, i) => {
    const d = haversineKm(lat, lng, Number(s.lat), Number(s.lng));
    if (d < nearestDist) {
      nearestDist = d;
      nearestIdx = i;
    }
  });
  // If bus is essentially at nearestIdx (< 0.12 km) and there's a next stop, target nextIdx
  const targetIdx = nearestDist < 0.12 && nearestIdx < stops.length - 1 ? nearestIdx + 1 : nearestIdx;
  const stopEtas = [];
  let cumulativeKm = 0;
  for (let i = targetIdx; i < stops.length; i++) {
    if (i === targetIdx) {
      cumulativeKm = haversineKm(lat, lng, Number(stops[i].lat), Number(stops[i].lng));
    } else {
      cumulativeKm += haversineKm(
        Number(stops[i - 1].lat), Number(stops[i - 1].lng),
        Number(stops[i].lat), Number(stops[i].lng)
      );
    }
    const mins = Math.max(1, Math.round((cumulativeKm / effectiveSpeed) * 60));
    stopEtas.push({
      index: i,
      name: stops[i].name,
      type: stops[i].type || 'both',
      distanceKm: Number(cumulativeKm.toFixed(2)),
      etaMinutes: mins,
      estimatedArrival: new Date(Date.now() + mins * 60000).toISOString()
    });
  }
  const first = stopEtas[0] || null;
  return {
    nextStop: first ? first.name : null,
    distanceKm: first ? first.distanceKm : null,
    etaMinutes: first ? first.etaMinutes : null,
    stopEtas
  };
}

async function readAllRaw() {
  const rtdb = getRealtimeDb();
  if (rtdb) {
    try {
      const snap = await rtdb.ref('liveLocations').once('value');
      const val = snap.val() || {};
      return Object.entries(val).map(([busId, entry]) => ({ ...entry, id: busId, busId }));
    } catch (e) {
      console.warn('RTDB read failed, using local fallback:', e.message);
    }
  }
  return db.list('liveLocations');
}

async function writeLocation(busId, payload) {
  await db.set('liveLocations', busId, payload);
  const rtdb = getRealtimeDb();
  if (rtdb) {
    try {
      await rtdb.ref(`liveLocations/${busId}`).set(payload);
    } catch (e) {
      console.warn('RTDB write failed, saved locally:', e.message);
    }
  }
}

async function updateLocation(user, body = {}) {
  const busId = v.required(body.busId, 'Bus');
  const bus = await db.get('buses', busId);
  if (!bus) throw new HttpError(404, 'Bus not found.');
  const lat = v.num(body.lat, 'Latitude', -90, 90);
  const lng = v.num(body.lng, 'Longitude', -180, 180);
  const speedKmh = body.speedKmh !== undefined && body.speedKmh !== '' ? v.num(body.speedKmh, 'Speed (km/h)', 0, 160) : 25;
  const heading = body.heading !== undefined && body.heading !== '' ? v.num(body.heading, 'Heading', 0, 360) : 0;
  const tripId = body.tripId ? String(body.tripId) : null;

  // Drivers/helpers can only update buses assigned to their trip unless officer/admin
  if (!v.OFFICER_ROLES.includes(user.role) && tripId) {
    const trip = await db.get('trips', tripId);
    if (!trip) throw new HttpError(404, 'Trip not found.');
    if (trip.driverId !== user.id && trip.conductorId !== user.id) {
      throw new HttpError(403, 'You are not assigned to this trip.');
    }
  }

  let routeId = body.routeId ? String(body.routeId) : null;
  if (tripId) {
    const trip = await db.get('trips', tripId);
    if (trip) routeId = trip.routeId;
  }

  const record = {
    busId,
    tripId,
    routeId,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    speedKmh: Number(speedKmh.toFixed(1)),
    heading: Number(heading.toFixed(0)),
    active: body.active !== false,
    simulated: body.simulated === true,
    updatedBy: user.id,
    updatedByName: `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.studentId,
    updatedAt: new Date().toISOString()
  };

  await writeLocation(busId, record);
  return enrichOne(record);
}

async function stopTracking(user, body = {}) {
  const busId = v.required(body.busId, 'Bus');
  const existing = await db.get('liveLocations', busId);
  if (!existing) return { busId, active: false };
  const updated = { ...existing, active: false, speedKmh: 0, updatedAt: new Date().toISOString() };
  await writeLocation(busId, updated);
  return updated;
}

async function enrichOne(loc) {
  const [bus, route, trip] = await Promise.all([
    db.get('buses', loc.busId),
    loc.routeId ? db.get('routes', loc.routeId) : null,
    loc.tripId ? db.get('trips', loc.tripId) : null
  ]);
  const eta = computeEta(loc.lat, loc.lng, route?.stops || [], loc.speedKmh || 25);
  let etaSource = 'haversine';
  // Use cached backend OSRM ETA for the next stop when available
  if (eta.stopEtas && eta.stopEtas.length && route && route.stops) {
    const nextStopObj = route.stops[eta.stopEtas[0].index];
    if (nextStopObj) {
      const osrmEta = await getEta(loc.lat, loc.lng, nextStopObj.lat, nextStopObj.lng, { speedKmh: loc.speedKmh || 25 });
      eta.etaMinutes = osrmEta.durationMin;
      eta.distanceKm = osrmEta.distanceKm;
      eta.stopEtas[0].etaMinutes = osrmEta.durationMin;
      eta.stopEtas[0].distanceKm = osrmEta.distanceKm;
      eta.stopEtas[0].estimatedArrival = new Date(Date.now() + osrmEta.durationMin * 60000).toISOString();
      etaSource = osrmEta.source;
    }
  }
  return {
    ...loc,
    busName: bus?.name || loc.busId,
    fleet: bus?.fleet || null,
    capacity: bus?.capacity || 0,
    femaleOnly: bus?.femaleOnly === true,
    routeName: route?.name || null,
    routeColor: route?.color || '#0066d6',
    stops: route?.stops || [],
    tripDate: trip?.date || null,
    tripTime: trip?.time || null,
    tripStatus: trip?.status || null,
    delayMinutes: trip?.delayMinutes || 0,
    etaSource,
    ...eta
  };
}

async function listLive({ includeInactive = false } = {}) {
  const [raw, buses, routes, trips] = await Promise.all([
    readAllRaw(),
    db.list('buses'),
    db.list('routes'),
    db.list('trips')
  ]);
  const busMap = new Map(buses.map((b) => [b.id, b]));
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const tripMap = new Map(trips.map((t) => [t.id, t]));

  return raw
    .filter((loc) => includeInactive || loc.active !== false)
    .map((loc) => {
      const bus = busMap.get(loc.busId);
      const route = loc.routeId ? routeMap.get(loc.routeId) : null;
      const trip = loc.tripId ? tripMap.get(loc.tripId) : null;
      const eta = computeEta(loc.lat, loc.lng, route?.stops || [], loc.speedKmh || 25);
      return {
        ...loc,
        busName: bus?.name || loc.busId,
        fleet: bus?.fleet || null,
        capacity: bus?.capacity || 0,
        femaleOnly: bus?.femaleOnly === true,
        routeName: route?.name || null,
        routeColor: route?.color || '#0066d6',
        stops: route?.stops || [],
        tripDate: trip?.date || null,
        tripTime: trip?.time || null,
        tripStatus: trip?.status || null,
        delayMinutes: trip?.delayMinutes || 0,
        ...eta
      };
    })
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

async function getBusLocation(busId) {
  const loc = await db.get('liveLocations', String(busId));
  if (!loc) throw new HttpError(404, 'No live location found for this bus.');
  return enrichOne(loc);
}

function getClientConfig() {
  return {
    source: config.firebase.rtdbEnabled ? 'firebase-rtdb' : 'local-api',
    pollIntervalMs: 4000,
    tileUrl: config.tileUrl,
    routingEndpoint: '/api/v1/routing',
    firebase: config.firebase.rtdbEnabled ? {
      apiKey: config.firebase.apiKey,
      databaseURL: config.firebase.databaseURL,
      projectId: config.firebase.projectId
    } : null
  };
}

module.exports = { haversineKm, computeEta, updateLocation, stopTracking, listLive, getBusLocation, getClientConfig };
