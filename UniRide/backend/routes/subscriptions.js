'use strict';
const router = require('express').Router();
const subscriptions = require('../services/subscriptionService');
const { requireAuth } = require('../middleware/auth');
const wrap = require('../utils/wrap');

router.get('/', requireAuth, wrap(async (req, res) => res.json({ items: await subscriptions.list(req.user) })));
router.post('/', requireAuth, wrap(async (req, res) =>
  res.status(201).json({ item: await subscriptions.subscribe(req.user, req.body) })));
router.patch('/:routeId', requireAuth, wrap(async (req, res) =>
  res.json({ item: await subscriptions.update(req.user, req.params.routeId, req.body) })));
router.delete('/:routeId', requireAuth, wrap(async (req, res) => {
  await subscriptions.unsubscribe(req.user, req.params.routeId);
  res.json({ message: 'Unsubscribed from route.' });
}));

module.exports = router;
