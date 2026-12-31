'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.UNIRIDE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'uniride-'));
process.env.FIREBASE_API_KEY = 'your-api-key';
const app = require('../app');
const store = require('../services/userStore');

test('boarding, tracking, alerts, reports and backup', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}/api/v1`;
  const send = (method, url, token, body) => fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body)
  });
  const call = async (...args) => {
    const res = await send(...args);
    return { status: res.status, ...(await res.json()) };
  };
  const account = async (role, studentId) => {
    const user = await store.create({ role, studentId, firstName: role, lastName: 'Test', email: `${studentId}@uni.edu`, password: 'password123' });
    const { token } = await call('POST', '/auth/login', null, { identifier: studentId, password: 'password123' });
    return { ...user, token };
  };

  const admin = await account('admin', 'A1');
  const officer = await account('transport_officer', 'O1');
  const student = await account('student', 'S1');
  const other = await account('student', 'S2');
  const driver = await account('driver', 'D1');
  const conductor = await account('conductor', 'C1');
  const make = async (name, body) => (await call('POST', `/admin/${name}`, officer.token, body)).item;
  const bus = await make('buses', { name: 'Bus 1', fleet: 'student', capacity: 4 });
  const route = await make('routes', { name: 'R1', stops: 'Gate, 23.8, 90.4\nCampus, 23.9, 90.3' });
  const trip = await make('trips', {
    routeId: route.id, busId: bus.id, driverId: driver.id, conductorId: conductor.id,
    date: '2099-01-02', time: '08:00', reservedSeats: 0, releaseCutoff: 30
  });

  assert.strictEqual((await call('GET', '/admin/audit', officer.token)).status, 403);
  assert.strictEqual((await call('PATCH', `/admin/users/${admin.id}`, officer.token, { active: false })).status, 403);
  assert.strictEqual((await call('PATCH', `/admin/users/${driver.id}`, officer.token, { licenseNo: 'DL-1' })).item.licenseNo, 'DL-1');

  const booking = (await call('POST', `/trips/${trip.id}/bookings`, student.token, { seat: 1 })).item;
  assert.strictEqual((await call('GET', '/duty', driver.token)).items.length, 1);
  assert.strictEqual((await call('POST', `/trips/${trip.id}/board`, student.token, { code: 'S1' })).status, 403);
  assert.strictEqual((await call('POST', `/trips/${trip.id}/board`, conductor.token, { code: 'S2' })).status, 400);
  assert.strictEqual((await call('POST', `/trips/${trip.id}/board`, conductor.token, { code: 's1' })).status, 200);
  assert.strictEqual((await call('POST', `/trips/${trip.id}/board`, conductor.token, { code: 'S1' })).status, 409);
  assert.strictEqual((await call('POST', `/bookings/${booking.id}/cancel`, student.token)).status, 400);

  assert.strictEqual((await call('POST', `/trips/${trip.id}/location`, conductor.token, { lat: 23.8, lng: 90.4 })).status, 403);
  assert.strictEqual((await call('POST', `/trips/${trip.id}/location`, driver.token, { lat: 23.8, lng: 90.4 })).status, 200);
  assert.ok((await call('GET', '/tracking', student.token)).items[0].etaMinutes > 0);
  await call('DELETE', `/trips/${trip.id}/location`, driver.token);
  assert.strictEqual((await call('GET', '/tracking', student.token)).items.length, 0);

  await call('POST', `/trips/${trip.id}/delay`, driver.token, { minutes: 10, reason: 'Traffic' });
  assert.strictEqual((await call('GET', '/notifications', student.token)).items.length, 1);
  assert.strictEqual((await call('GET', '/notifications', other.token)).items.length, 0);
  await call('PUT', `/subscriptions/${route.id}`, other.token, { on: true });
  assert.strictEqual((await call('GET', '/notifications', other.token)).items.length, 1);

  assert.strictEqual((await call('GET', '/analytics', officer.token)).bookings, 1);
  for (const type of ['ridership', 'rosters', 'bookings']) {
    for (const format of ['pdf', 'xlsx']) assert.strictEqual((await send('GET', `/reports/${type}.${format}`, officer.token)).status, 200);
  }
  assert.strictEqual((await send('GET', `/bookings/${booking.id}/ticket`, student.token)).headers.get('content-type'), 'application/pdf');
  assert.strictEqual((await send('GET', `/bookings/${booking.id}/ticket`, other.token)).status, 404);

  assert.strictEqual((await send('GET', '/admin/backup', officer.token)).status, 403);
  const backup = await (await send('GET', '/admin/backup', admin.token)).json();
  await make('buses', { name: 'Extra', fleet: 'student', capacity: 10 });
  assert.strictEqual((await call('POST', '/admin/restore', admin.token, { app: 'uniride', data: {} })).status, 400);
  assert.strictEqual((await call('POST', '/admin/restore', admin.token, backup)).status, 200);
  assert.strictEqual((await call('GET', '/admin/buses', admin.token)).items.length, 1);
});
