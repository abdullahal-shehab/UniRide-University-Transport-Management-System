'use strict';
// Accounts. Firebase Auth holds passwords when set up; otherwise bcrypt hashes are stored locally.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');
const db = require('./db');
const HttpError = require('../utils/HttpError');

const useFirebase = config.firebase.enabled;
const auth = useFirebase ? require('firebase-admin/auth').getAuth() : null;
const publicUser = ({ passwordHash, tokenVersion, ...user }) => user;
const idKey = (studentId) => studentId.toLowerCase();

// Password checks go through the Identity Toolkit REST API
async function identity(action, body) {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${config.firebase.apiKey}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  );
  return { ok: res.ok, data: await res.json() };
}

async function checkPassword(user, password) {
  if (!useFirebase) return bcrypt.compare(password, user.passwordHash || '');
  const { ok } = await identity('signInWithPassword', { email: user.email, password, returnSecureToken: true });
  return ok;
}

async function findBy(field, value) {
  const wanted = value.toLowerCase();
  return (await db.list('users')).find((u) => (u[field] || '').toLowerCase() === wanted) || null;
}

async function create({ password, ...profile }) {
  if (await findBy('email', profile.email)) throw new HttpError(409, 'An account with this email already exists.');
  const key = idKey(profile.studentId);
  if (await findBy('studentId', profile.studentId) || !(await db.create('userIds', key, { email: profile.email }))) {
    throw new HttpError(409, 'An account with this University ID already exists.');
  }
  try {
    const user = { ...profile, active: true, createdAt: new Date().toISOString() };
    let id;
    if (useFirebase) {
      id = (await auth.createUser({
        email: user.email, password, displayName: `${user.firstName} ${user.lastName}`
      })).uid;
    } else {
      id = crypto.randomUUID();
      user.passwordHash = await bcrypt.hash(password, 10);
    }
    await db.set('users', id, user);
    return publicUser({ ...user, id });
  } catch (e) {
    await db.remove('userIds', key);
    if (e.code === 'auth/email-already-exists') throw new HttpError(409, 'An account with this email already exists.');
    throw e;
  }
}

// identifier is a University ID or an email address
async function login(identifier, password) {
  const user = await findBy(identifier.includes('@') ? 'email' : 'studentId', identifier);
  if (!user || !(await checkPassword(user, password))) throw new HttpError(401, 'Incorrect ID or password.');
  if (user.active === false) throw new HttpError(403, 'This account is disabled. Contact the transport office.');
  return user;
}

async function setPassword(user, password) {
  const tokenVersion = (user.tokenVersion || 0) + 1; // signs out older sessions
  if (useFirebase) {
    await auth.updateUser(user.id, { password });
    await db.update('users', user.id, { tokenVersion });
  } else {
    await db.update('users', user.id, { tokenVersion, passwordHash: await bcrypt.hash(password, 10) });
  }
  return { ...user, tokenVersion };
}

async function sendPasswordReset(email) {
  if (!useFirebase) throw new HttpError(501, 'Password reset needs Firebase to be set up.');
  const { ok, data } = await identity('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  // An unknown email is not reported, so accounts cannot be discovered
  if (!ok && data.error?.message !== 'EMAIL_NOT_FOUND') {
    throw new HttpError(502, 'Could not send the reset email. Please try again.');
  }
}

module.exports = {
  create, login, setPassword, checkPassword, sendPasswordReset, publicUser,
  findRaw: (id) => db.get('users', id),
  list: async () => (await db.list('users')).map(publicUser)
};
