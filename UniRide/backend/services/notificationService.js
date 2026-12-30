'use strict';
const crypto = require('crypto');
const db = require('./db');
const audit = require('./audit');
const { getMessaging } = require('./firebase');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

const TYPES = ['delay', 'cancellation', 'route_change', 'reschedule', 'announcement', 'general'];
const SEVERITIES = ['info', 'warning', 'critical'];

async function registerFcmToken(user, body = {}) {
  const token = v.required(body.token, 'FCM token', 512);
  const platform = v.optionalText(body.platform || 'web', 20);
  const id = crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
  const record = {
    userId: user.id,
    token,
    platform,
    updatedAt: new Date().toISOString()
  };
  await db.set('fcmTokens', id, record);
  return { id, platform, updatedAt: record.updatedAt };
}

async function removeFcmToken(user, token) {
  const raw = v.text(token);
  if (!raw) return;
  const id = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
  const existing = await db.get('fcmTokens', id);
  if (existing && existing.userId === user.id) await db.remove('fcmTokens', id);
}

async function resolveRecipients({ audience, targetUserId, routeId, tripId, role, type }) {
  const allUsers = (await db.list('users')).filter((u) => u.active !== false);
  const ids = new Set();

  if (targetUserId) {
    ids.add(targetUserId);
    return ids;
  }
  if (audience === 'all' || (!routeId && !tripId && !role && audience !== 'staff')) {
    allUsers.forEach((u) => ids.add(u.id));
    return ids;
  }
  if (audience === 'staff') {
    allUsers.filter((u) => v.STAFF_ROLES.includes(u.role)).forEach((u) => ids.add(u.id));
    return ids;
  }
  if (role) {
    allUsers.filter((u) => u.role === role).forEach((u) => ids.add(u.id));
  }
  if (tripId) {
    const trip = await db.get('trips', tripId);
    if (trip) {
      if (trip.driverId) ids.add(trip.driverId);
      if (trip.conductorId) ids.add(trip.conductorId);
    }
    const bookings = (await db.list('bookings')).filter((b) => b.tripId === tripId && b.status === 'booked');
    bookings.forEach((b) => ids.add(b.userId));
  }
  if (routeId) {
    const subs = (await db.list('subscriptions')).filter((s) => {
      if (s.routeId !== routeId) return false;
      if (type === 'delay' && s.notifyDelay === false) return false;
      if (type === 'cancellation' && s.notifyCancel === false) return false;
      if ((type === 'route_change' || type === 'reschedule') && s.notifyRouteChange === false) return false;
      return true;
    });
    subs.forEach((s) => ids.add(s.userId));
    // Also notify riders booked on scheduled/delayed trips for this route
    const routeTrips = (await db.list('trips'))
      .filter((t) => t.routeId === routeId && t.status !== 'completed' && t.status !== 'cancelled')
      .map((t) => t.id);
    if (routeTrips.length) {
      const tripSet = new Set(routeTrips);
      (await db.list('bookings'))
        .filter((b) => b.status === 'booked' && tripSet.has(b.tripId))
        .forEach((b) => ids.add(b.userId));
    }
  }
  return ids;
}

async function sendFcm(recipientIds, notification) {
  const messaging = getMessaging();
  if (!messaging) return { status: 'skipped_no_firebase', sent: 0, failed: 0 };
  const tokens = (await db.list('fcmTokens'))
    .filter((t) => recipientIds.has(t.userId) && t.token)
    .map((t) => t.token);
  const uniqueTokens = [...new Set(tokens)];
  if (!uniqueTokens.length) return { status: 'skipped_no_tokens', sent: 0, failed: 0 };
  try {
    const response = await messaging.sendEachForMulticast({
      tokens: uniqueTokens,
      notification: { title: notification.title, body: notification.message },
      data: {
        id: notification.id,
        type: notification.type,
        routeId: notification.routeId || '',
        tripId: notification.tripId || '',
        severity: notification.severity
      }
    });
    return {
      status: response.failureCount > 0 ? 'partial' : 'sent',
      sent: response.successCount,
      failed: response.failureCount
    };
  } catch (e) {
    return { status: 'failed', sent: 0, failed: uniqueTokens.length, error: e.message };
  }
}

