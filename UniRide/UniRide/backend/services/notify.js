'use strict';
const crypto = require('crypto');
const db = require('./db');

// No routeId and no tripId means everyone sees it
exports.send = (title, body, { routeId = null, tripId = null } = {}) =>
  db.set('notifications', crypto.randomUUID(), { at: new Date().toISOString(), title, body, routeId, tripId });
