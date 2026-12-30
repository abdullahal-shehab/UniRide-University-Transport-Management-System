'use strict';
const router = require('express').Router();
const controller = require('../controllers/auth');
const { requireAuth } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimit');
const wrap = require('../utils/wrap');

router.post('/register', authLimiter, wrap(controller.register));
router.post('/login', authLimiter, wrap(controller.login));
router.post('/forgot-password', authLimiter, wrap(controller.forgotPassword));
router.get('/me', requireAuth, wrap(controller.me));
router.put('/me', requireAuth, wrap(controller.updateProfile));
router.put('/password', authLimiter, requireAuth, wrap(controller.changePassword));

module.exports = router;
