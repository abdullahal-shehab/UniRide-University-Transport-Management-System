'use strict';
const router = require('express').Router();
const tracking = require('../services/trackingService');
const { requireAuth, requireRole } = require('../middleware/auth');
const { trackingLimiter } = require('../middleware/rateLimit');
const v = require('../validators/common');
const wrap = require('../utils/wrap');

router.get('/config', requireAuth, (req, res) => res.json(tracking.getClientConfig()));
router.get('/live', requireAuth, wrap(async (req, res) =>
  res.json({ items: await tracking.listLive({ includeInactive: req.query.all === '1' }) })));
router.get('/buses/:busId', requireAuth, wrap(async (req, res) =>
  res.json({ item: await tracking.getBusLocation(req.params.busId) })));

router.post('/update', trackingLimiter, requireAuth, requireRole(...v.STAFF_ROLES), wrap(async (req, res) =>
  res.json({ item: await tracking.updateLocation(req.user, req.body) })));
router.post('/stop', requireAuth, requireRole(...v.STAFF_ROLES), wrap(async (req, res) =>
  res.json({ item: await tracking.stopTracking(req.user, req.body) })));

module.exports = router;
