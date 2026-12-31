'use strict';
const crypto = require('crypto');
const db = require('./db');
const store = require('./userStore');
const audit = require('./audit');
const notify = require('./notify');
const { activeBookings } = require('./bookingService');
const validate = require('../validators/auth');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

const must = async (name, id, label) =>
  (id && await db.get(name, String(id))) || v.fail(`${label} was not found.`);
const openTrips = async () => (await db.list('trips')).filter((t) => t.status === 'scheduled');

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
  // The transport office may only edit driver and conductor licence details
  if (actor.role !== 'admin') {
    const extra = Object.keys(body).filter((k) => !['licenseNo', 'licenseExpiry'].includes(k));
    if (extra.length || !['driver', 'conductor'].includes(user.role)) throw new HttpError(403, 'Access denied.');
  }
  for (const key of ['licenseNo', 'licenseExpiry']) {
    if (body[key] !== undefined) patch[key] = v.text(body[key]).slice(0, 30);
  }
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
    femaleOnly: body.femaleOnly === true
  };
}

// One stop per line: name, latitude, longitude
function stops(value) {
  const list = v.text(value).split('\n').map((line) => line.trim()).filter(Boolean).map((line, i) => {
    const [name, lat, lng, extra] = line.split(',').map((part) => part.trim());
    const ok = name && lat && lng && extra === undefined &&
      Math.abs(Number(lat)) <= 90 && Math.abs(Number(lng)) <= 180;
    return ok ? { name, lat: Number(lat), lng: Number(lng) } : v.fail(`Stop line ${i + 1} must be: name, latitude, longitude`);
  });
  return list.length >= 2 ? list : v.fail('A route needs at least two stops.');
}

async function route(body) {
  return { name: v.required(body.name, 'Route name'), stops: stops(body.stops) };
}

const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

async function trip(body, id) {
  const data = {
    routeId: v.required(body.routeId, 'Route'),
    busId: v.required(body.busId, 'Bus'),
    driverId: v.required(body.driverId, 'Driver'),
    conductorId: v.required(body.conductorId, 'Conductor'),
    date: v.text(body.date),
    time: v.text(body.time),
    reservedSeats: v.int(body.reservedSeats, 'Reserved seats', 0, 100),
    releaseCutoff: v.int(body.releaseCutoff, 'Release cutoff (minutes)', 0, 1440),
    status: v.oneOf(body.status || 'scheduled', ['scheduled', 'cancelled'], 'status')
  };
  const day = new Date(`${data.date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || Number.isNaN(day.getTime()) || !day.toISOString().startsWith(data.date)) {
    v.fail('Please enter a valid date.');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.time)) v.fail('Please enter a valid time.');
  await must('routes', data.routeId, 'Route');
  const theBus = await must('buses', data.busId, 'Bus');
  if (data.reservedSeats > theBus.capacity) v.fail('Reserved seats cannot be more than the bus capacity.');
  for (const [key, role] of [['driverId', 'driver'], ['conductorId', 'conductor']]) {
    const person = await must('users', data[key], role);
    if (person.role !== role || person.active === false) v.fail(`Please select an active ${role}.`);
  }
  if (data.status === 'scheduled') {
    const clash = (await openTrips()).find((t) => t.id !== id && t.date === data.date &&
      Math.abs(minutes(t.time) - minutes(data.time)) < 60 &&
      ['busId', 'driverId', 'conductorId'].some((k) => t[k] === data[k]));
    if (clash) throw new HttpError(409, `The bus or staff is already booked for the ${clash.time} trip.`);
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

async function announceChange(name, id, before, after) {
  if (name === 'routes' && JSON.stringify(before.stops) !== JSON.stringify(after.stops)) {
    await notify.send(`Route changed: ${after.name}`, `Stops: ${after.stops.map((s) => s.name).join(', ')}`, { routeId: id });
  }
  if (name !== 'trips') return;
  const route = (await db.get('routes', after.routeId))?.name || 'Bus';
  const target = { routeId: after.routeId, tripId: id };
  if (after.status === 'cancelled' && before.status !== 'cancelled') {
    await notify.send(`${route} trip cancelled`, `${before.date} ${before.time} trip is cancelled.`, target);
  } else if (before.date !== after.date || before.time !== after.time) {
    await notify.send(`${route} trip rescheduled`, `Now ${after.date} ${after.time} (was ${before.date} ${before.time}).`, target);
  }
}

async function save(actor, name, id, body = {}) {
  if (id) await must(name, id, 'Record');
  const data = await RESOURCES[name].build(body, id);
  if (id && name === 'buses' && (await openTrips()).some((t) => t.busId === id && t.reservedSeats > data.capacity)) {
    v.fail('A scheduled trip reserves more seats than this capacity.');
  }
  if (id && name !== 'routes') await protectBookings(name, id, data);
  const before = id ? await db.get(name, id) : null;
  const key = id || crypto.randomUUID();
  // Keep a reported delay unless the departure itself is rescheduled
  if (name === 'trips' && before?.delayMinutes && before.date === data.date && before.time === data.time) data.delayMinutes = before.delayMinutes;
  await db.set(name, key, data);
  if (before) await announceChange(name, key, before, data);
  await audit.record(actor, `${name}.${id ? 'update' : 'create'}`, key, data.name || `${data.date} ${data.time}`);
  return { ...data, id: key };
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

module.exports = { createUser, updateUser, linkCard, revokeCard, save, remove, resources: Object.keys(RESOURCES) };
