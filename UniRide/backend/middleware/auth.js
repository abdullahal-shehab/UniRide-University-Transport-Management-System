'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const store = require('../services/userStore');
const wrap = require('../utils/wrap');

// The account is read on every request, so disabling a user or changing a role works at once
exports.requireAuth = wrap(async (req, res, next) => {
  const [type, token] = (req.headers.authorization || '').split(' ');
  let claims;
  try {
    if (type !== 'Bearer') throw new Error('missing token');
    claims = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch (e) {
    return res.status(401).json({ message: 'Please sign in again.' });
  }
  const user = await store.findRaw(claims.sub);
  if (!user || user.active === false || (user.tokenVersion || 0) !== claims.v) {
    return res.status(401).json({ message: 'Please sign in again.' });
  }
  req.user = user;
  next();
});

exports.requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : res.status(403).json({ message: 'Access denied.' });
