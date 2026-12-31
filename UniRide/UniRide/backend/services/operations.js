'use strict';
// Day-to-day running: duty roster, boarding, tracking, delays, notifications and analytics
const db = require('./db');
const location = require('./location');
const notify = require('./notify');
const audit = require('./audit');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

const isStaff = (u) => u.role === 'admin' || u.role === 'transport_officer';
const byTime = (a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`);
const fullName = (u) => (u ? `${u.firstName} ${u.lastName}` : '-');
const index = async (name) => new Map((await db.list(name)).map((r) => [r.id, r]));
const today = () => new Date(Date.now() + 6 * 3600000).toISOString().slice(0, 10); // Bangladesh date

async function getTrip(id) {
  const trip = await db.get('trips', String(id));
  if (!trip) throw new HttpError(404, 'Trip not found.');
  return trip;
}

// Staff may act on any trip; a driver or conductor only on their own
async function ownTrip(user, id, key) {
  const trip = await getTrip(id);
  if (!isStaff(user) && trip[key] !== user.id) throw new HttpError(403, 'This trip is not assigned to you.');
  if (trip.status !== 'scheduled') v.fail('This trip was cancelled.');
  return trip;
}

// All trips with names and seat counts filled in
async function tripList() {
  const [trips, routes, buses, users, bookings] = await Promise.all(
    ['trips', 'routes', 'buses', 'users', 'bookings'].map((n) => db.list(n)));
  const find = (list, id) => list.find((r) => r.id === id);
  return trips.sort(byTime).map((t) => {
    const route = find(routes, t.routeId);
    const bus = find(buses, t.busId);
    const riders = bookings.filter((b) => b.tripId === t.id && b.status === 'booked');
    return {
      id: t.id, date: t.date, time: t.time, status: t.status, delayMinutes: t.delayMinutes || 0,
      routeId: t.routeId, route: route?.name || '-', stops: route?.stops || [], bus: bus?.name || '-',
      capacity: bus?.capacity || 0, booked: riders.length, boarded: riders.filter((b) => b.boardedAt).length,
      driverId: t.driverId, conductorId: t.conductorId,
      driver: fullName(find(users, t.driverId)), conductor: fullName(find(users, t.conductorId))
    };
  });
}

const duty = async (user) => (await tripList())
  .filter((t) => t.date >= today() && (t.driverId === user.id || t.conductorId === user.id));

async function manifest(user, tripId) {
  const trip = await ownTrip(user, tripId, 'conductorId');
  const users = await index('users');
  return (await db.list('bookings'))
    .filter((b) => b.tripId === trip.id && b.status === 'booked')
    .sort((a, b) => a.seat - b.seat)
    .map((b) => ({ seat: b.seat, studentId: users.get(b.userId)?.studentId || '-', name: fullName(users.get(b.userId)), boardedAt: b.boardedAt || null }));
}

// code is an RFID card number or a University ID, typed in because there is no reader
async function board(user, tripId, body = {}) {
  const trip = await ownTrip(user, tripId, 'conductorId');
  const code = v.text(body.code);
  if (!/^[A-Za-z0-9-]{1,32}$/.test(code)) v.fail('Enter a card number or University ID.');
  const card = await db.get('cards', code.toUpperCase());
  if (card && card.status !== 'active') v.fail('This card has been revoked.');
  const riders = await db.list('users');
  const rider = card ? riders.find((u) => u.id === card.userId)
    : riders.find((u) => u.studentId.toLowerCase() === code.toLowerCase());
  if (!rider) v.fail('No rider matches this card or ID.');
  if (rider.active === false) v.fail('This account is disabled.');
  const booking = (await db.list('bookings')).find((b) => b.tripId === trip.id && b.userId === rider.id && b.status === 'booked');
  if (!booking) v.fail(`${fullName(rider)} has no booking on this trip.`);
  if (booking.boardedAt) throw new HttpError(409, `${fullName(rider)} already boarded.`);
  await db.update('bookings', booking.id, { boardedAt: new Date().toISOString() });
  await audit.record(user, 'boarding', booking.id, `seat ${booking.seat}`);
  return { name: fullName(rider), seat: booking.seat };
}

async function share(user, tripId, body = {}) {
  const trip = await ownTrip(user, tripId, 'driverId');
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (typeof body.lat !== 'number' || typeof body.lng !== 'number' || !(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) v.fail('Invalid position.');
  await location.set(trip.id, { lat, lng, at: Date.now() });
}

async function stopSharing(user, tripId) {
  const trip = await getTrip(tripId);
  if (!isStaff(user) && trip.driverId !== user.id) throw new HttpError(403, 'This trip is not assigned to you.');
  await location.remove(trip.id);
}

function km(a, b) {
  const rad = (d) => d * Math.PI / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// Buses that reported in the last two minutes. ETA is a rough figure at 20 km/h in a straight line.
async function tracking() {
  const trips = await tripList();
  return (await location.list()).filter((p) => Date.now() - p.at < 120000).flatMap((p) => {
    const trip = trips.find((t) => t.id === p.id && t.status === 'scheduled');
    if (!trip || !trip.stops.length) return [];
    const last = trip.stops[trip.stops.length - 1];
    return [{ tripId: trip.id, route: trip.route, bus: trip.bus, time: trip.time, delayMinutes: trip.delayMinutes,
      lat: p.lat, lng: p.lng, to: last.name, etaMinutes: Math.round(km(p, last) / 20 * 60) }];
  });
}

async function reportDelay(user, tripId, body = {}) {
  const trip = await ownTrip(user, tripId, 'driverId');
  const minutes = v.int(body.minutes, 'Delay (minutes)', 1, 600);
  const reason = v.text(body.reason).slice(0, 200);
  await db.update('trips', trip.id, { delayMinutes: minutes });
  const route = await db.get('routes', trip.routeId);
  await notify.send(`${route?.name || 'Bus'} delayed ${minutes} min`, `${trip.date} ${trip.time} trip. ${reason}`.trim(),
    { routeId: trip.routeId, tripId: trip.id });
  await audit.record(user, 'trip.delay', trip.id, `${minutes} min`);
}

async function notifications(user) {
  const all = await db.list('notifications');
  const mine = new Set([
    ...(await db.list('bookings')).filter((b) => b.userId === user.id && b.status === 'booked').map((b) => b.tripId),
    ...(await db.list('trips')).filter((t) => t.driverId === user.id || t.conductorId === user.id).map((t) => t.id)
  ]);
  return all.filter((n) => isStaff(user) || (!n.routeId && !n.tripId) ||
    (user.subscriptions || []).includes(n.routeId) || mine.has(n.tripId))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50);
}

async function announce(user, body = {}) {
  const title = v.required(body.title, 'Title');
  const message = v.required(body.body, 'Message');
  const routeId = v.text(body.routeId) || null;
  if (routeId && !(await db.get('routes', routeId))) v.fail('Route was not found.');
  await notify.send(title, message, { routeId });
  await audit.record(user, 'announcement', title);
}

async function routes(user) {
  return (await db.list('routes')).map((r) => ({ id: r.id, name: r.name, stops: r.stops, subscribed: (user.subscriptions || []).includes(r.id) }));
}

async function subscribe(user, routeId, body = {}) {
  if (!(await db.get('routes', String(routeId)))) throw new HttpError(404, 'Route not found.');
  const set = new Set(user.subscriptions || []);
  if (body.on === true) set.add(routeId); else set.delete(routeId);
  await db.update('users', user.id, { subscriptions: [...set] });
}

// Road line from OSRM; straight lines between stops if it cannot be reached
async function path(routeId) {
  const route = await db.get('routes', String(routeId));
  if (!route) throw new HttpError(404, 'Route not found.');
  const straight = route.stops.map((s) => [s.lat, s.lng]);
  try {
    const base = process.env.OSRM_BASE_URL || 'https://router.project-osrm.org';
    const points = route.stops.map((s) => `${s.lng},${s.lat}`).join(';');
    const res = await fetch(`${base}/route/v1/driving/${points}?overview=full&geometries=geojson`, { signal: AbortSignal.timeout(4000) });
    const json = await res.json();
    return { road: true, points: json.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]) };
  } catch (e) {
    return { road: false, points: straight };
  }
}

async function analytics() {
  const trips = await tripList();
  const active = trips.filter((t) => t.status === 'scheduled');
  const group = (key, value) => {
    const out = {};
    for (const t of active) out[t[key]] = (out[t[key]] || 0) + value(t);
    return Object.entries(out).map(([label, n]) => ({ label, value: n }));
  };
  const seats = active.reduce((n, t) => n + t.capacity, 0);
  const booked = active.reduce((n, t) => n + t.booked, 0);
  return {
    buses: (await db.list('buses')).length,
    activeTrips: active.filter((t) => t.date === today()).length,
    bookings: booked,
    boarded: active.reduce((n, t) => n + t.boarded, 0),
    occupancy: seats ? Math.round(booked / seats * 100) : 0,
    demand: group('route', (t) => t.booked),
    trend: group('date', (t) => t.booked).slice(-14)
  };
}

module.exports = {
  isStaff, tripList, duty, manifest, board, share, stopSharing, tracking, reportDelay,
  notifications, announce, routes, subscribe, path, analytics
};
