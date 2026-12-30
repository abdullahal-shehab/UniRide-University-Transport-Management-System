'use strict';
const crypto = require('crypto');
const db = require('./db');
const store = require('./userStore');
const audit = require('./audit');
const notifications = require('./notificationService');
const { activeBookings } = require('./bookingService');
const validate = require('../validators/auth');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

const STOP_TYPES = ['both', 'pickup', 'dropoff'];
const TRIP_STATUSES = ['scheduled', 'in_progress', 'delayed', 'completed', 'cancelled'];
const ROUTE_COLORS = ['#0066d6', '#34c759', '#ff9500', '#5856d6', '#ff2d55', '#00a3a3', '#af52de'];

const must = async (name, id, label) =>
  (id && await db.get(name, String(id))) || v.fail(`${label} was not found.`);
const openTrips = async () =>
  (await db.list('trips')).filter((t) => ['scheduled', 'in_progress', 'delayed'].includes(t.status));

/* Users */
async function createUser(actor, body = {}) {
  const user = await store.create(validate.adminAccount(body));
  await audit.record(actor, 'user.create', user.studentId, user.role);
  return user;
}

async function updateUser(actor, id, body = {}) {
  const user = await store.findRaw(id);
  if (!user) throw new HttpError(404, 'User not found.');
  const patch = {};
  if (body.role !== undefined) patch.role = v.oneOf(body.role, v.ROLES, 'role');
  if (body.active !== undefined) patch.active = body.active === true;
  if (body.longDistance !== undefined) patch.longDistance = body.longDistance === true;
  if (body.female !== undefined) patch.female = body.female === true;
  const roleChanges = patch.role !== undefined && patch.role !== user.role;
  if (id === actor.id && (roleChanges || patch.active === false)) {
    v.fail('You cannot disable your own account or change your own role.');
  }
  if ((roleChanges || patch.active === false) && (await openTrips()).some((t) => t.driverId === id || t.conductorId === id)) {
    v.fail('This person is assigned to a scheduled trip. Reassign or cancel the trip first.');
  }
  await db.update('users', id, patch);
  await audit.record(actor, 'user.update', user.studentId, JSON.stringify(patch));
  return store.publicUser({ ...user, ...patch });
}

/* RFID cards: the card number is the record id, so one card has one owner */
async function linkCard(actor, body = {}) {
  const uid = v.text(body.uid).toUpperCase();
  if (!/^[A-Z0-9]{4,32}$/.test(uid)) v.fail('Card number must be 4 to 32 letters or digits.');
  const owner = (await store.list()).find((u) => u.studentId.toLowerCase() === v.text(body.studentId).toLowerCase());
  if (!owner) v.fail('No user has that University ID.');
  const card = { userId: owner.id, studentId: owner.studentId, status: 'active', linkedAt: new Date().toISOString() };
  const existing = await db.get('cards', uid);
  if (existing?.status === 'active') throw new HttpError(409, 'This card is already in use. Revoke it first.');
  if (existing) await db.set('cards', uid, card);
  else if (!(await db.create('cards', uid, card))) throw new HttpError(409, 'This card was just linked. Refresh the list.');
  // Linking a new card replaces the user's old one
  for (const old of await db.list('cards')) {
    if (old.userId === owner.id && old.id !== uid && old.status === 'active') {
      await db.update('cards', old.id, { status: 'revoked' });
      await audit.record(actor, 'card.revoke', old.id, `replaced by ${uid}`);
    }
  }
  await audit.record(actor, 'card.link', uid, owner.studentId);
  return { ...card, id: uid };
}

async function revokeCard(actor, id) {
  const card = await must('cards', id, 'Card');
  await db.update('cards', card.id, { status: 'revoked' });
  await audit.record(actor, 'card.revoke', card.id, card.studentId);
}

/* Buses, routes and trips */
async function bus(body) {
  return {
    name: v.required(body.name, 'Bus name or number'),
    fleet: v.oneOf(body.fleet, ['student', 'faculty'], 'fleet'),
    capacity: v.int(body.capacity, 'Capacity', 1, 100),
    femaleOnly: body.femaleOnly === true,
    plateNumber: v.optionalText(body.plateNumber, 30),
    model: v.optionalText(body.model, 60)
  };
}

