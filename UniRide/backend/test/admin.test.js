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

test('roles, profile, cards and trips', async (t) => {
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
  const person = (role, studentId) => ({
    role, studentId, firstName: role, lastName: 'Test', email: `${studentId}@uni.edu`, password: 'password123'
  });
  const signIn = async (identifier) => (await call('POST', '/auth/login', null, { identifier, password: 'password123' })).token;

  await store.create(person('admin', 'A1'));
  const admin = await signIn('a1');
  assert.ok(admin, 'sign in with University ID');

  await call('POST', '/auth/register', null, person('student', 'S1'));
  const student = await signIn('S1');
  assert.strictEqual((await call('GET', '/admin/users', student)).status, 403);
  assert.strictEqual((await call('GET', '/admin/users')).status, 401);
  assert.strictEqual((await call('POST', '/auth/register', null, { ...person('student', 's1'), email: 'x@uni.edu' })).status, 409);

  const driver = (await call('POST', '/admin/users', admin, person('driver', 'D1'))).item;
  const conductor = (await call('POST', '/admin/users', admin, person('conductor', 'C1'))).item;

  assert.strictEqual((await call('POST', '/admin/cards', admin, { uid: 'card01', studentId: 'S1' })).status, 201);
  assert.strictEqual((await call('POST', '/admin/cards', admin, { uid: 'CARD01', studentId: 'D1' })).status, 409);
  await call('POST', '/admin/cards', admin, { uid: 'CARD02', studentId: 'S1' });
  const cards = (await call('GET', '/admin/cards', admin)).items;
  assert.strictEqual(cards.find((c) => c.id === 'CARD01').status, 'revoked');

  const bus = (await call('POST', '/admin/buses', admin, { name: 'Bus 1', fleet: 'student', capacity: 40 })).item;
  const route = (await call('POST', '/admin/routes', admin, { name: 'R1', stops: 'Gate, 23.8, 90.4\nCampus, 23.9, 90.3' })).item;
  const trip = {
    routeId: route.id, busId: bus.id, driverId: driver.id, conductorId: conductor.id,
    date: '2027-01-02', time: '08:00', reservedSeats: 5, releaseCutoff: 30
  };
  assert.strictEqual((await call('POST', '/admin/trips', admin, trip)).status, 201);
  assert.strictEqual((await call('POST', '/admin/trips', admin, { ...trip, time: '08:30' })).status, 409);
  assert.strictEqual((await call('POST', '/admin/trips', admin, { ...trip, date: '2027-02-30' })).status, 400);
  assert.strictEqual((await call('DELETE', `/admin/buses/${bus.id}`, admin)).status, 400);

  const changed = await call('PUT', '/auth/password', student, { currentPassword: 'password123', newPassword: 'newpassword1' });
  assert.strictEqual(changed.status, 200);
  assert.strictEqual((await call('GET', '/auth/me', student)).status, 401);
  assert.strictEqual((await call('GET', '/auth/me', changed.token)).status, 200);

  const saved = (await call('GET', '/auth/me', changed.token)).user;
  await call('PATCH', `/admin/users/${saved.id}`, admin, { active: false });
  assert.strictEqual((await call('GET', '/auth/me', changed.token)).status, 401);
  assert.ok((await call('GET', '/admin/audit', admin)).items.length > 5);
});
