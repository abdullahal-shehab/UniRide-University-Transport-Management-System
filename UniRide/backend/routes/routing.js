'use strict';
const router = require('express').Router();
const db = require('../services/db');
const routing = require('../services/routingService');
const { requireAuth, requireRole } = require('../middleware/auth');
const v = require('../validators/common');
const wrap = require('../utils/wrap');
const HttpError = require('../utils/HttpError');

// Cached OSRM polyline & durations for a saved route
router.get('/route/:routeId', requireAuth, wrap(async (req, res) => {
  const route = await db.get('routes', String(req.params.routeId));
  if (!route) throw new HttpError(404, 'Route not found.');
  if (!Array.isArray(route.stops) || route.stops.length < 2) {
    throw new HttpError(400, 'Route needs at least two stops to compute geometry.');
  }
  const result = await routing.getRouteGeometry(route.stops);
  res.json({ routeId: route.id, name: route.name, color: route.color || '#0066d6', ...result });
}));

// Preview route geometry for unsaved waypoints (officers/admins)
router.post('/preview', requireAuth, requireRole(...v.OFFICER_ROLES), wrap(async (req, res) => {
  const result = await routing.getRouteGeometry(req.body?.stops || req.body?.points, { prefix: 'preview' });
  res.json(result);
}));

// Cached OSRM ETA between two coordinates
router.get('/eta', requireAuth, wrap(async (req, res) => {
  const lat = v.num(req.query.lat, 'Latitude', -90, 90);
  const lng = v.num(req.query.lng, 'Longitude', -180, 180);
  const destLat = v.num(req.query.destLat, 'Destination latitude', -90, 90);
  const destLng = v.num(req.query.destLng, 'Destination longitude', -180, 180);
  const speedKmh = req.query.speedKmh !== undefined ? v.num(req.query.speedKmh, 'Speed (km/h)', 1, 160) : 25;
  const result = await routing.getEta(lat, lng, destLat, destLng, { speedKmh });
  res.json(result);
}));

// Cache inspection & management
router.get('/cache-stats', requireAuth, requireRole(...v.OFFICER_ROLES), (req, res) => {
  res.json(routing.getCacheStats());
});

router.delete('/cache', requireAuth, requireRole('admin'), (req, res) => {
  res.json(routing.clearCache());
});

module.exports = router;
