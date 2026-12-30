'use strict';
const db = require('./db');
const store = require('./userStore');
const { licenseStatus } = require('./staffService');

function localToday() {
  // Bangladesh time (UTC+6)
  return new Date(Date.now() + 6 * 3600000).toISOString().slice(0, 10);
}

async function officerDashboard() {
  const today = localToday();
  const [buses, routes, trips, bookings, users, staffProfiles, notifications, liveLocations] = await Promise.all([
    db.list('buses'),
    db.list('routes'),
    db.list('trips'),
    db.list('bookings'),
    store.list(),
    db.list('staffProfiles'),
    db.list('notifications'),
    db.list('liveLocations')
  ]);

  const busMap = new Map(buses.map((b) => [b.id, b]));
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  const todayTrips = trips.filter((t) => t.date === today);
  const activeTrips = trips.filter((t) => t.status === 'in_progress' || t.status === 'delayed');
  const scheduledUpcoming = trips.filter((t) => t.status === 'scheduled' && t.date >= today);
  const activeBookings = bookings.filter((b) => b.status === 'booked');

  let totalSeats = 0;
  let totalBooked = 0;
  let totalBoarded = 0;

  const tripOccupancy = [...todayTrips, ...activeTrips.filter((t) => t.date !== today), ...scheduledUpcoming.filter((t) => t.date !== today)]
    .filter((t, idx, arr) => arr.findIndex((x) => x.id === t.id) === idx)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`))
    .slice(0, 20)
    .map((t) => {
      const bus = busMap.get(t.busId);
      const route = routeMap.get(t.routeId);
      const driver = userMap.get(t.driverId);
      const capacity = bus?.capacity || 0;
      const booked = activeBookings.filter((b) => b.tripId === t.id).length;
      const boarded = Object.values(t.attendance || {}).filter((a) => a && a.status === 'boarded').length;
      if (t.status !== 'cancelled') {
        totalSeats += capacity;
        totalBooked += booked;
        totalBoarded += boarded;
      }
      return {
        id: t.id,
        date: t.date,
        time: t.time,
        status: t.status,
        delayMinutes: t.delayMinutes || 0,
        routeName: route?.name || '-',
        busName: bus?.name || '-',
        driverName: driver ? `${driver.firstName} ${driver.lastName}` : '-',
        capacity,
        booked,
        boarded,
        occupancyPct: capacity > 0 ? Math.round((booked / capacity) * 100) : 0
      };
    });

  const avgOccupancy = totalSeats > 0 ? Math.round((totalBooked / totalSeats) * 100) : 0;
  const attendancePct = totalBooked > 0 ? Math.round((totalBoarded / totalBooked) * 100) : 0;

  const expiringLicenses = staffProfiles.filter((p) => {
    const st = licenseStatus(p.licenseExpiry);
    return st === 'expired' || st === 'expiring_soon';
  }).length;

  const announcements = notifications
    .filter((n) => n.type === 'announcement')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 6);

  return {
    today,
    kpis: {
      totalBuses: buses.length,
      totalRoutes: routes.length,
      activeTrips: activeTrips.length,
      todayTrips: todayTrips.length,
      scheduledUpcoming: scheduledUpcoming.length,
      totalBookings: activeBookings.length,
      avgOccupancyPct: avgOccupancy,
      totalBoarded,
      attendancePct,
      liveTrackedBuses: liveLocations.filter((l) => l.active !== false).length,
      delayedTrips: trips.filter((t) => t.status === 'delayed').length,
      cancelledTrips: trips.filter((t) => t.status === 'cancelled').length,
      expiringLicenses,
      totalUsers: users.length
    },
    tripOccupancy,
    announcements
  };
}

async function analyticsOverview({ from, to, routeId } = {}) {
  const [routes, buses, trips, bookings, subscriptions] = await Promise.all([
    db.list('routes'),
    db.list('buses'),
    db.list('trips'),
    db.list('bookings'),
    db.list('subscriptions')
  ]);
  const busMap = new Map(buses.map((b) => [b.id, b]));
  const routeMap = new Map(routes.map((r) => [r.id, r]));

  const filteredTrips = trips.filter((t) =>
    (!from || t.date >= from) &&
    (!to || t.date <= to) &&
    (!routeId || t.routeId === routeId)
  );
  const tripSet = new Set(filteredTrips.map((t) => t.id));
  const tripMap = new Map(filteredTrips.map((t) => [t.id, t]));
  const filteredBookings = bookings.filter((b) => tripSet.has(b.tripId));

  // Route demand & occupancy
  const routeStatsMap = new Map();
  routes.filter((r) => !routeId || r.id === routeId).forEach((r) => {
    routeStatsMap.set(r.id, {
      routeId: r.id,
      routeName: r.name,
      color: r.color || '#0066d6',
      trips: 0,
      cancelledTrips: 0,
      delayedTrips: 0,
      totalDelayMinutes: 0,
      capacity: 0,
      booked: 0,
      cancelledBookings: 0,
      boarded: 0,
      subscribers: subscriptions.filter((s) => s.routeId === r.id).length
    });
  });

  filteredTrips.forEach((t) => {
    const entry = routeStatsMap.get(t.routeId);
    if (!entry) return;
    entry.trips += 1;
    if (t.status === 'cancelled') entry.cancelledTrips += 1;
    else entry.capacity += busMap.get(t.busId)?.capacity || 0;
    if (t.status === 'delayed' || (t.delayMinutes || 0) > 0) {
      entry.delayedTrips += 1;
      entry.totalDelayMinutes += Number(t.delayMinutes || 0);
    }
    entry.boarded += Object.values(t.attendance || {}).filter((a) => a && a.status === 'boarded').length;
  });

  filteredBookings.forEach((b) => {
    const t = tripMap.get(b.tripId);
    const entry = t && routeStatsMap.get(t.routeId);
    if (!entry) return;
    if (b.status === 'booked') entry.booked += 1;
    else entry.cancelledBookings += 1;
  });

  const routeDemand = [...routeStatsMap.values()].map((r) => ({
    ...r,
    occupancyPct: r.capacity > 0 ? Math.round((r.booked / r.capacity) * 100) : 0,
    avgDelayMin: r.delayedTrips > 0 ? Math.round(r.totalDelayMinutes / r.delayedTrips) : 0
  }));

  // Utilization trend by date
  const byDate = new Map();
  filteredTrips.forEach((t) => {
    if (!byDate.has(t.date)) byDate.set(t.date, { date: t.date, trips: 0, capacity: 0, booked: 0, delayed: 0 });
    const row = byDate.get(t.date);
    row.trips += 1;
    if (t.status !== 'cancelled') row.capacity += busMap.get(t.busId)?.capacity || 0;
    if (t.status === 'delayed' || (t.delayMinutes || 0) > 0) row.delayed += 1;
  });
  filteredBookings.forEach((b) => {
    if (b.status !== 'booked') return;
    const t = tripMap.get(b.tripId);
    if (!t || !byDate.has(t.date)) return;
    byDate.get(t.date).booked += 1;
  });
  const utilizationTrend = [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ ...d, occupancyPct: d.capacity > 0 ? Math.round((d.booked / d.capacity) * 100) : 0 }));

  // Peak hour distribution
  const byHour = new Map();
  filteredTrips.forEach((t) => {
    const hr = `${String(t.time || '00:00').slice(0, 2)}:00`;
    if (!byHour.has(hr)) byHour.set(hr, { hour: hr, trips: 0, bookings: 0 });
    byHour.get(hr).trips += 1;
  });
  filteredBookings.forEach((b) => {
    if (b.status !== 'booked') return;
    const t = tripMap.get(b.tripId);
    if (!t) return;
    const hr = `${String(t.time || '00:00').slice(0, 2)}:00`;
    if (byHour.has(hr)) byHour.get(hr).bookings += 1;
  });
  const peakHours = [...byHour.values()].sort((a, b) => a.hour.localeCompare(b.hour));

  // Fleet breakdown
  const fleet = {
    student: buses.filter((b) => b.fleet === 'student').length,
    faculty: buses.filter((b) => b.fleet === 'faculty').length,
    femaleOnly: buses.filter((b) => b.femaleOnly === true).length
  };
  const busUtilization = buses.map((b) => {
    const bTrips = filteredTrips.filter((t) => t.busId === b.id && t.status !== 'cancelled');
    const bTripSet = new Set(bTrips.map((t) => t.id));
    const booked = filteredBookings.filter((bk) => bk.status === 'booked' && bTripSet.has(bk.tripId)).length;
    const cap = bTrips.length * (b.capacity || 0);
    return {
      busId: b.id,
      busName: b.name,
      fleet: b.fleet,
      trips: bTrips.length,
      booked,
      capacity: cap,
      utilizationPct: cap > 0 ? Math.round((booked / cap) * 100) : 0
    };
  });

  const totalBooked = filteredBookings.filter((b) => b.status === 'booked').length;
  const totalCancelled = filteredBookings.filter((b) => b.status !== 'booked').length;
  const totalCap = filteredTrips.filter((t) => t.status !== 'cancelled').reduce((s, t) => s + (busMap.get(t.busId)?.capacity || 0), 0);

  return {
    filters: { from: from || null, to: to || null, routeId: routeId || null },
    summary: {
      totalRoutes: routes.length,
      totalBuses: buses.length,
      totalTrips: filteredTrips.length,
      totalBookings: totalBooked,
      cancelledBookings: totalCancelled,
      avgOccupancyPct: totalCap > 0 ? Math.round((totalBooked / totalCap) * 100) : 0,
      delayedTrips: filteredTrips.filter((t) => t.status === 'delayed' || (t.delayMinutes || 0) > 0).length,
      cancelledTrips: filteredTrips.filter((t) => t.status === 'cancelled').length,
      totalSubscribers: subscriptions.length
    },
    routeDemand,
    utilizationTrend,
    peakHours,
    fleet,
    busUtilization,
    routes: routes.map((r) => ({ id: r.id, name: routeMap.get(r.id).name }))
  };
}

module.exports = { officerDashboard, analyticsOverview };
