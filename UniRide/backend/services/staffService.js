'use strict';
const crypto = require('crypto');
const db = require('./db');
const store = require('./userStore');
const audit = require('./audit');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

const CREW_ROLES = ['driver', 'conductor', 'helper'];
const SHIFTS = ['morning', 'afternoon', 'evening', 'full_day'];
const AVAILABILITIES = ['available', 'on_duty', 'on_leave'];
const ROSTER_STATUSES = ['scheduled', 'checked_in', 'completed', 'absent'];

function licenseStatus(expiryDate) {
  if (!expiryDate) return 'missing';
  const now = new Date();
  const exp = new Date(`${expiryDate}T23:59:59Z`);
  if (Number.isNaN(exp.getTime())) return 'invalid';
  const daysLeft = Math.ceil((exp.getTime() - now.getTime()) / 86400000);
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= 30) return 'expiring_soon';
  return 'valid';
}

async function listStaffProfiles() {
  const [users, profiles, buses, trips] = await Promise.all([
    store.list(),
    db.list('staffProfiles'),
    db.list('buses'),
    db.list('trips')
  ]);
  const profMap = new Map(profiles.map((p) => [p.id, p]));
  const busMap = new Map(buses.map((b) => [b.id, b.name]));

  return users
    .filter((u) => CREW_ROLES.includes(u.role))
    .map((u) => {
      const p = profMap.get(u.id) || {};
      const assignedTrips = trips.filter(
        (t) => (t.driverId === u.id || t.conductorId === u.id) &&
          (t.status === 'scheduled' || t.status === 'in_progress' || t.status === 'delayed')
      ).length;
      return {
        userId: u.id,
        studentId: u.studentId,
        firstName: u.firstName,
        lastName: u.lastName,
        email: u.email,
        phone: u.phone || '',
        role: u.role,
        active: u.active !== false,
        licenseNumber: p.licenseNumber || '',
        licenseClass: p.licenseClass || '',
        licenseExpiry: p.licenseExpiry || '',
        licenseStatus: licenseStatus(p.licenseExpiry),
        emergencyContact: p.emergencyContact || '',
        experienceYears: p.experienceYears ?? 0,
        availability: p.availability || 'available',
        assignedBusId: p.assignedBusId || '',
        assignedBusName: p.assignedBusId ? busMap.get(p.assignedBusId) || '' : '',
        notes: p.notes || '',
        upcomingTrips: assignedTrips,
        updatedAt: p.updatedAt || null
      };
    })
    .sort((a, b) => `${a.role} ${a.firstName}`.localeCompare(`${b.role} ${b.firstName}`));
}

async function upsertStaffProfile(actor, userId, body = {}) {
  const user = await store.findRaw(String(userId));
  if (!user) throw new HttpError(404, 'Staff member not found.');
  if (!CREW_ROLES.includes(user.role)) v.fail('Profiles can only be managed for drivers, conductors, or helpers.');

  if (body.assignedBusId) {
    const bus = await db.get('buses', String(body.assignedBusId));
    if (!bus) v.fail('Assigned bus was not found.');
  }
  const licenseExpiry = body.licenseExpiry ? v.date(body.licenseExpiry, 'license expiry date') : '';
  const data = {
    userId: user.id,
    licenseNumber: v.optionalText(body.licenseNumber, 60),
    licenseClass: v.optionalText(body.licenseClass, 40),
    licenseExpiry,
    emergencyContact: v.optionalText(body.emergencyContact, 80),
    experienceYears: body.experienceYears !== '' && body.experienceYears !== undefined
      ? v.int(body.experienceYears, 'Experience (years)', 0, 60)
      : 0,
    availability: v.oneOf(body.availability || 'available', AVAILABILITIES, 'availability'),
    assignedBusId: body.assignedBusId ? String(body.assignedBusId) : '',
    notes: v.optionalText(body.notes, 400),
    updatedAt: new Date().toISOString()
  };
  await db.set('staffProfiles', user.id, data);
  await audit.record(actor, 'staff.profile.update', user.studentId, `availability=${data.availability}`);
  return { ...data, id: user.id, licenseStatus: licenseStatus(data.licenseExpiry) };
}

