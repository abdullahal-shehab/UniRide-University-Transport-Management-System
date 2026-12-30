'use strict';
const express = require('express');
const router = express.Router();
const admin = require('../services/adminService');
const store = require('../services/userStore');
const db = require('../services/db');
const audit = require('../services/audit');
const backup = require('../services/backupService');
const { requireAuth, requireRole } = require('../middleware/auth');
const wrap = require('../utils/wrap');

router.use(requireAuth, requireRole('admin'));

router.get('/users', wrap(async (req, res) => res.json({ items: await store.list() })));
router.post('/users', wrap(async (req, res) => res.status(201).json({ item: await admin.createUser(req.user, req.body) })));
router.patch('/users/:id', wrap(async (req, res) => res.json({ item: await admin.updateUser(req.user, req.params.id, req.body) })));

router.get('/cards', wrap(async (req, res) => res.json({ items: await db.list('cards') })));
router.post('/cards', wrap(async (req, res) => res.status(201).json({ item: await admin.linkCard(req.user, req.body) })));
router.post('/cards/:id/revoke', wrap(async (req, res) => {
  await admin.revokeCard(req.user, req.params.id);
  res.json({ message: 'Card revoked.' });
}));

router.get('/audit', wrap(async (req, res) => {
  const result = await audit.query(req.query);
  res.json(result);
}));

// Backup & Restore
router.get('/backup/stats', wrap(async (req, res) => res.json(await backup.stats())));
router.get('/backup', wrap(async (req, res) => {
  const snapshot = await backup.exportBackup(req.user);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  if (req.query.download === '1' || req.query.download === 'true') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="uniride-backup-${stamp}.json"`);
    return res.send(JSON.stringify(snapshot, null, 2));
  }
  res.json(snapshot);
}));
router.post('/restore', wrap(async (req, res) => {
  const result = await backup.restoreBackup(req.user, req.body);
  res.json({ message: 'Backup restored successfully.', ...result });
}));

for (const name of admin.resources) {
  router.get(`/${name}`, wrap(async (req, res) => res.json({ items: await db.list(name) })));
  router.post(`/${name}`, wrap(async (req, res) => res.status(201).json({ item: await admin.save(req.user, name, null, req.body) })));
  router.put(`/${name}/:id`, wrap(async (req, res) => res.json({ item: await admin.save(req.user, name, req.params.id, req.body) })));
  router.delete(`/${name}/:id`, wrap(async (req, res) => {
    await admin.remove(req.user, name, req.params.id);
    res.json({ message: 'Deleted.' });
  }));
}

// Trip reschedule & status actions under /admin too
router.post('/trips/:id/reschedule', wrap(async (req, res) =>
  res.json({ item: await admin.rescheduleTrip(req.user, req.params.id, req.body) })));
router.post('/trips/:id/status', wrap(async (req, res) =>
  res.json({ item: await admin.updateTripStatus(req.user, req.params.id, req.body) })));

module.exports = router;
