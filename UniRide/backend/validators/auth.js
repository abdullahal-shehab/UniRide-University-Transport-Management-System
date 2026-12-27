'use strict';
const HttpError = require('../utils/HttpError');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Staff and admin accounts are never created through public registration
const PUBLIC_ROLES = ['student', 'faculty'];

const text = (v) => (typeof v === 'string' ? v.trim() : '');

function email(value) {
  const v = text(value).toLowerCase();
  if (!EMAIL_RE.test(v)) throw new HttpError(400, 'Please enter a valid email address.');
  return v;
}

function registration(body = {}) {
  const data = {
    role: text(body.role),
    firstName: text(body.firstName),
    lastName: text(body.lastName),
    email: email(body.email),
    studentId: text(body.studentId),
    password: typeof body.password === 'string' ? body.password : ''
  };
  if (!PUBLIC_ROLES.includes(data.role)) throw new HttpError(400, 'Please select Student or Faculty.');
  if (!data.firstName || !data.lastName) throw new HttpError(400, 'First and last name are required.');
  if (!data.studentId) throw new HttpError(400, 'Student/Staff ID is required.');
  if (data.password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
  return data;
}

function login(body = {}) {
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) throw new HttpError(400, 'Please enter your password.');
  return { email: email(body.email), password };
}

module.exports = { registration, login, email };
