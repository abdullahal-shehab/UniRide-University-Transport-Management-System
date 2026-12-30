'use strict';
const router = require('express').Router();
const notifications = require('../services/notificationService');
const { requireAuth, requireRole } = require('../middleware/auth');
const v = require('../validators/common');
const wrap = require('../utils/wrap');

router.get('/', requireAuth, wrap(async (req, res) => res.json(await notifications.listForUser(req.user))));
router.post('/read-all', requireAuth, wrap(async (req, res) => {
  await notifications.markAllRead(req.user);
  res.json({ message: 'All notifications marked as read.' });
}));
router.post('/:id/read', requireAuth, wrap(async (req, res) => {
  await notifications.markRead(req.user, req.params.id);
  res.json({ message: 'Marked as read.' });
}));

// FCM device token registration
router.post('/fcm-token', requireAuth, wrap(async (req, res) =>
  res.status(201).json({ item: await notifications.registerFcmToken(req.user, req.body) })));
router.delete('/fcm-token', requireAuth, wrap(async (req, res) => {
  await notifications.removeFcmToken(req.user, req.body?.token || req.query?.token);
  res.json({ message: 'Token removed.' });
}));

// Announcements
router.get('/announcements', requireAuth, wrap(async (req, res) =>
  res.json({ items: await notifications.listAnnouncements() })));
router.post('/announcements', requireAuth, requireRole(...v.OFFICER_ROLES), wrap(async (req, res) =>
  res.status(201).json({ item: await notifications.createAlert(req.user, { ...req.body, type: 'announcement' }) })));

// Send delay / cancellation / route-change / general alert
router.post('/send', requireAuth, requireRole(...v.STAFF_ROLES), wrap(async (req, res) => {
  const payload = { ...(req.body || {}) };
  // Drivers/helpers/conductors can send delay alerts; officers/admins can send any type
  if (!v.OFFICER_ROLES.includes(req.user.role)) {
    payload.type = 'delay';
    payload.severity = 'warning';
  }
  res.status(201).json({ item: await notifications.createAlert(req.user, payload) });
}));

router.delete('/:id', requireAuth, requireRole(...v.OFFICER_ROLES), wrap(async (req, res) => {
  await notifications.removeAlert(req.user, req.params.id);
  res.json({ message: 'Notification deleted.' });
}));

module.exports = router;
