'use strict';
const v = require('./common');

// Staff and admin accounts are never created through public registration
const PUBLIC_ROLES = ['student', 'faculty'];

function account(body, roles) {
  return {
    role: v.oneOf(body.role, roles, 'role'),
    firstName: v.required(body.firstName, 'First name'),
    lastName: v.required(body.lastName, 'Last name'),
    email: v.email(body.email),
    studentId: v.studentId(body.studentId),
    password: v.password(body.password)
  };
}

function login(body = {}) {
  const identifier = v.required(body.identifier || body.email, 'University ID');
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) v.fail('Please enter your password.');
  return { identifier, password };
}

const profile = (body = {}) => ({
  firstName: v.required(body.firstName, 'First name'),
  lastName: v.required(body.lastName, 'Last name'),
  phone: v.text(body.phone).slice(0, 20)
});

module.exports = {
  registration: (body = {}) => account(body, PUBLIC_ROLES),
  adminAccount: (body = {}) => account(body, v.ROLES),
  login,
  profile,
  email: v.email
};
