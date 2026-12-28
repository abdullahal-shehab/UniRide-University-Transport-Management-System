'use strict';
const crypto = require('crypto');
const db = require('./db');

exports.record = (actor, action, target, details = '') =>
  db.set('auditLogs', crypto.randomUUID(), {
    at: new Date().toISOString(),
    actor: actor.studentId,
    action,
    target,
    details
  });
