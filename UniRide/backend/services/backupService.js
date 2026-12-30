'use strict';
const crypto = require('crypto');
const db = require('./db');
const audit = require('./audit');
const HttpError = require('../utils/HttpError');

const BACKUP_VERSION = 1;

function computeChecksum(data) {
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

async function stats() {
  const counts = {};
  let totalRecords = 0;
  for (const name of db.COLLECTIONS) {
    const rows = await db.list(name);
    counts[name] = rows.length;
    totalRecords += rows.length;
  }
  return { version: BACKUP_VERSION, totalRecords, collections: counts, checkedAt: new Date().toISOString() };
}

async function exportBackup(actor) {
  const data = {};
  const counts = {};
  for (const name of db.COLLECTIONS) {
    const rows = await db.list(name);
    data[name] = rows;
    counts[name] = rows.length;
  }
  const snapshot = {
    app: 'uniride',
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    createdBy: actor?.studentId || 'system',
    counts,
    checksum: computeChecksum(data),
    data
  };
  await audit.record(actor, 'system.backup', 'full-snapshot', `collections=${Object.keys(data).length}`);
  return snapshot;
}

async function restoreBackup(actor, payload = {}) {
  const mode = payload.mode === 'merge' ? 'merge' : 'replace';
  const snapshot = payload.backup || payload;
  if (!snapshot || typeof snapshot !== 'object' || !snapshot.data || typeof snapshot.data !== 'object') {
    throw new HttpError(400, 'Invalid backup file format. Missing data object.');
  }
  if (snapshot.app && snapshot.app !== 'uniride') {
    throw new HttpError(400, 'This backup file does not belong to UniRide.');
  }
  if (snapshot.checksum && computeChecksum(snapshot.data) !== snapshot.checksum) {
    throw new HttpError(400, 'Backup checksum verification failed. The file may be corrupted or modified.');
  }

  // Prevent an admin from accidentally locking themselves out during a replace restore
  const incomingUsers = Array.isArray(snapshot.data.users) ? snapshot.data.users : null;
  if (mode === 'replace' && incomingUsers && !incomingUsers.some((u) => u.id === actor.id && u.role === 'admin' && u.active !== false)) {
    throw new HttpError(400, 'Replace restore must include your active admin account. Use merge mode instead or export a current backup first.');
  }

  const restored = {};
  for (const name of db.COLLECTIONS) {
    if (!Array.isArray(snapshot.data[name])) continue;
    const rows = snapshot.data[name].filter((r) => r && typeof r === 'object' && r.id);
    if (mode === 'replace') {
      await db.replaceCollection(name, rows);
    } else {
      for (const row of rows) {
        const { id, ...rest } = row;
        await db.set(name, String(id), rest);
      }
    }
    restored[name] = rows.length;
  }

  await audit.record(actor, 'system.restore', mode, JSON.stringify(restored));
  return { mode, restoredAt: new Date().toISOString(), restored };
}

module.exports = { stats, exportBackup, restoreBackup };
