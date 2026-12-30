'use strict';
const HttpError = require('../utils/HttpError');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const ROLES = ['student', 'faculty', 'transport_officer', 'driver', 'conductor', 'helper', 'admin'];
const RIDER_ROLES = ['student', 'faculty'];
const HELPER_ROLES = ['conductor', 'helper'];
const OFFICER_ROLES = ['transport_officer', 'admin'];
const STAFF_ROLES = ['transport_officer', 'driver', 'conductor', 'helper', 'admin'];

const fail = (message) => { throw new HttpError(400, message); };
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const required = (v, label, max = 80) => text(v).slice(0, max) || fail(`${label} is required.`);
const optionalText = (v, max = 300) => text(v).slice(0, max);
const oneOf = (v, list, label) => (list.includes(v) ? v : fail(`Please select a valid ${label}.`));

function int(v, label, min, max) {
  const n = Number(v);
  if (v === '' || v === undefined || v === null || !Number.isInteger(n) || n < min || n > max) {
    fail(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

function num(v, label, min, max) {
  const n = Number(v);
  if (v === '' || v === undefined || v === null || !Number.isFinite(n) || n < min || n > max) {
    fail(`${label} must be a number from ${min} to ${max}.`);
  }
  return n;
}

function date(value, label = 'date') {
  const str = text(value);
  const day = new Date(`${str}T00:00:00Z`);
  if (!DATE_RE.test(str) || Number.isNaN(day.getTime()) || !day.toISOString().startsWith(str)) {
    fail(`Please enter a valid ${label}.`);
  }
  return str;
}

function time(value, label = 'time') {
  const str = text(value);
  if (!TIME_RE.test(str)) fail(`Please enter a valid ${label}.`);
  return str;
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

module.exports = {
  ROLES, RIDER_ROLES, HELPER_ROLES, OFFICER_ROLES, STAFF_ROLES,
  fail, text, required, optionalText, oneOf, int, num, date, time, email, password, studentId
};
