'use strict';
const router = require('express').Router();
const bookings = require('../services/bookingService');
const { requireAuth, requireRole } = require('../middleware/auth');
const wrap = require('../utils/wrap');

const rider = [requireAuth, requireRole('student', 'faculty')];

router.get('/trips', rider, wrap(async (req, res) => res.json({ items: await bookings.upcoming(req.user) })));
router.get('/trips/:id/seats', rider, wrap(async (req, res) => res.json(await bookings.seatMap(req.user, req.params.id))));
router.post('/trips/:id/bookings', rider, wrap(async (req, res) =>
  res.status(201).json({ item: await bookings.book(req.user, req.params.id, req.body) })));
router.get('/bookings', rider, wrap(async (req, res) => res.json({ items: await bookings.mine(req.user) })));
router.post('/bookings/:id/cancel', rider, wrap(async (req, res) => {
  await bookings.cancel(req.user, req.params.id);
  res.json({ message: 'Booking cancelled.' });
}));

module.exports = router;
