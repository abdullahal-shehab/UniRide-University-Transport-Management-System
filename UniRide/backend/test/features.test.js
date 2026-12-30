'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.UNIRIDE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'uniride-features-'));
process.env.FIREBASE_API_KEY = 'your-api-key';
process.env.OSRM_ENABLED = 'false'; // deterministic offline routing test
const app = require('../app');
const store = require('../services/userStore');

test('all 10 UniRide requirements work end-to-end', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}/api/v1`;

  const rawFetch = (method, url, token, body) =>
    fetch(base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

  const call = async (method, url, token, body) => {
    const res = await rawFetch(method, url, token, body);
    const json = await res.json().catch(() => ({}));
    return { status: res.status, headers: res.headers, ...json };
  };

  const makeAccount = async (role, studentId) => {
    const user = await store.create({
      role, studentId, firstName: role, lastName: studentId,
      email: `${studentId.toLowerCase()}@uni.edu`, password: 'password123'
    });
    const login = await call('POST', '/auth/login', null, { identifier: studentId, password: 'password123' });
    return { ...user, token: login.token };
  };

  const admin = await makeAccount('admin', 'ADM1');
  const officer = await makeAccount('transport_officer', 'OFF1');
  const driver = await makeAccount('driver', 'DRV1');
  const helper = await makeAccount('helper', 'HLP1');
  const student = await makeAccount('student', 'STU1');

  // 10. Security headers & rate limiting headers
  const health = await rawFetch('GET', '/health');
  assert.strictEqual(health.status, 200);
  assert.strictEqual(health.headers.get('x-content-type-options'), 'nosniff');
  assert.strictEqual(health.headers.get('x-frame-options'), 'SAMEORIGIN');

  // 10. RBAC: student cannot access officer/admin endpoints
  assert.strictEqual((await call('GET', '/officer/dashboard', student.token)).status, 403);
  assert.strictEqual((await call('GET', '/analytics/overview', student.token)).status, 403);
  assert.strictEqual((await call('GET', '/admin/backup', officer.token)).status, 403);
  assert.strictEqual((await call('GET', '/officer/dashboard', officer.token)).status, 200);

  // 1. Route & Stop Management with pickup/dropoff points & colors
  const routeRes = await call('POST', '/transport/routes', officer.token, {
    name: 'Uttara Express',
    description: 'Morning campus route',
    color: '#0066d6',
    stops: [
      { name: 'Uttara Sector 10', lat: 23.8759, lng: 90.3795, type: 'pickup', offsetMin: 0 },
      { name: 'Airport Gate', lat: 23.8513, lng: 90.4080, type: 'both', offsetMin: 15 },
      { name: 'Main Campus', lat: 23.8103, lng: 90.4125, type: 'dropoff', offsetMin: 35 }
    ]
  });
  assert.strictEqual(routeRes.status, 201);
  const route = routeRes.item;
  assert.strictEqual(route.stops[0].type, 'pickup');
  assert.strictEqual(route.stops[2].type, 'dropoff');
  assert.strictEqual((await call('GET', '/routes', student.token)).items.length, 1);

  const bus = (await call('POST', '/transport/buses', officer.token, {
    name: 'Express-01', fleet: 'student', capacity: 30, plateNumber: 'DH-1234'
  })).item;

  // 2. Trip & Schedule Management with conflict detection & helper role
  const tripPayload = {
    routeId: route.id, busId: bus.id, driverId: driver.id, conductorId: helper.id,
    date: '2099-05-10', time: '08:00', durationMinutes: 60, reservedSeats: 2, releaseCutoff: 30
  };
  const trip = (await call('POST', '/transport/trips', officer.token, tripPayload)).item;
  assert.ok(trip.id);

  const clashCheck = await call('POST', '/transport/trips/check-conflict', officer.token, {
    ...tripPayload, time: '08:30'
  });
  assert.strictEqual(clashCheck.conflict, true);
  assert.ok(clashCheck.details.reasons.includes('bus'));

  // Student books a seat & subscribes to route
  assert.strictEqual((await call('POST', `/trips/${trip.id}/bookings`, student.token, { seat: 5 })).status, 201);

  // 6. Route Subscription
  const sub = await call('POST', '/subscriptions', student.token, {
    routeId: route.id, preferredStop: 'Airport Gate', notifyDelay: true, notifyCancel: true, notifyRouteChange: true
  });
  assert.strictEqual(sub.status, 201);
  assert.strictEqual((await call('GET', '/subscriptions', student.token)).items.length, 1);

  // Reschedule trip triggers alert
  const resched = await call('POST', `/transport/trips/${trip.id}/reschedule`, officer.token, {
    date: '2099-05-10', time: '09:00', reason: 'Morning exam'
  });
  assert.strictEqual(resched.status, 200);
  assert.strictEqual(resched.item.time, '09:00');
  assert.ok(resched.item.rescheduledFrom);

  // Route stop change triggers route_change alert
  const routeEdit = await call('PUT', `/transport/routes/${route.id}`, officer.token, {
    name: 'Uttara Express',
    color: '#0066d6',
    stops: [
      ...route.stops,
      { name: 'Library Block', lat: 23.809, lng: 90.415, type: 'dropoff', offsetMin: 40 }
    ]
  });
  assert.strictEqual(routeEdit.status, 200);

  // 3. Driver & Helper profiles, license expiry warning, duty rosters, boarding attendance
  const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const prof = await call('PUT', `/staff/profiles/${driver.id}`, officer.token, {
    licenseNumber: 'DL-9988', licenseClass: 'Heavy', licenseExpiry: soon,
    experienceYears: 6, availability: 'available', assignedBusId: bus.id
  });
  assert.strictEqual(prof.status, 200);
  assert.strictEqual(prof.item.licenseStatus, 'expiring_soon');

  const roster = await call('POST', '/staff/rosters', officer.token, {
    staffId: driver.id, date: '2099-05-10', shift: 'morning',
    startTime: '07:00', endTime: '14:00', busId: bus.id, routeId: route.id
  });
  assert.strictEqual(roster.status, 201);
  // Overlapping roster conflict
  assert.strictEqual((await call('POST', '/staff/rosters', officer.token, {
    staffId: driver.id, date: '2099-05-10', shift: 'afternoon',
    startTime: '12:00', endTime: '18:00'
  })).status, 409);

  // RFID card & boarding attendance check-in by helper
  assert.strictEqual((await call('POST', '/admin/cards', admin.token, { uid: 'TAG999', studentId: 'STU1' })).status, 201);
  const att = await call('POST', `/staff/trips/${trip.id}/attendance`, helper.token, {
    cardUid: 'TAG999', status: 'boarded'
  });
  assert.strictEqual(att.status, 200);
  const manifest = await call('GET', `/staff/trips/${trip.id}/manifest`, helper.token);
  assert.strictEqual(manifest.summary.boarded, 1);

  // 4. Live Bus Tracking & ETA
  const gps = await call('POST', '/tracking/update', driver.token, {
    busId: bus.id, tripId: trip.id, lat: 23.86, lng: 90.39, speedKmh: 30
  });
  assert.strictEqual(gps.status, 200);
  assert.ok(gps.item.nextStop);
  assert.ok(gps.item.etaMinutes >= 1);
  const live = await call('GET', '/tracking/live', student.token);
  assert.strictEqual(live.items.length, 1);
  assert.ok(live.items[0].stopEtas.length >= 2);
  const singleBus = await call('GET', `/tracking/buses/${bus.id}`, student.token);
  assert.strictEqual(singleBus.status, 200);
  assert.ok(singleBus.item.etaMinutes >= 1);
  assert.strictEqual((await call('POST', '/tracking/stop', driver.token, { busId: bus.id })).status, 200);

  // Cached backend OSRM routing proxy
  const routed1 = await call('GET', `/routing/route/${route.id}`, student.token);
  assert.strictEqual(routed1.status, 200);
  assert.strictEqual(routed1.cached, false);
  assert.ok(routed1.coordinates.length >= 2);
  const routed2 = await call('GET', `/routing/route/${route.id}`, student.token);
  assert.strictEqual(routed2.cached, true, 'second route request should hit cache');

  const etaRes = await call('GET', '/routing/eta?lat=23.86&lng=90.39&destLat=23.8103&destLng=90.4125', student.token);
  assert.strictEqual(etaRes.status, 200);
  assert.ok(etaRes.durationMin >= 1);
  assert.strictEqual((await call('POST', '/routing/preview', student.token, { stops: route.stops })).status, 403);
  assert.strictEqual((await call('POST', '/routing/preview', officer.token, { stops: route.stops })).status, 200);
  const cacheStats = await call('GET', '/routing/cache-stats', officer.token);
  assert.ok(cacheStats.hits >= 1);
  assert.strictEqual((await call('DELETE', '/routing/cache', officer.token)).status, 403);
  assert.strictEqual((await call('DELETE', '/routing/cache', admin.token)).status, 200);

  // 5. Delay alerts, announcements, FCM token & read status
  assert.strictEqual((await call('POST', '/notifications/fcm-token', student.token, { token: 'demo-fcm-token-123' })).status, 201);
  assert.strictEqual((await call('POST', `/transport/trips/${trip.id}/status`, driver.token, {
    status: 'delayed', delayMinutes: 20, delayReason: 'Traffic jam'
  })).status, 200);
  assert.strictEqual((await call('POST', '/notifications/announcements', officer.token, {
    title: 'Welcome Spring Term', message: 'All shuttles run on normal schedule.'
  })).status, 201);

  const inbox = await call('GET', '/notifications', student.token);
  assert.ok(inbox.items.length >= 3, 'should receive reschedule, route_change, delay, and announcement alerts');
  assert.ok(inbox.unreadCount >= 3);
  await call('POST', '/notifications/read-all', student.token);
  assert.strictEqual((await call('GET', '/notifications', student.token)).unreadCount, 0);

  // 7. Transport Officer Dashboard
  const dash = await call('GET', '/officer/dashboard', officer.token);
  assert.strictEqual(dash.kpis.totalBuses, 1);
  assert.strictEqual(dash.kpis.expiringLicenses, 1);
  assert.strictEqual(dash.kpis.totalBoarded, 1);

  // 8. Transport Analytics
  const analytics = await call('GET', '/analytics/overview', officer.token);
  assert.strictEqual(analytics.summary.totalBookings, 1);
  assert.strictEqual(analytics.routeDemand[0].subscribers, 1);
  assert.strictEqual(analytics.utilizationTrend.length, 1);

  // 9. Reports & Export (PDF + Excel)
  for (const type of ['ridership', 'rosters', 'bookings', 'delays', 'fleet_summary']) {
    const prev = await call('GET', `/reports/preview?type=${type}`, officer.token);
    assert.strictEqual(prev.status, 200);
    assert.ok(prev.columns.length > 0);
  }
  const pdfRes = await rawFetch('GET', '/reports/export?type=ridership&format=pdf', officer.token);
  assert.strictEqual(pdfRes.status, 200);
  assert.match(pdfRes.headers.get('content-type'), /application\/pdf/);
  const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
  assert.strictEqual(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');

  const xlsxRes = await rawFetch('GET', '/reports/export?type=bookings&format=xlsx', officer.token);
  assert.strictEqual(xlsxRes.status, 200);
  assert.match(xlsxRes.headers.get('content-type'), /spreadsheetml\.sheet/);
  const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
  assert.strictEqual(xlsxBuf.subarray(0, 2).toString('utf8'), 'PK');

  // 10. Searchable Audit Logs + Backup & Restore
  const auditSearch = await call('GET', '/admin/audit?category=report', admin.token);
  assert.ok(auditSearch.items.length >= 2);

  const backupStats = await call('GET', '/admin/backup/stats', admin.token);
  assert.ok(backupStats.totalRecords >= 10);

  const snapshot = await call('GET', '/admin/backup', admin.token);
  assert.strictEqual(snapshot.app, 'uniride');
  assert.ok(snapshot.checksum);

  // Tampered checksum is rejected
  const badRestore = await call('POST', '/admin/restore', admin.token, {
    mode: 'merge',
    backup: { ...snapshot, data: { ...snapshot.data, buses: [] } }
  });
  assert.strictEqual(badRestore.status, 400);

  // Valid merge restore succeeds
  const goodRestore = await call('POST', '/admin/restore', admin.token, {
    mode: 'merge',
    backup: snapshot
  });
  assert.strictEqual(goodRestore.status, 200);

  // Unsubscribe
  assert.strictEqual((await call('DELETE', `/subscriptions/${route.id}`, student.token)).status, 200);
});
