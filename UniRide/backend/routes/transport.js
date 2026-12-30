'use strict';
const router = require('express').Router();
const admin = require('../services/adminService');
const db = require('../services/db');
const store = require('../services/userStore');
const analytics = require('../services/analyticsService');
const { requireAuth, requireRole } = require('../middleware/auth');
const v = require('../validators/common');
const wrap = require('../utils/wrap');
const HttpError = require('../utils/HttpError');

const officerOnly = [requireAuth, requireRole(...v.OFFICER_ROLES)];

// Authenticated users can view routes & stops (needed for maps & route subscriptions)
router.get('/routes', requireAuth, wrap(async (req, res) => res.json({ items: await db.list('routes') })));
router.get('/routes/:id', requireAuth, wrap(async (req, res) => {
  const route = await db.get('routes', String(req.params.id));
  if (!route) throw new HttpError(404, 'Route not found.');
  res.json({ item: route });
}));

// Officer dashboard summary
router.get('/officer/dashboard', officerOnly, wrap(async (req, res) => res.json(await analytics.officerDashboard())));

// Crew lookup for scheduling dropdowns
router.get('/transport/crew', officerOnly, wrap(async (req, res) => {
  const users = await store.list();
  res.json({
    items: users.filter((u) => ['driver', 'conductor', 'helper'].includes(u.role) && u.active !== false)
  });
}));

// Transport resources (buses, routes, trips) managed by transport officers & admins
for (const name of admin.resources) {
  router.get(`/transport/${name}`, officerOnly, wrap(async (req, res) => res.json({ items: await db.list(name) })));
  router.post(`/transport/${name}`, officerOnly, wrap(async (req, res) =>
    res.status(201).json({ item: await admin.save(req.user, name, null, req.body) })));
  router.put(`/transport/${name}/:id`, officerOnly, wrap(async (req, res) =>
    res.json({ item: await admin.save(req.user, name, req.params.id, req.body) })));
  router.delete(`/transport/${name}/:id`, officerOnly, wrap(async (req, res) => {
    await admin.remove(req.user, name, req.params.id);
    res.json({ message: 'Deleted.' });
  }));
}

// Conflict detection preview before saving/rescheduling
router.post('/transport/trips/check-conflict', officerOnly, wrap(async (req, res) => {
  const { excludeTripId, date, time, busId, driverId, conductorId, durationMinutes } = req.body || {};
  const validDate = v.date(date, 'date');
  const validTime = v.time(time, 'time');
  const conflict = await admin.detectConflict(
    { date: validDate, time: validTime, busId, driverId, conductorId, durationMinutes: Number(durationMinutes) || 60 },
    excludeTripId || null
  );
  res.json({ conflict: Boolean(conflict), details: conflict });
}));

router.post('/transport/trips/:id/reschedule', officerOnly, wrap(async (req, res) =>
  res.json({ item: await admin.rescheduleTrip(req.user, req.params.id, req.body) })));

// Drivers/helpers/officers can update status (e.g. start trip, report delay, complete)
router.post('/transport/trips/:id/status', requireAuth, requireRole(...v.STAFF_ROLES), wrap(async (req, res) =>
  res.json({ item: await admin.updateTripStatus(req.user, req.params.id, req.body) })));

module.exports = router;