async function listRosters({ date, staffId } = {}) {
  const [rosters, users, buses, routes] = await Promise.all([
    db.list('rosters'),
    store.list(),
    db.list('buses'),
    db.list('routes')
  ]);
  const userMap = new Map(users.map((u) => [u.id, u]));
  const busMap = new Map(buses.map((b) => [b.id, b.name]));
  const routeMap = new Map(routes.map((r) => [r.id, r.name]));

  return rosters
    .filter((r) => (!date || r.date === date) && (!staffId || r.staffId === staffId))
    .map((r) => {
      const person = userMap.get(r.staffId);
      return {
        ...r,
        staffName: person ? `${person.firstName} ${person.lastName}` : '-',
        staffCode: person?.studentId || '-',
        busName: r.busId ? busMap.get(r.busId) || '-' : '-',
        routeName: r.routeId ? routeMap.get(r.routeId) || '-' : '-'
      };
    })
    .sort((a, b) => `${b.date} ${a.startTime}`.localeCompare(`${a.date} ${b.startTime}`));
}

async function saveRoster(actor, id, body = {}) {
  if (id && !(await db.get('rosters', String(id)))) throw new HttpError(404, 'Roster entry not found.');
  const staffId = v.required(body.staffId, 'Staff member');
  const person = await store.findRaw(staffId);
  if (!person || !CREW_ROLES.includes(person.role)) v.fail('Please select a driver, conductor, or helper.');

  const date = v.date(body.date, 'roster date');
  const startTime = v.time(body.startTime || '07:00', 'start time');
  const endTime = v.time(body.endTime || '15:00', 'end time');
  if (endTime <= startTime) v.fail('End time must be after start time.');

  const data = {
    staffId,
    role: person.role,
    date,
    shift: v.oneOf(body.shift || 'morning', SHIFTS, 'shift'),
    startTime,
    endTime,
    busId: body.busId ? String(body.busId) : '',
    routeId: body.routeId ? String(body.routeId) : '',
    status: v.oneOf(body.status || 'scheduled', ROSTER_STATUSES, 'status'),
    notes: v.optionalText(body.notes, 250),
    updatedAt: new Date().toISOString()
  };

  if (data.busId && !(await db.get('buses', data.busId))) v.fail('Selected bus was not found.');
  if (data.routeId && !(await db.get('routes', data.routeId))) v.fail('Selected route was not found.');

  // Check duplicate roster overlap for same staff on same date
  const clash = (await db.list('rosters')).find((r) =>
    r.id !== id && r.staffId === staffId && r.date === date && r.status !== 'absent' &&
    r.startTime < endTime && r.endTime > startTime
  );
  if (clash) throw new HttpError(409, `${person.firstName} already has a duty roster from ${clash.startTime} to ${clash.endTime} on ${date}.`);

  const key = id || crypto.randomUUID();
  await db.set('rosters', key, data);
  await audit.record(actor, `roster.${id ? 'update' : 'create'}`, key, `${person.studentId} ${date} ${data.shift}`);
  return { ...data, id: key };
}

async function deleteRoster(actor, id) {
  const existing = await db.get('rosters', String(id));
  if (!existing) throw new HttpError(404, 'Roster entry not found.');
  await db.remove('rosters', existing.id);
  await audit.record(actor, 'roster.delete', existing.id);
}

