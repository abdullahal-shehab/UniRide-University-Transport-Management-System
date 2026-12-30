'use strict';
const db = require('./db');
const audit = require('./audit');
const v = require('../validators/common');
const HttpError = require('../utils/HttpError');

const keyOf = (userId, routeId) => `${userId}_${routeId}`;

async function list(user) {
  const [subs, routes, trips] = await Promise.all([
    db.list('subscriptions'),
    db.list('routes'),
    db.list('trips')
  ]);
  const routeMap = new Map(routes.map((r) => [r.id, r]));
  const now = Date.now();
  return subs
    .filter((s) => s.userId === user.id && routeMap.has(s.routeId))
    .map((s) => {
      const route = routeMap.get(s.routeId);
      const upcomingCount = trips.filter((t) =>
        t.routeId === s.routeId &&
        t.status !== 'cancelled' &&
        t.status !== 'completed' &&
        new Date(`${t.date}T${t.time}:00+06:00`).getTime() > now
      ).length;
      return {
        ...s,
        routeName: route.name,
        stops: route.stops || [],
        color: route.color || '#0066d6',
        upcomingCount
      };
    })
    .sort((a, b) => String(a.routeName).localeCompare(String(b.routeName)));
}

async function subscribe(user, body = {}) {
  const routeId = v.required(body.routeId, 'Route');
  const route = await db.get('routes', routeId);
  if (!route) throw new HttpError(404, 'Route not found.');
  const data = {
    userId: user.id,
    routeId,
    preferredStop: v.optionalText(body.preferredStop || '', 80),
    notifyDelay: body.notifyDelay !== false,
    notifyCancel: body.notifyCancel !== false,
    notifyRouteChange: body.notifyRouteChange !== false,
    subscribedAt: new Date().toISOString()
  };
  const id = keyOf(user.id, routeId);
  await db.set('subscriptions', id, data);
  await audit.record(user, 'subscription.save', routeId, route.name);
  return { ...data, id, routeName: route.name, stops: route.stops || [] };
}

async function update(user, routeId, body = {}) {
  const id = keyOf(user.id, String(routeId));
  const existing = await db.get('subscriptions', id);
  if (!existing || existing.userId !== user.id) throw new HttpError(404, 'Subscription not found.');
  const patch = {};
  if (body.preferredStop !== undefined) patch.preferredStop = v.optionalText(body.preferredStop, 80);
  if (body.notifyDelay !== undefined) patch.notifyDelay = body.notifyDelay === true;
  if (body.notifyCancel !== undefined) patch.notifyCancel = body.notifyCancel === true;
  if (body.notifyRouteChange !== undefined) patch.notifyRouteChange = body.notifyRouteChange === true;
  await db.update('subscriptions', id, patch);
  return { ...existing, ...patch, id };
}

async function unsubscribe(user, routeId) {
  const id = keyOf(user.id, String(routeId));
  const existing = await db.get('subscriptions', id);
  if (!existing || existing.userId !== user.id) throw new HttpError(404, 'Subscription not found.');
  await db.remove('subscriptions', id);
  await audit.record(user, 'subscription.remove', routeId);
}

module.exports = { list, subscribe, update, unsubscribe };
