'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');

exports.requireAuth = (req, res, next) => {
  const [type, token] = (req.headers.authorization || '').split(' ');
  try {
    if (type !== 'Bearer') throw new Error('missing token');
    req.auth = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    next();
  } catch (e) {
    res.status(401).json({ message: 'Please sign in again.' });
  }
};

exports.requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.auth?.role) ? next() : res.status(403).json({ message: 'Access denied.' });
