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

test('seat booking', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}/api/v1`;
  const call = async (method, url, token, body) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body)
    });
    return { status: res.status, ...(await res.json()) };
  };
  const account = async (role, studentId) => {
    const user = await store.create({ role, studentId, firstName: role, lastName: 'Test', email: `${studentId}@uni.edu`, password: 'password123' });
    const { token } = await call('POST', '/auth/login', null, { identifier: studentId, password: 'password123' });
    return { ...user, token };
  };

  const admin = await account('admin', 'A1');
  const [s1, s2, far] = [await account('student', 'S1'), await account('student', 'S2'), await account('student', 'S3')];
  const teacher = await account('faculty', 'F1');
  await call('PATCH', `/admin/users/${far.id}`, admin.token, { longDistance: true });
  const driver = await account('driver', 'D1');
  const conductor = await account('conductor', 'C1');
  const make = async (name, body) => (await call('POST', `/admin/${name}`, admin.token, body)).item;
  const bus = await make('buses', { name: 'Bus 1', fleet: 'student', capacity: 4 });
  const route = await make('routes', { name: 'R1', stops: 'Gate, 23.8, 90.4\nCampus, 23.9, 90.3' });
  const tripBody = {
    routeId: route.id, busId: bus.id, driverId: driver.id, conductorId: conductor.id,
    date: '2099-01-02', time: '08:00', reservedSeats: 1, releaseCutoff: 30
  };
  const trip = await make('trips', tripBody);
  const book = (user, seat) => call('POST', `/trips/${trip.id}/bookings`, user.token, { seat });

  assert.strictEqual((await call('GET', '/trips', s1.token)).items[0].free, 3);
  assert.strictEqual((await call('GET', '/trips', teacher.token)).items.length, 0);
  assert.strictEqual((await book(teacher, 2)).status, 403);
  assert.strictEqual((await book(s1, 1)).status, 400, 'reserved seat');
  assert.strictEqual((await book(s1, 9)).status, 400);

  const race = await Promise.all([book(s1, 2), book(s2, 2)]);
  assert.deepStrictEqual(race.map((r) => r.status).sort(), [201, 409]);
  const [winner, loser] = race[0].status === 201 ? [s1, s2] : [s2, s1];
  assert.strictEqual((await book(winner, 3)).status, 409, 'one seat per rider');
  assert.strictEqual((await book(loser, 3)).status, 201);
  assert.strictEqual((await book(far, 1)).status, 201);

  const id = race.find((r) => r.status === 201).item.id;
  assert.strictEqual((await call('POST', `/bookings/${id}/cancel`, loser.token)).status, 404);
  assert.strictEqual((await call('DELETE', `/admin/trips/${trip.id}`, admin.token)).status, 400);
  assert.strictEqual((await call('PUT', `/admin/buses/${bus.id}`, admin.token, { name: 'Bus 1', fleet: 'student', capacity: 2 })).status, 400);
  assert.strictEqual((await call('POST', `/bookings/${id}/cancel`, winner.token)).status, 200);
  assert.strictEqual((await book(winner, 2)).status, 201, 'cancelled seat is free again');
});
