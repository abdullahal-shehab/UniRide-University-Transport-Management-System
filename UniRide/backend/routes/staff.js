'use strict';
const router = require('express').Router();
const staff = require('../services/staffService');
const { requireAuth, requireRole } = require('../middleware/auth');
const v = require('../validators/common');
const wrap = require('../utils/wrap');

const officerOnly = [requireAuth, requireRole(...v.OFFICER_ROLES)];
const staffOnly = [requireAuth, requireRole(...v.STAFF_ROLES)];

// Officer/Admin management of driver & helper profiles & licenses
router.get('/profiles', officerOnly, wrap(async (req, res) => res.json({ items: await staff.listStaffProfiles() })));
router.put('/profiles/:userId', officerOnly, wrap(async (req, res) =>
  res.json({ item: await staff.upsertStaffProfile(req.user, req.params.userId, req.body) })));

// Duty rosters
router.get('/rosters', officerOnly, wrap(async (req, res) => res.json({ items: await staff.listRosters(req.query) })));
router.post('/rosters', officerOnly, wrap(async (req, res) =>
  res.status(201).json({ item: await staff.saveRoster(req.user, null, req.body) })));
router.put('/rosters/:id', officerOnly, wrap(async (req, res) =>
  res.json({ item: await staff.saveRoster(req.user, req.params.id, req.body) })));
router.delete('/rosters/:id', officerOnly, wrap(async (req, res) => {
  await staff.deleteRoster(req.user, req.params.id);
  res.json({ message: 'Roster deleted.' });
}));

// Driver / Helper / Conductor self-service endpoints
router.get('/my-trips', staffOnly, wrap(async (req, res) => res.json({ items: await staff.myTrips(req.user) })));
router.get('/my-roster', staffOnly, wrap(async (req, res) =>
  res.json({ items: await staff.listRosters({ staffId: req.user.id }) })));

// Boarding manifest & attendance check-in
router.get('/trips/:id/manifest', staffOnly, wrap(async (req, res) =>
  res.json(await staff.tripManifest(req.user, req.params.id))));
router.post('/trips/:id/attendance', staffOnly, wrap(async (req, res) =>
  res.json({ item: await staff.markAttendance(req.user, req.params.id, req.body) })));

module.exports = router;
