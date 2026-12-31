'use strict';
const HttpError = require('../utils/HttpError');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = ['student', 'faculty', 'transport_officer', 'driver', 'conductor', 'admin'];

const fail = (message) => { throw new HttpError(400, message); };
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const required = (v, label) => text(v).slice(0, 80) || fail(`${label} is required.`);
const oneOf = (v, list, label) => (list.includes(v) ? v : fail(`Please select a valid ${label}.`));

function int(v, label, min, max) {
  const n = Number(v);
  if (v === '' || v === undefined || !Number.isInteger(n) || n < min || n > max) {
    fail(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

function email(value) {
  const v = text(value).toLowerCase();
  return EMAIL_RE.test(v) ? v : fail('Please enter a valid email address.');
}

function password(v) {
  return typeof v === 'string' && v.length >= 8 ? v : fail('Password must be at least 8 characters.');
}

function studentId(v) {
  const id = text(v);
  return /^[A-Za-z0-9-]{1,30}$/.test(id) ? id : fail('University ID may use letters, numbers and hyphens only.');
}

module.exports = { ROLES, fail, text, required, oneOf, int, email, password, studentId };
