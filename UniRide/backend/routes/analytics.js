'use strict';
const router = require('express').Router();
const analytics = require('../services/analyticsService');
const reports = require('../services/reportService');
const { requireAuth, requireRole } = require('../middleware/auth');
const { exportLimiter } = require('../middleware/rateLimit');
const v = require('../validators/common');
const wrap = require('../utils/wrap');

const officerOnly = [requireAuth, requireRole(...v.OFFICER_ROLES)];

router.get('/analytics/overview', officerOnly, wrap(async (req, res) =>
  res.json(await analytics.analyticsOverview(req.query))));

router.get('/reports/preview', officerOnly, wrap(async (req, res) =>
  res.json(await reports.buildDataset(req.query.type, req.query))));

router.get('/reports/export', exportLimiter, officerOnly, wrap(async (req, res) => {
  const { filename, contentType, buffer } = await reports.exportReport(req.user, req.query);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buffer);
}));

module.exports = router;
