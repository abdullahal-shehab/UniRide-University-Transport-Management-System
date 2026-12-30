'use strict';
const crypto = require('crypto');
const db = require('./db');

exports.record = (actor, action, target, details = '', meta = {}) =>
  db.set('auditLogs', crypto.randomUUID(), {
    at: new Date().toISOString(),
    actor: actor?.studentId || actor?.email || 'system',
    actorRole: actor?.role || 'system',
    action,
    category: String(action || 'general').split('.')[0],
    target: String(target ?? ''),
    details: typeof details === 'string' ? details : JSON.stringify(details),
    ...(meta.ip ? { ip: String(meta.ip).slice(0, 64) } : {})
  });

exports.query = async ({ action, actor, category, q, from, to, limit = 200 } = {}) => {
  let rows = await db.list('auditLogs');
  if (action) {
    const needle = String(action).toLowerCase();
    rows = rows.filter((r) => (r.action || '').toLowerCase().includes(needle));
  }
  if (category) {
    const cat = String(category).toLowerCase();
    rows = rows.filter((r) => (r.category || (r.action || '').split('.')[0]).toLowerCase() === cat);
  }
  if (actor) {
    const needle = String(actor).toLowerCase();
    rows = rows.filter((r) => (r.actor || '').toLowerCase().includes(needle));
  }
  if (from) rows = rows.filter((r) => (r.at || '') >= `${from}T00:00:00`);
  if (to) rows = rows.filter((r) => (r.at || '') <= `${to}T23:59:59.999Z`);
  if (q) {
    const needle = String(q).toLowerCase();
    rows = rows.filter((r) =>
      [r.actor, r.action, r.target, r.details, r.actorRole].some((f) => String(f || '').toLowerCase().includes(needle))
    );
  }
  rows.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  const max = Math.min(Math.max(Number(limit) || 100, 1), 1000);
  return { total: rows.length, items: rows.slice(0, max) };
};
