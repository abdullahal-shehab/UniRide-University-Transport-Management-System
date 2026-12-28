'use strict';
const router = require('express').Router();
const admin = require('../services/adminService');
const store = require('../services/userStore');
const db = require('../services/db');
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
  const items = (await db.list('auditLogs')).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
  res.json({ items });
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
