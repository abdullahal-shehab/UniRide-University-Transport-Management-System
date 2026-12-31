'use strict';
const router = require('express').Router();
const ops = require('../services/operations');
const reports = require('../services/reports');
const { requireAuth, requireRole } = require('../middleware/auth');
const wrap = require('../utils/wrap');

const staff = requireRole('admin', 'transport_officer');
const driver = requireRole('driver', 'admin', 'transport_officer');
const conductor = requireRole('conductor', 'admin', 'transport_officer');
const ok = (res, message) => res.json({ message });

// requireAuth is set on each route so unknown addresses still return 404
const get = (url, ...fns) => router.get(url, requireAuth, ...fns);
const post = (url, ...fns) => router.post(url, requireAuth, ...fns);

get('/duty', requireRole('driver', 'conductor'), wrap(async (req, res) => res.json({ items: await ops.duty(req.user) })));
get('/trips/:id/manifest', conductor, wrap(async (req, res) => res.json({ items: await ops.manifest(req.user, req.params.id) })));
post('/trips/:id/board', conductor, wrap(async (req, res) => {
  const rider = await ops.board(req.user, req.params.id, req.body);
  ok(res, `${rider.name} boarded, seat ${rider.seat}.`);
}));
post('/trips/:id/location', driver, wrap(async (req, res) => { await ops.share(req.user, req.params.id, req.body); ok(res, 'Position shared.'); }));
router.delete('/trips/:id/location', requireAuth, driver, wrap(async (req, res) => { await ops.stopSharing(req.user, req.params.id); ok(res, 'Sharing stopped.'); }));
post('/trips/:id/delay', driver, wrap(async (req, res) => { await ops.reportDelay(req.user, req.params.id, req.body); ok(res, 'Delay reported.'); }));
get('/tracking', wrap(async (req, res) => res.json({ items: await ops.tracking() })));
get('/notifications', wrap(async (req, res) => res.json({ items: await ops.notifications(req.user) })));
post('/announcements', staff, wrap(async (req, res) => { await ops.announce(req.user, req.body); ok(res, 'Announcement sent.'); }));
get('/routes', wrap(async (req, res) => res.json({ items: await ops.routes(req.user) })));
get('/routes/:id/path', wrap(async (req, res) => res.json(await ops.path(req.params.id))));
router.put('/subscriptions/:id', requireAuth, wrap(async (req, res) => { await ops.subscribe(req.user, req.params.id, req.body); ok(res, 'Saved.'); }));
get('/analytics', staff, wrap(async (req, res) => res.json(await ops.analytics())));
get('/reports/:type.:format', staff, wrap(async (req, res) => reports.report(res, req.params.type, req.params.format)));
get('/bookings/:id/ticket', requireRole('student', 'faculty'), wrap(async (req, res) => reports.ticket(res, req.user, req.params.id)));

module.exports = router;
