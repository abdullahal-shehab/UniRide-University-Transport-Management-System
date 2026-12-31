'use strict';
const path = require('path');
const express = require('express');
const cors = require('cors');
const config = require('./config');

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: config.frontendUrl }));
app.use('/api/v1/admin/restore', express.json({ limit: '10mb' }));
app.use(express.json({ limit: '100kb' }));

app.get('/api/v1/health', (req, res) =>
  res.json({ app: 'uniride', status: 'ok', database: config.firebase.enabled ? 'firebase' : 'local' }));
app.use('/api/v1/auth', require('./routes/auth'));
app.use('/api/v1/admin', require('./routes/admin'));
app.use('/api/v1', require('./routes/bookings'));
app.use('/api/v1', require('./routes/operations'));
app.use('/api', (req, res) => res.status(404).json({ message: 'Not found.' }));

// Map and chart libraries are served locally
const library = (name) => path.dirname(require.resolve(name));
app.use('/vendor/leaflet', express.static(library('leaflet')));
app.use('/vendor/chart', express.static(library('chart.js')));

// The desktop app loads the web frontend from this same server
app.use(express.static(path.join(__dirname, '..', 'frontend')));

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ message: status === 500 ? 'Something went wrong.' : err.message });
});

module.exports = app;
