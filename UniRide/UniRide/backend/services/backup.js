'use strict';
const db = require('./db');
const audit = require('./audit');
const v = require('../validators/common');

// Audit logs are exported but never overwritten. Firebase passwords stay in Firebase Auth.
const TABLES = ['users', 'userIds', 'cards', 'buses', 'routes', 'trips', 'bookings', 'seatLocks', 'tripRiders', 'notifications'];

async function create(actor) {
  const data = {};
  for (const name of [...TABLES, 'auditLogs']) data[name] = await db.list(name);
  await audit.record(actor, 'backup.create', 'all');
  return { app: 'uniride', createdAt: new Date().toISOString(), data };
}

async function restore(actor, body = {}) {
  const data = body.data;
  const valid = body.app === 'uniride' && data && TABLES.every((n) => Array.isArray(data[n]) &&
    data[n].every((r) => r && typeof r.id === 'string' && r.id && !r.id.includes('/')));
  if (!valid) v.fail('This is not a UniRide backup file.');
  if (!data.users.some((u) => u.id === actor.id && u.role === 'admin' && u.active !== false)) {
    v.fail('This backup does not contain your admin account, so restoring it would lock you out.');
  }
  for (const name of TABLES) {
    const keep = new Set(data[name].map((r) => r.id));
    for (const old of await db.list(name)) if (!keep.has(old.id)) await db.remove(name, old.id);
    for (const { id, ...row } of data[name]) await db.set(name, id, row);
  }
  await audit.record(actor, 'backup.restore', 'all', String(body.createdAt || ''));
}

module.exports = { create, restore };
