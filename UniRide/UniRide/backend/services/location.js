'use strict';
// Live bus positions: Firebase Realtime Database when configured, otherwise the normal data store
const config = require('../config');
const db = require('./db');

if (config.firebase.enabled && config.firebase.databaseURL) {
  const { getDatabase } = require('firebase-admin/database');
  const ref = (id) => getDatabase().ref(id ? `locations/${id}` : 'locations');
  module.exports = {
    set: (tripId, data) => ref(tripId).set(data),
    remove: (tripId) => ref(tripId).remove(),
    list: async () => Object.entries((await ref().get()).val() || {}).map(([id, data]) => ({ ...data, id }))
  };
} else {
  module.exports = {
    set: (tripId, data) => db.set('locations', tripId, data),
    remove: (tripId) => db.remove('locations', tripId),
    list: () => db.list('locations')
  };
}