async function createAlert(actor, payload = {}) {
  const type = v.oneOf(payload.type || 'general', TYPES, 'alert type');
  const severity = v.oneOf(payload.severity || (type === 'cancellation' ? 'critical' : type === 'delay' ? 'warning' : 'info'), SEVERITIES, 'severity');
  const title = v.required(payload.title, 'Alert title', 120);
  const message = v.required(payload.message, 'Alert message', 600);
  const routeId = payload.routeId ? String(payload.routeId) : null;
  const tripId = payload.tripId ? String(payload.tripId) : null;
  const targetUserId = payload.targetUserId ? String(payload.targetUserId) : null;
  const role = payload.role ? v.oneOf(payload.role, v.ROLES, 'role') : null;
  const audience = payload.audience || (targetUserId ? 'user' : tripId ? 'trip' : routeId ? 'route' : role ? 'role' : 'all');

  const recipients = await resolveRecipients({ audience, targetUserId, routeId, tripId, role, type });
  const id = crypto.randomUUID();
  const base = {
    id,
    type,
    severity,
    title,
    message,
    audience,
    routeId,
    tripId,
    targetUserId,
    targetRole: role,
    recipientCount: recipients.size,
    createdBy: actor?.id || 'system',
    createdByName: actor ? `${actor.firstName || ''} ${actor.lastName || ''}`.trim() || actor.studentId : 'UniRide System',
    createdAt: new Date().toISOString()
  };

  const fcm = payload.sendPush === false
    ? { status: 'skipped_disabled', sent: 0, failed: 0 }
    : await sendFcm(recipients, base);

  const record = { ...base, fcm };
  await db.set('notifications', id, record);
  if (actor) {
    await audit.record(actor, 'notification.send', id, `${type} (${audience}) recipients=${recipients.size}`);
  }
  return record;
}

async function listForUser(user) {
  const [all, reads, subs, bookings, trips, routes] = await Promise.all([
    db.list('notifications'),
    db.list('notificationReads'),
    db.list('subscriptions'),
    db.list('bookings'),
    db.list('trips'),
    db.list('routes')
  ]);
  const readSet = new Set(reads.filter((r) => r.userId === user.id).map((r) => r.notificationId));
  const subRoutes = new Set(subs.filter((s) => s.userId === user.id).map((s) => s.routeId));
  const bookedTrips = new Set(bookings.filter((b) => b.userId === user.id && b.status === 'booked').map((b) => b.tripId));
  const routeMap = new Map(routes.map((r) => [r.id, r.name]));
  const tripMap = new Map(trips.map((t) => [t.id, t]));
  const isOfficer = v.OFFICER_ROLES.includes(user.role);

  const matches = (n) => {
    if (isOfficer) return true;
    if (n.audience === 'all') return true;
    if (n.audience === 'staff' && v.STAFF_ROLES.includes(user.role)) return true;
    if (n.targetUserId && n.targetUserId === user.id) return true;
    if (n.targetRole && n.targetRole === user.role) return true;
    if (n.tripId) {
      if (bookedTrips.has(n.tripId)) return true;
      const trip = tripMap.get(n.tripId);
      if (trip && (trip.driverId === user.id || trip.conductorId === user.id)) return true;
    }
    if (n.routeId && subRoutes.has(n.routeId)) return true;
    if (n.routeId) {
      for (const tripId of bookedTrips) {
        if (tripMap.get(tripId)?.routeId === n.routeId) return true;
      }
    }
    return false;
  };

  const items = all
    .filter(matches)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 100)
    .map((n) => ({
      ...n,
      routeName: n.routeId ? routeMap.get(n.routeId) || null : null,
      read: readSet.has(n.id)
    }));

  return { items, unreadCount: items.filter((n) => !n.read).length };
}

async function markRead(user, notificationId) {
  const notif = await db.get('notifications', String(notificationId));
  if (!notif) throw new HttpError(404, 'Notification not found.');
  const id = `${user.id}_${notif.id}`;
  await db.set('notificationReads', id, {
    userId: user.id,
    notificationId: notif.id,
    readAt: new Date().toISOString()
  });
}

async function markAllRead(user) {
  const { items } = await listForUser(user);
  const now = new Date().toISOString();
  for (const n of items) {
    if (!n.read) {
      await db.set('notificationReads', `${user.id}_${n.id}`, {
        userId: user.id,
        notificationId: n.id,
        readAt: now
      });
    }
  }
}

async function listAnnouncements() {
  const [all, routes] = await Promise.all([db.list('notifications'), db.list('routes')]);
  const routeMap = new Map(routes.map((r) => [r.id, r.name]));
  return all
    .filter((n) => n.type === 'announcement')
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 50)
    .map((n) => ({ ...n, routeName: n.routeId ? routeMap.get(n.routeId) || null : null }));
}

async function removeAlert(actor, id) {
  const notif = await db.get('notifications', String(id));
  if (!notif) throw new HttpError(404, 'Notification not found.');
  await db.remove('notifications', notif.id);
  await audit.record(actor, 'notification.delete', notif.id, notif.title);
}

module.exports = {
  TYPES,
  SEVERITIES,
  registerFcmToken,
  removeFcmToken,
  createAlert,
  listForUser,
  markRead,
  markAllRead,
  listAnnouncements,
  removeAlert
};
