'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const store = require('../services/userStore');
const db = require('../services/db');
const validate = require('../validators/auth');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

const sign = (user) =>
  jwt.sign({ sub: user.id, v: user.tokenVersion || 0 }, config.jwtSecret, { expiresIn: '8h' });

exports.register = async (req, res) => {
  const user = await store.create(validate.registration(req.body));
  res.status(201).json({ user });
};

exports.login = async (req, res) => {
  const { identifier, password } = validate.login(req.body);
  const user = await store.login(identifier, password);
  res.json({ token: sign(user), user: store.publicUser(user) });
};

exports.forgotPassword = async (req, res) => {
  await store.sendPasswordReset(validate.email(req.body?.email));
  res.json({ message: 'If that email exists, a reset link has been sent.' });
};

exports.me = async (req, res) => res.json({ user: store.publicUser(req.user) });

exports.updateProfile = async (req, res) => {
  const patch = validate.profile(req.body);
  await db.update('users', req.user.id, patch);
  res.json({ user: store.publicUser({ ...req.user, ...patch }) });
};

exports.changePassword = async (req, res) => {
  const current = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const next = v.password(req.body?.newPassword);
  if (!(await store.checkPassword(req.user, current))) throw new HttpError(400, 'Current password is incorrect.');
  const user = await store.setPassword(req.user, next);
  res.json({ token: sign(user), message: 'Password changed.' });
};
