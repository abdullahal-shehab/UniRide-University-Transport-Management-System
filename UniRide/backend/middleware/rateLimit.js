'use strict';
const { rateLimit } = require('express-rate-limit');
const config = require('../config');

const makeLimiter = (limit, message, windowMs = config.rateLimit.windowMs) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { message }
  });

exports.apiLimiter = makeLimiter(
  config.rateLimit.max,
  'Too many requests. Please slow down and try again shortly.'
);

exports.authLimiter = makeLimiter(
  config.rateLimit.authMax,
  'Too many attempts. Please try again later.'
);

exports.trackingLimiter = makeLimiter(
  config.rateLimit.trackingMax,
  'Location update rate limit reached. Please wait a moment.',
  60 * 1000
);

exports.exportLimiter = makeLimiter(
  config.rateLimit.exportMax,
  'Too many report exports. Please try again shortly.'
);