async function myTrips(user) {
  const [trips, routes, buses, bookings] = await Promise.all([
    db.list('trips'),
    db.list('routes'),
    db.list('buses'),
    db.list('bookings')
  ]);
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const busMap = new Map(buses.map((b) => [b.id, b]));
  return trips
    .filter((t) => v.OFFICER_ROLES.includes(user.role) || t.driverId === user.id || t.conductorId === user.id)
    .map((t) => {
      const route = routeMap.get(t.routeId);
      const bus = busMap.get(t.busId);
      const bookedCount = bookings.filter((b) => b.tripId === t.id && b.status === 'booked').length;
      const boardedCount = Object.values(t.attendance || {}).filter((a) => a && a.status === 'boarded').length;
      return {
        ...t,
        routeName: route?.name || '-',
        stops: route?.stops || [],
        busName: bus?.name || '-',
        capacity: bus?.capacity || 0,
        bookedCount,
        boardedCount
      };
    })
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
}

async function tripManifest(user, tripId) {
  const trip = await db.get('trips', String(tripId));
  if (!trip) throw new HttpError(404, 'Trip not found.');
  if (!v.OFFICER_ROLES.includes(user.role) && trip.driverId !== user.id && trip.conductorId !== user.id) {
    throw new HttpError(403, 'You are not assigned to this trip.');
  }
  const [bookings, users, route, bus] = await Promise.all([
    db.list('bookings'),
    store.list(),
    db.get('routes', trip.routeId),
    db.get('buses', trip.busId)
  ]);
  const userMap = new Map(users.map((u) => [u.id, u]));
  const attendance = trip.attendance || {};
  const passengers = bookings
    .filter((b) => b.tripId === trip.id && b.status === 'booked')
    .map((b) => {
      const u = userMap.get(b.userId);
      const check = attendance[b.userId];
      return {
        bookingId: b.id,
        userId: b.userId,
        studentId: u?.studentId || '-',
        name: u ? `${u.firstName} ${u.lastName}` : '-',
        role: u?.role || '-',
        seat: b.seat,
        boardingStatus: check?.status || 'pending',
        checkedAt: check?.at || null,
        method: check?.method || null
      };
    })
    .sort((a, b) => a.seat - b.seat);

  return {
    trip: {
      id: trip.id,
      date: trip.date,
      time: trip.time,
      status: trip.status,
      routeName: route?.name || '-',
      busName: bus?.name || '-',
      capacity: bus?.capacity || 0
    },
    passengers,
    summary: {
      booked: passengers.length,
      boarded: passengers.filter((p) => p.boardingStatus === 'boarded').length,
      absent: passengers.filter((p) => p.boardingStatus === 'absent').length,
      pending: passengers.filter((p) => p.boardingStatus === 'pending').length
    }
  };
}

async function markAttendance(user, tripId, body = {}) {
  const trip = await db.get('trips', String(tripId));
  if (!trip) throw new HttpError(404, 'Trip not found.');
  if (!v.OFFICER_ROLES.includes(user.role) && trip.driverId !== user.id && trip.conductorId !== user.id) {
    throw new HttpError(403, 'You are not assigned to this trip.');
  }
  const status = v.oneOf(body.status || 'boarded', ['boarded', 'absent', 'pending'], 'attendance status');
  let targetUserId = body.userId ? String(body.userId) : null;
  let method = 'manual';

  // Allow checking in via RFID card number
  if (!targetUserId && body.cardUid) {
    const card = await db.get('cards', String(body.cardUid).trim().toUpperCase());
    if (!card || card.status !== 'active') throw new HttpError(404, 'Active RFID card not found.');
    targetUserId = card.userId;
    method = 'rfid';
  }
  if (!targetUserId) v.fail('Please provide a rider or active RFID card number.');

  const attendance = { ...(trip.attendance || {}) };
  attendance[targetUserId] = {
    status,
    method,
    at: new Date().toISOString(),
    by: user.studentId
  };
  await db.update('trips', trip.id, { attendance });
  await audit.record(user, 'trip.attendance', trip.id, `${targetUserId} -> ${status} (${method})`);
  return { userId: targetUserId, ...attendance[targetUserId] };
}

module.exports = {
  CREW_ROLES, SHIFTS, AVAILABILITIES, ROSTER_STATUSES,
  licenseStatus, listStaffProfiles, upsertStaffProfile,
  listRosters, saveRoster, deleteRoster,
  myTrips, tripManifest, markAttendance
};