// Accepts either array of stop objects OR multiline text:
// "name, latitude, longitude[, type(pickup|dropoff|both), offsetMin, landmark]"
function parseStops(value) {
  let list;
  if (Array.isArray(value)) {
    list = value.map((s, i) => {
      const name = v.text(s?.name);
      const lat = Number(s?.lat);
      const lng = Number(s?.lng);
      if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        v.fail(`Stop ${i + 1} needs a valid name, latitude, and longitude.`);
      }
      const type = STOP_TYPES.includes(s.type) ? s.type : 'both';
      const offsetMin = s.offsetMin !== undefined && s.offsetMin !== '' ? Math.max(0, Math.min(360, Number(s.offsetMin) || 0)) : i * 10;
      const landmark = v.optionalText(s.landmark, 100);
      return { name: name.slice(0, 80), lat, lng, type, offsetMin, ...(landmark ? { landmark } : {}) };
    });
  } else {
    list = v.text(value).split('\n').map((line) => line.trim()).filter(Boolean).map((line, i) => {
      const parts = line.split(',').map((part) => part.trim());
      const [name, lat, lng, rawType, rawOffset, rawLandmark] = parts;
      const ok = name && lat !== undefined && lat !== '' && lng !== undefined && lng !== '' &&
        parts.length <= 6 &&
        Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) &&
        Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180;
      if (!ok) v.fail(`Stop line ${i + 1} must be: name, latitude, longitude`);
      const type = rawType ? (STOP_TYPES.includes(rawType.toLowerCase()) ? rawType.toLowerCase() : 'both') : 'both';
      const offsetMin = rawOffset !== undefined && rawOffset !== '' ? Math.max(0, Math.min(360, Number(rawOffset) || 0)) : i * 10;
      const landmark = rawLandmark ? rawLandmark.slice(0, 100) : '';
      return { name: name.slice(0, 80), lat: Number(lat), lng: Number(lng), type, offsetMin, ...(landmark ? { landmark } : {}) };
    });
  }
  return list.length >= 2 ? list : v.fail('A route needs at least two stops.');
}

async function route(body) {
  const color = v.text(body.color);
  return {
    name: v.required(body.name, 'Route name'),
    description: v.optionalText(body.description, 240),
    color: /^#[0-9a-fA-F]{6}$/.test(color) ? color : ROUTE_COLORS[Math.floor(Math.random() * ROUTE_COLORS.length)],
    stops: parseStops(body.stops)
  };
}

const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

async function detectConflict(data, excludeTripId = null) {
  const dur = Number(data.durationMinutes) || 60;
  const start = minutes(data.time);
  const end = start + dur;
  const trips = await openTrips();
  const conflict = trips.find((t) => {
    if (t.id === excludeTripId || t.date !== data.date) return false;
    const tStart = minutes(t.time);
    const tEnd = tStart + (Number(t.durationMinutes) || 60);
    const overlaps = start < tEnd && end > tStart;
    if (!overlaps) return false;
    return ['busId', 'driverId', 'conductorId'].some((k) => data[k] && t[k] === data[k]);
  });
  if (!conflict) return null;
  const reasons = [];
  if (conflict.busId === data.busId) reasons.push('bus');
  if (conflict.driverId === data.driverId) reasons.push('driver');
  if (conflict.conductorId === data.conductorId) reasons.push('conductor/helper');
  return {
    tripId: conflict.id,
    date: conflict.date,
    time: conflict.time,
    reasons,
    message: `The ${reasons.join(', ')} is already booked for the ${conflict.time} trip.`
  };
}

