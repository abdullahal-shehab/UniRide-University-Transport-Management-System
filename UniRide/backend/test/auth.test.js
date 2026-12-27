'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Tests always use a throwaway local store, never Firebase
process.env.UNIRIDE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'uniride-'));
process.env.FIREBASE_API_KEY = 'your-api-key';
const app = require('../app');

test('register, sign in and read the profile', async (t) => {
  const server = app.listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}/api/v1`;
  const post = (p, body) => fetch(base + p, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const user = { role: 'student', firstName: 'Test', lastName: 'User', email: 'T@uni.edu', studentId: '1', password: 'password123' };

  assert.strictEqual((await post('/auth/register', { ...user, role: 'admin' })).status, 400);
  assert.strictEqual((await post('/auth/register', user)).status, 201);
  assert.strictEqual((await post('/auth/register', user)).status, 409);
  assert.strictEqual((await post('/auth/login', { email: 't@uni.edu', password: 'wrong-pass' })).status, 401);

  const res = await post('/auth/login', { email: 't@uni.edu', password: 'password123' });
  const { token, user: saved } = await res.json();
  assert.strictEqual(res.status, 200);
  assert.strictEqual(saved.passwordHash, undefined);

  const me = await fetch(base + '/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  assert.strictEqual((await me.json()).user.email, 't@uni.edu');
  assert.strictEqual((await fetch(base + '/auth/me')).status, 401);
});
