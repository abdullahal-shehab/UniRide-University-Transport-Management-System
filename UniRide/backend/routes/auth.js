'use strict';
const router = require('express').Router();
const { rateLimit } = require('express-rate-limit');
const controller = require('../controllers/auth');
const { requireAuth } = require('../middleware/auth');

const limiter = rateLimit({
  windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  limit: Number(process.env.RATE_LIMIT_MAX_REQUESTS) || 100,
  message: { message: 'Too many attempts. Please try again later.' }
});
// Express 4 does not catch errors from async handlers by itself
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

router.post('/register', limiter, wrap(controller.register));
router.post('/login', limiter, wrap(controller.login));
router.post('/forgot-password', limiter, wrap(controller.forgotPassword));
router.get('/me', requireAuth, wrap(controller.me));

module.exports = router;
