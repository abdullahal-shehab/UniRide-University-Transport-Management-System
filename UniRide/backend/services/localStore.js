'use strict';
// Used only while Firebase is not configured. Saves users to a JSON file.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');
const HttpError = require('../utils/HttpError');

const file = path.join(config.dataDir, 'users.json');

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

function writeAll(users) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(users, null, 2));
}

const publicUser = ({ passwordHash, ...user }) => user;

async function register({ password, ...profile }) {
  const passwordHash = await bcrypt.hash(password, 10);
  // Read after hashing so two registrations cannot overwrite each other
  const users = readAll();
  if (users.some((u) => u.email === profile.email)) {
    throw new HttpError(409, 'An account with this email already exists.');
  }
  const user = { id: crypto.randomUUID(), ...profile, passwordHash };
  users.push(user);
  writeAll(users);
  return publicUser(user);
}

async function login(email, password) {
  const user = readAll().find((u) => u.email === email);
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new HttpError(401, 'Incorrect email or password.');
  }
  return publicUser(user);
}

async function findById(id) {
  const user = readAll().find((u) => u.id === id);
  return user ? publicUser(user) : null;
}

async function sendPasswordReset() {
  throw new HttpError(501, 'Password reset needs Firebase to be set up.');
}

module.exports = { register, login, findById, sendPasswordReset };
