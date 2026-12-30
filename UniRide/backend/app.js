'use strict';
const path = require('path');
const express = require('express');
const cors = require('cors');
const config = require('./config');
const security = require('./middleware/security');
const { apiLimiter } = require('./middleware/rateLimit');

const app = express();
app.disable('x-powered-by');
app.use(security);
app.use(cors({ origin: config.frontendUrl }));
app.use('/api/v1/admin/restore', express.json({ limit: '10mb' }));
app.use(express.json({ limit: '250kb' }));

app.get('/api/v1/health', (req, res) =>
  res.json({
    app: 'uniride',
    status: 'ok',
    database: config.firebase.enabled ? 'firebase' : 'local',
    realtimeDb: config.firebase.rtdbEnabled ? 'firebase-rtdb' : 'local',
    messaging: config.firebase.enabled ? 'fcm' : 'in-app'
  }));

app.use('/api/v1', apiLimiter);
app.use('/api/v1/auth', require('./routes/auth'));
app.use('/api/v1/admin', require('./routes/admin'));
app.use('/api/v1/staff', require('./routes/staff'));
app.use('/api/v1/tracking', require('./routes/tracking'));
app.use('/api/v1/routing', require('./routes/routing'));
app.use('/api/v1/notifications', require('./routes/notifications'));
app.use('/api/v1/subscriptions', require('./routes/subscriptions'));
app.use('/api/v1', require('./routes/transport'));
app.use('/api/v1', require('./routes/analytics'));
app.use('/api/v1', require('./routes/bookings'));
app.use('/api', (req, res) => res.status(404).json({ message: 'Not found.' }));

// The desktop app loads the web frontend from this same server
app.use(express.static(path.join(__dirname, '..', 'frontend')));

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ message: status === 500 ? 'Something went wrong.' : err.message });
});

module.exports = app;
