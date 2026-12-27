'use strict';
// Firebase Auth holds the passwords, Firestore holds the profiles.
const { initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const config = require('../config');
const HttpError = require('../utils/HttpError');

const app = initializeApp({
  credential: cert(require(config.firebase.serviceAccountPath)),
  databaseURL: config.firebase.databaseURL || undefined
});
const auth = getAuth(app);
const users = getFirestore(app).collection('users');

// Password checks go through the Identity Toolkit REST API
async function identity(action, body) {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${config.firebase.apiKey}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  );
  const data = await res.json();
  return { ok: res.ok, data };
}

async function register({ password, ...profile }) {
  let record;
  try {
    record = await auth.createUser({
      email: profile.email,
      password,
      displayName: `${profile.firstName} ${profile.lastName}`
    });
  } catch (e) {
    if (e.code === 'auth/email-already-exists') {
      throw new HttpError(409, 'An account with this email already exists.');
    }
    throw e;
  }
  try {
    await users.doc(record.uid).set(profile);
  } catch (e) {
    await auth.deleteUser(record.uid);
    throw e;
  }
  return { id: record.uid, ...profile };
}

async function findById(id) {
  const snap = await users.doc(id).get();
  return snap.exists ? { id, ...snap.data() } : null;
}

async function login(email, password) {
  const { ok, data } = await identity('signInWithPassword', { email, password, returnSecureToken: true });
  if (!ok) throw new HttpError(401, 'Incorrect email or password.');
  const user = await findById(data.localId);
  if (!user) throw new HttpError(403, 'This account has no UniRide profile.');
  return user;
}

async function sendPasswordReset(email) {
  const { ok, data } = await identity('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  // An unknown email is not reported, so accounts cannot be discovered
  if (!ok && data.error?.message !== 'EMAIL_NOT_FOUND') {
    throw new HttpError(502, 'Could not send the reset email. Please try again.');
  }
}

module.exports = { register, login, findById, sendPasswordReset };
