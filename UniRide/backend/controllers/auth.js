'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const store = require('../services/userStore');
const validate = require('../validators/auth');

const sign = (user) => jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, { expiresIn: '8h' });

exports.register = async (req, res) => {
  const user = await store.register(validate.registration(req.body));
  res.status(201).json({ user });
};

exports.login = async (req, res) => {
  const { email, password } = validate.login(req.body);
  const user = await store.login(email, password);
  res.json({ token: sign(user), user });
};

exports.forgotPassword = async (req, res) => {
  await store.sendPasswordReset(validate.email(req.body?.email));
  res.json({ message: 'If that email exists, a reset link has been sent.' });
};

exports.me = async (req, res) => {
  const user = await store.findById(req.auth.sub);
  if (!user) return res.status(404).json({ message: 'Account not found.' });
  res.json({ user });
};
