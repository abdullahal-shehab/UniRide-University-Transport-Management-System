'use strict';
// Backend OSRM proxy with TTL caching and Haversine/straight-line fallback.
// Keeps the public OSRM demo server protected from excessive direct client calls.
const crypto = require('crypto');
const config = require('../config');
const v = require('../validators/common');

const EARTH_RADIUS_KM = 6371;
const toRad = (deg) => (deg * Math.PI) / 180;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map(); // key -> { value, expiresAt }
const stats = { hits: 0, misses: 0, osrmCalls: 0, fallbacks: 0 };

function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function roundCoord(n, decimals = 4) {
  const factor = 10 ** decimals;
  return Math.round(Number(n) * factor) / factor;
}

function cacheKey(prefix, points, decimals = 4) {
  const sig = points.map((p) => `${roundCoord(p.lat, decimals)},${roundCoord(p.lng, decimals)}`).join(';');
  return `${prefix}:${crypto.createHash('sha1').update(sig).digest('hex')}`;
}

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  stats.hits += 1;
  return entry.value;
}

function setCached(key, value, ttlMs) {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function validatePoints(rawPoints) {
  if (!Array.isArray(rawPoints) || rawPoints.length < 2) {
    v.fail('At least two coordinate points are required.');
  }
  if (rawPoints.length > 25) {
    v.fail('A maximum of 25 waypoints is supported per routing request.');
  }
  return rawPoints.map((p, i) => ({
    lat: v.num(p?.lat, `Point ${i + 1} latitude`, -90, 90),
    lng: v.num(p?.lng, `Point ${i + 1} longitude`, -180, 180)
  }));
}

function buildFallback(points, speedKmh = 25) {
  const effectiveSpeed = Math.max(Number(speedKmh) || 25, 12);
  const legs = [];
  let totalKm = 0;
  let totalMin = 0;
  for (let i = 1; i < points.length; i++) {
    const dist = haversineKm(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
    const dur = Math.max(1, Math.round((dist / effectiveSpeed) * 60));
    totalKm += dist;
    totalMin += dur;
    legs.push({ distanceKm: Number(dist.toFixed(2)), durationMin: dur });
  }
  return {
    coordinates: points.map((p) => [p.lat, p.lng]),
    distanceKm: Number(totalKm.toFixed(2)),
    durationMin: Math.max(1, Math.round(totalMin)),
    legs,
    source: 'fallback',
    fetchedAt: new Date().toISOString()
  };
}

async function fetchFromOsrm(points) {
  const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
  const url = `${config.osrmBaseUrl.replace(/\/$/, '')}/route/v1/driving/${coords}?overview=full&geometries=geojson`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.osrmTimeoutMs);
  stats.osrmCalls += 1;
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'UniRide-University-Transport/1.0' }
    });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const data = await res.json();
    const route = data && data.routes && data.routes[0];
    if (!route || !route.geometry || !Array.isArray(route.geometry.coordinates)) {
      throw new Error('OSRM returned no route geometry');
    }
    const legs = (route.legs || []).map((leg) => ({
      distanceKm: Number(((leg.distance || 0) / 1000).toFixed(2)),
      durationMin: Math.max(1, Math.round((leg.duration || 0) / 60))
    }));
    return {
      // GeoJSON is [lng, lat]; Leaflet expects [lat, lng]
      coordinates: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
      distanceKm: Number(((route.distance || 0) / 1000).toFixed(2)),
      durationMin: Math.max(1, Math.round((route.duration || 0) / 60)),
      legs,
      source: 'osrm',
      fetchedAt: new Date().toISOString()
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getRouteGeometry(rawPoints, { ttlMs = config.osrmCacheTtlMs, prefix = 'route', speedKmh = 25, skipRemote = false } = {}) {
  const points = validatePoints(rawPoints);
  const key = cacheKey(prefix, points, prefix === 'eta' ? 4 : 5);
  const hit = getCached(key);
  if (hit) return { ...hit, cached: true };

  stats.misses += 1;
  let result;
  if (!config.osrmEnabled || skipRemote) {
    stats.fallbacks += 1;
    result = buildFallback(points, speedKmh);
  } else {
    try {
      result = await fetchFromOsrm(points);
    } catch (err) {
      stats.fallbacks += 1;
      result = { ...buildFallback(points, speedKmh), fallbackReason: err.name === 'AbortError' ? 'timeout' : err.message };
    }
  }
  // Cache OSRM results for full TTL; cache fallbacks briefly (60s) so recovery is quick
  const storeTtl = result.source === 'osrm' ? ttlMs : Math.min(ttlMs, 60 * 1000);
  setCached(key, result, storeTtl);
  return { ...result, cached: false };
}

async function getEta(lat, lng, destLat, destLng, { speedKmh = 25, skipRemote = false } = {}) {
  return getRouteGeometry(
    [{ lat, lng }, { lat: destLat, lng: destLng }],
    { prefix: 'eta', ttlMs: config.osrmEtaCacheTtlMs, speedKmh, skipRemote }
  );
}

function getCacheStats() {
  return {
    entries: cache.size,
    maxEntries: MAX_CACHE_ENTRIES,
    osrmBaseUrl: config.osrmBaseUrl,
    osrmEnabled: config.osrmEnabled,
    routeTtlMs: config.osrmCacheTtlMs,
    etaTtlMs: config.osrmEtaCacheTtlMs,
    ...stats
  };
}

function clearCache() {
  const cleared = cache.size;
  cache.clear();
  return { cleared };
}

module.exports = { haversineKm, getRouteGeometry, getEta, getCacheStats, clearCache };
