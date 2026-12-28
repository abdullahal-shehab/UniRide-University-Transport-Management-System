'use strict';
// One small data layer: Firestore when Firebase is set up, JSON files until then.
const fs = require('fs');
const path = require('path');
const config = require('../config');

function firestore() {
  const { initializeApp, cert, getApps } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  if (!getApps().length) {
    initializeApp({
      credential: cert(require(config.firebase.serviceAccountPath)),
      databaseURL: config.firebase.databaseURL || undefined
    });
  }
  const store = getFirestore();
  const col = (name) => store.collection(name);
  const row = (snap) => ({ ...snap.data(), id: snap.id });
  return {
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
    async remove(name, id) { await col(name).doc(id).delete(); }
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
    async remove(name, id) { write(name, read(name).filter((r) => r.id !== id)); }
  };
}

module.exports = config.firebase.enabled ? firestore() : local();
