'use strict';
const router = require('express').Router();
const admin = require('../services/adminService');
const store = require('../services/userStore');
const db = require('../services/db');
const backup = require('../services/backup');
const { requireAuth, requireRole } = require('../middleware/auth');
const wrap = require('../utils/wrap');

router.use(requireAuth, requireRole('admin', 'transport_officer'));
const adminOnly = requireRole('admin');

router.get('/users', wrap(async (req, res) => res.json({ items: await store.list() })));
router.post('/users', adminOnly, wrap(async (req, res) => res.status(201).json({ item: await admin.createUser(req.user, req.body) })));
router.patch('/users/:id', wrap(async (req, res) => res.json({ item: await admin.updateUser(req.user, req.params.id, req.body) })));

router.get('/cards', adminOnly, wrap(async (req, res) => res.json({ items: await db.list('cards') })));
router.post('/cards', adminOnly, wrap(async (req, res) => res.status(201).json({ item: await admin.linkCard(req.user, req.body) })));
router.post('/cards/:id/revoke', adminOnly, wrap(async (req, res) => {
  await admin.revokeCard(req.user, req.params.id);
  res.json({ message: 'Card revoked.' });
}));

router.get('/audit', adminOnly, wrap(async (req, res) => {
  const items = (await db.list('auditLogs')).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
  res.json({ items });
}));

router.get('/backup', adminOnly, wrap(async (req, res) => res.json(await backup.create(req.user))));
router.post('/restore', adminOnly, wrap(async (req, res) => {
  await backup.restore(req.user, req.body);
  res.json({ message: 'Backup restored.' });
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

module.exports = router;