async function trip(body, id) {
  const existing = id ? await db.get('trips', String(id)) : null;
  const data = {
    routeId: v.required(body.routeId, 'Route'),
    busId: v.required(body.busId, 'Bus'),
    driverId: v.required(body.driverId, 'Driver'),
    conductorId: v.required(body.conductorId, 'Conductor/Helper'),
    date: v.date(body.date, 'date'),
    time: v.time(body.time, 'time'),
    durationMinutes: body.durationMinutes !== undefined && body.durationMinutes !== ''
      ? v.int(body.durationMinutes, 'Duration (minutes)', 15, 480)
      : (existing?.durationMinutes || 60),
    reservedSeats: v.int(body.reservedSeats, 'Reserved seats', 0, 100),
    releaseCutoff: v.int(body.releaseCutoff, 'Release cutoff (minutes)', 0, 1440),
    status: v.oneOf(body.status || 'scheduled', TRIP_STATUSES, 'status'),
    delayMinutes: body.delayMinutes !== undefined && body.delayMinutes !== ''
      ? v.int(body.delayMinutes, 'Delay (minutes)', 0, 360)
      : (existing?.delayMinutes || 0),
    delayReason: body.delayReason !== undefined ? v.optionalText(body.delayReason, 240) : (existing?.delayReason || ''),
    attendance: existing?.attendance || {},
    ...(existing?.rescheduledFrom ? { rescheduledFrom: existing.rescheduledFrom } : {})
  };
  await must('routes', data.routeId, 'Route');
  const theBus = await must('buses', data.busId, 'Bus');
  if (data.reservedSeats > theBus.capacity) v.fail('Reserved seats cannot be more than the bus capacity.');
  const driver = await must('users', data.driverId, 'driver');
  if (driver.role !== 'driver' || driver.active === false) v.fail('Please select an active driver.');
  const helper = await must('users', data.conductorId, 'conductor/helper');
  if (!v.HELPER_ROLES.includes(helper.role) || helper.active === false) {
    v.fail('Please select an active conductor or helper.');
  }
  if (['scheduled', 'in_progress', 'delayed'].includes(data.status)) {
    const conflict = await detectConflict(data, id);
    if (conflict) throw new HttpError(409, conflict.message);
  }
  return data;
}

const RESOURCES = { buses: { build: bus, usedBy: 'busId' }, routes: { build: route, usedBy: 'routeId' }, trips: { build: trip } };

// A change to a bus or trip must not leave a booked seat that no longer exists
async function protectBookings(name, id, data) {
  const booked = await activeBookings();
  if (!booked.length) return;
  const trips = (await openTrips()).filter((t) => (name === 'buses' ? t.busId === id : t.id === id));
  for (const t of trips) {
    const seats = booked.filter((b) => b.tripId === t.id).map((b) => b.seat);
    if (!seats.length) continue;
    const before = await db.get('buses', t.busId);
    const after = name === 'buses' ? data : await db.get('buses', data.busId);
    if (Math.max(...seats) > after.capacity || after.fleet !== before.fleet || (after.femaleOnly && !before.femaleOnly)) {
      v.fail('Riders have booked seats. This change would make their bookings invalid.');
    }
  }
}

async function notifyTripChange(actor, before, after, tripId) {
  if (!before) return;
  const routeObj = await db.get('routes', after.routeId);
  const routeName = routeObj?.name || 'your route';
  if (after.status === 'cancelled' && before.status !== 'cancelled') {
    await notifications.createAlert(actor, {
      type: 'cancellation',
      severity: 'critical',
      title: `Trip Cancelled: ${routeName}`,
      message: `The ${after.date} ${after.time} trip on ${routeName} has been cancelled.${after.delayReason ? ` Reason: ${after.delayReason}` : ''}`,
      routeId: after.routeId,
      tripId
    });
  } else if (after.status === 'delayed' && (before.status !== 'delayed' || before.delayMinutes !== after.delayMinutes)) {
    await notifications.createAlert(actor, {
      type: 'delay',
      severity: 'warning',
      title: `Bus Delayed: ${routeName}`,
      message: `The ${after.date} ${after.time} trip on ${routeName} is delayed by ${after.delayMinutes || 10} minutes.${after.delayReason ? ` Reason: ${after.delayReason}` : ''}`,
      routeId: after.routeId,
      tripId
    });
  } else if (before.date !== after.date || before.time !== after.time) {
    await notifications.createAlert(actor, {
      type: 'reschedule',
      severity: 'warning',
      title: `Trip Rescheduled: ${routeName}`,
      message: `The ${before.date} ${before.time} trip on ${routeName} has moved to ${after.date} at ${after.time}.`,
      routeId: after.routeId,
      tripId
    });
  }
}

