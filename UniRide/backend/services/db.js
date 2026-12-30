'use strict';
// One small data layer: Firestore when Firebase is set up, JSON files until then.
const fs = require('fs');
const path = require('path');
const config = require('../config');

const COLLECTIONS = [
  'users',
  'userIds',
  'cards',
  'buses',
  'routes',
  'trips',
  'bookings',
  'seatLocks',
  'tripRiders',
  'staffProfiles',
  'rosters',
  'subscriptions',
  'notifications',
  'notificationReads',
  'fcmTokens',
  'liveLocations',
  'auditLogs'
];

function firestore() {
  const { getFirestore } = require('firebase-admin/firestore');
  const { getFirebaseApp } = require('./firebase');
  getFirebaseApp();
  const store = getFirestore();
  const col = (name) => store.collection(name);
  const row = (snap) => ({ ...snap.data(), id: snap.id });
  return {
    COLLECTIONS,
    async get(name, id) {
      const snap = await col(name).doc(id).get();
      return snap.exists ? row(snap) : null;
    },
    async list(name) {
      return (await col(name).get()).docs.map(row);
    },
    // Returns false if the id is already taken
    async create(name, id, data) {
      try {
        await col(name).doc(id).create(data);
        return true;
      } catch (e) {
        if (e.code === 6) return false;
        throw e;
      }
    },
    async set(name, id, data) { await col(name).doc(id).set(data); },
    async update(name, id, patch) { await col(name).doc(id).update(patch); },
    async remove(name, id) { await col(name).doc(id).delete(); },
    async replaceCollection(name, rows) {
      const existing = await col(name).get();
      const batchSize = 400;
      for (let i = 0; i < existing.docs.length; i += batchSize) {
        const batch = store.batch();
        existing.docs.slice(i, i + batchSize).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      for (let i = 0; i < rows.length; i += batchSize) {
        const batch = store.batch();
        rows.slice(i, i + batchSize).forEach(({ id, ...data }) => {
          if (id) batch.set(col(name).doc(String(id)), data);
        });
        await batch.commit();
      }
    }
  };
}

function local() {
  const file = (name) => path.join(config.dataDir, `${name}.json`);
  const read = (name) => {
    try {
      return JSON.parse(fs.readFileSync(file(name), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  };
  const write = (name, rows) => {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(file(name), JSON.stringify(rows, null, 2));
  };
  const put = (name, id, data) => write(name, [...read(name).filter((r) => r.id !== id), { ...data, id }]);
  return {
    COLLECTIONS,
    async get(name, id) { return read(name).find((r) => r.id === id) || null; },
    async list(name) { return read(name); },
    async create(name, id, data) {
      if (read(name).some((r) => r.id === id)) return false;
      put(name, id, data);
      return true;
    },
    async set(name, id, data) { put(name, id, data); },
    async update(name, id, patch) {
      const current = read(name).find((r) => r.id === id);
      if (!current) throw new Error(`${name}/${id} does not exist`);
      put(name, id, { ...current, ...patch });
    },
    async remove(name, id) { write(name, read(name).filter((r) => r.id !== id)); },
    async replaceCollection(name, rows) {
      write(name, rows.filter((r) => r && r.id));
    }
  };
}

const instance = config.firebase.enabled ? firestore() : local();
instance.COLLECTIONS = COLLECTIONS;
module.exports = instance;
