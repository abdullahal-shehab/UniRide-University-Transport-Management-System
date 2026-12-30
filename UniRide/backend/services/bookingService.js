'use strict';
// Seat booking. A "lock" record per seat and per rider stops two people taking the same place.
const crypto = require('crypto');
const db = require('./db');
const audit = require('./audit');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

// Trip dates and times are Bangladesh time
const departure = (trip) => new Date(`${trip.date}T${trip.time}:00+06:00`).getTime();
const byDeparture = (a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`);
const seatKey = (tripId, seat) => `${tripId}_${seat}`;
const riderKey = (tripId, userId) => `${tripId}_${userId}`;
const activeBookings = async () => (await db.list('bookings')).filter((b) => b.status === 'booked');

// Seats 1..reservedSeats are held for long-distance students until the release cutoff
const reserveOpen = (trip) => Date.now() >= departure(trip) - trip.releaseCutoff * 60000;
const isReserved = (trip, seat, user) => seat <= trip.reservedSeats && !user.longDistance && !reserveOpen(trip);

async function summary(trip) {
  const [route, bus] = await Promise.all([db.get('routes', trip.routeId), db.get('buses', trip.busId)]);
  return {
    id: trip.id, routeId: trip.routeId, busId: trip.busId,
    date: trip.date, time: trip.time, status: trip.status,
    delayMinutes: trip.delayMinutes || 0, delayReason: trip.delayReason || '',
    rescheduledFrom: trip.rescheduledFrom || null,
    route: route?.name || '-', stops: (route?.stops || []).map((s) => s.name),
    stopsDetail: route?.stops || [],
    bus: bus?.name || '-', fleet: bus?.fleet, capacity: bus?.capacity || 0, femaleOnly: bus?.femaleOnly === true
  };
}

// Why this user cannot ride this trip, or an empty string
function refusal(info, user) {
  if (info.fleet !== user.role) return `This bus is for ${info.fleet} riders.`;
  if (info.femaleOnly && !user.female) return 'This bus is for female riders. Ask the transport office to verify your account.';
  return '';
}

async function openTrip(id) {
  const trip = await db.get('trips', String(id));
  if (!trip) throw new HttpError(404, 'Trip not found.');
  if (trip.status === 'cancelled') v.fail('This trip was cancelled.');
  if (trip.status === 'completed') v.fail('This trip has already completed.');
  if (departure(trip) <= Date.now()) v.fail('This trip has already left.');
  return trip;
}

async function upcoming(user) {
  const trips = (await db.list('trips'))
    .filter((t) => ['scheduled', 'delayed'].includes(t.status) && departure(t) > Date.now())
    .sort(byDeparture);
  const bookings = await activeBookings();
  const items = [];
  for (const trip of trips) {
    const info = await summary(trip);
    if (refusal(info, user)) continue;
    const taken = bookings.filter((b) => b.tripId === trip.id);
    let free = 0;
    for (let seat = 1; seat <= info.capacity; seat++) {
      if (!isReserved(trip, seat, user) && !taken.some((b) => b.seat === seat)) free++;
    }
    items.push({ ...info, free, mySeat: taken.find((b) => b.userId === user.id)?.seat || null });
  }
  return items;
}

async function seatMap(user, tripId) {
  const trip = await openTrip(tripId);
  const info = await summary(trip);
  if (refusal(info, user)) throw new HttpError(403, refusal(info, user));
  const taken = (await activeBookings()).filter((b) => b.tripId === trip.id);
  const seats = [];
  for (let seat = 1; seat <= info.capacity; seat++) {
    const booking = taken.find((b) => b.seat === seat);
    let state = 'free';
    if (booking) state = booking.userId === user.id ? 'mine' : 'taken';
    else if (isReserved(trip, seat, user)) state = 'reserved';
    seats.push({ seat, state });
  }
  return { trip: info, seats };
}

async function book(user, tripId, body = {}) {
  const trip = await openTrip(tripId);
  const info = await summary(trip);
  if (refusal(info, user)) throw new HttpError(403, refusal(info, user));
  const seat = v.int(body.seat, 'Seat', 1, info.capacity);
  if (isReserved(trip, seat, user)) v.fail('This seat is reserved for long-distance students.');

  const id = crypto.randomUUID();
  if (!(await db.create('tripRiders', riderKey(trip.id, user.id), { bookingId: id }))) {
    throw new HttpError(409, 'You already have a seat on this trip.');
  }
  let seatLocked = false;
  try {
    seatLocked = await db.create('seatLocks', seatKey(trip.id, seat), { bookingId: id });
    if (!seatLocked) throw new HttpError(409, 'Someone just took that seat. Choose another one.');
    const booking = { userId: user.id, tripId: trip.id, seat, status: 'booked', bookedAt: new Date().toISOString() };
    await db.set('bookings', id, booking);
    await audit.record(user, 'booking.create', id, `${trip.date} ${trip.time} seat ${seat}`);
    return { ...booking, id };
  } catch (e) {
    if (seatLocked) await db.remove('seatLocks', seatKey(trip.id, seat));
    await db.remove('tripRiders', riderKey(trip.id, user.id));
    throw e;
  }
}

async function mine(user) {
  const items = [];
  for (const b of (await db.list('bookings')).filter((r) => r.userId === user.id)) {
    const trip = await db.get('trips', b.tripId);
    if (!trip) continue;
    const info = await summary(trip);
    let state = b.status;
    if (b.status === 'booked' && trip.status === 'cancelled') state = 'trip cancelled';
    else if (b.status === 'booked' && trip.status === 'delayed') state = `delayed (+${trip.delayMinutes || 0}m)`;
    else if (b.status === 'booked' && departure(trip) <= Date.now()) state = 'departed';
    items.push({
      id: b.id, seat: b.seat, state, date: info.date, time: info.time,
      route: info.route, routeId: info.routeId, bus: info.bus,
      delayMinutes: info.delayMinutes, delayReason: info.delayReason
    });
  }
  return items.sort((a, b) => byDeparture(b, a));
}

async function cancel(user, bookingId) {
  const booking = await db.get('bookings', String(bookingId));
  // Other people's bookings look the same as missing ones
  if (!booking || booking.userId !== user.id) throw new HttpError(404, 'Booking not found.');
  if (booking.status !== 'booked') v.fail('This booking is already cancelled.');
  const trip = await db.get('trips', booking.tripId);
  if (trip && trip.status === 'scheduled' && departure(trip) <= Date.now()) v.fail('This trip has already left.');
  await db.update('bookings', booking.id, { status: 'cancelled' });
  await db.remove('seatLocks', seatKey(booking.tripId, booking.seat));
  await db.remove('tripRiders', riderKey(booking.tripId, user.id));
  await audit.record(user, 'booking.cancel', booking.id, `seat ${booking.seat}`);
}

module.exports = { upcoming, seatMap, book, mine, cancel, activeBookings };