async function save(actor, name, id, body = {}) {
  const before = id ? await must(name, id, 'Record') : null;
  const data = await RESOURCES[name].build(body, id);
  if (id && name === 'buses' && (await openTrips()).some((t) => t.busId === id && t.reservedSeats > data.capacity)) {
    v.fail('A scheduled trip reserves more seats than this capacity.');
  }
  if (id && name !== 'routes') await protectBookings(name, id, data);
  const key = id || crypto.randomUUID();
  await db.set(name, key, data);
  await audit.record(actor, `${name}.${id ? 'update' : 'create'}`, key, data.name || `${data.date} ${data.time}`);

  if (name === 'trips' && before) {
    await notifyTripChange(actor, before, data, key);
  }
  if (name === 'routes' && before && JSON.stringify(before.stops) !== JSON.stringify(data.stops)) {
    const affected = (await openTrips()).some((t) => t.routeId === key);
    if (affected) {
      await notifications.createAlert(actor, {
        type: 'route_change',
        severity: 'warning',
        title: `Route Updated: ${data.name}`,
        message: `Stops for ${data.name} have been updated (${data.stops.map((s) => s.name).join(' → ')}). Please check your pickup point.`,
        routeId: key
      });
    }
  }
  return { ...data, id: key };
}

async function rescheduleTrip(actor, id, body = {}) {
  const existing = await must('trips', id, 'Trip');
  if (existing.status === 'completed' || existing.status === 'cancelled') {
    v.fail('Completed or cancelled trips cannot be rescheduled.');
  }
  const nextDate = v.date(body.date, 'new date');
  const nextTime = v.time(body.time, 'new time');
  const candidate = { ...existing, date: nextDate, time: nextTime };
  const conflict = await detectConflict(candidate, id);
  if (conflict) throw new HttpError(409, conflict.message);

  const patch = {
    date: nextDate,
    time: nextTime,
    rescheduledFrom: { date: existing.date, time: existing.time, at: new Date().toISOString() },
    delayReason: v.optionalText(body.reason || existing.delayReason || '', 240)
  };
  await db.update('trips', id, patch);
  await audit.record(actor, 'trips.reschedule', id, `${existing.date} ${existing.time} -> ${nextDate} ${nextTime}`);
  const after = { ...existing, ...patch };
  await notifyTripChange(actor, existing, after, id);
  return after;
}

async function updateTripStatus(actor, id, body = {}) {
  const existing = await must('trips', id, 'Trip');
  const isOfficer = v.OFFICER_ROLES.includes(actor.role);
  if (!isOfficer && existing.driverId !== actor.id && existing.conductorId !== actor.id) {
    throw new HttpError(403, 'You are not assigned to this trip.');
  }
  const nextStatus = v.oneOf(body.status, TRIP_STATUSES, 'status');
  const patch = { status: nextStatus };
  if (body.delayMinutes !== undefined && body.delayMinutes !== '') {
    patch.delayMinutes = v.int(body.delayMinutes, 'Delay (minutes)', 0, 360);
  } else if (nextStatus === 'delayed' && !existing.delayMinutes) {
    patch.delayMinutes = 10;
  }
  if (body.delayReason !== undefined) patch.delayReason = v.optionalText(body.delayReason, 240);
  if (nextStatus === 'in_progress' && !existing.actualDeparture) patch.actualDeparture = new Date().toISOString();
  if (nextStatus === 'completed' && !existing.actualArrival) patch.actualArrival = new Date().toISOString();
  if (nextStatus === 'scheduled') patch.delayMinutes = 0;

  await db.update('trips', id, patch);
  await audit.record(actor, 'trips.status', id, `${existing.status} -> ${nextStatus}${patch.delayMinutes ? ` (+${patch.delayMinutes}m)` : ''}`);
  const after = { ...existing, ...patch };
  if (body.notify !== false) await notifyTripChange(actor, existing, after, id);
  return after;
}

async function remove(actor, name, id) {
  await must(name, id, 'Record');
  const { usedBy } = RESOURCES[name];
  if (name === 'trips' && (await db.list('bookings')).some((b) => b.tripId === id)) {
    v.fail('This trip has bookings. Set its status to cancelled instead.');
  }
  if (usedBy && (await db.list('trips')).some((t) => t[usedBy] === id)) {
    v.fail('Trips still use this record. Remove those trips first.');
  }
  await db.remove(name, id);
  await audit.record(actor, `${name}.delete`, id);
}

module.exports = {
  STOP_TYPES, TRIP_STATUSES, ROUTE_COLORS,
  createUser, updateUser, linkCard, revokeCard,
  save, remove, detectConflict, rescheduleTrip, updateTripStatus,
  resources: Object.keys(RESOURCES)
};
