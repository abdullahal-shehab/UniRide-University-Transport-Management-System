'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });

const env = process.env;
// Values copied unchanged from .env.example count as "not set"
const real = (v) => (v && !/^your[-_]/i.test(v) && !/your-project/i.test(v) ? v : '');

const serviceAccountPath = path.resolve(
  __dirname, '..', env.FIREBASE_SERVICE_ACCOUNT_PATH || './config/firebase-service-account.json'
);
const apiKey = real(env.FIREBASE_API_KEY);
const databaseURL = real(env.FIREBASE_DATABASE_URL);

module.exports = {
  port: Number(env.PORT) || 3001,
  // Without a secret, a random one is used and sessions end when the app restarts
  jwtSecret: real(env.JWT_SECRET) || crypto.randomBytes(48).toString('hex'),
  frontendUrl: env.FRONTEND_URL || 'http://localhost:3000',
  dataDir: env.UNIRIDE_DATA_DIR || path.join(__dirname, '..', 'data'),
  osrmBaseUrl: env.OSRM_BASE_URL || 'https://router.project-osrm.org',
  osrmEnabled: env.OSRM_ENABLED !== 'false',
  osrmTimeoutMs: Number(env.OSRM_TIMEOUT_MS) || 3500,
  osrmCacheTtlMs: Number(env.OSRM_CACHE_TTL_MS) || 24 * 60 * 60 * 1000, // 24h for route lines
  osrmEtaCacheTtlMs: Number(env.OSRM_ETA_CACHE_TTL_MS) || 60 * 1000,    // 60s for live ETAs
  tileUrl: env.OPENSTREETMAP_TILE_URL || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  rateLimit: {
    windowMs: Number(env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
    max: Number(env.RATE_LIMIT_MAX_REQUESTS) || 300,
    authMax: Number(env.AUTH_RATE_LIMIT_MAX) || 100,
    trackingMax: Number(env.TRACKING_RATE_LIMIT_MAX) || 600,
    exportMax: Number(env.EXPORT_RATE_LIMIT_MAX) || 60
  },
  firebase: {
    apiKey,
    serviceAccountPath,
    databaseURL,
    projectId: real(env.FIREBASE_PROJECT_ID),
    authDomain: real(env.FIREBASE_AUTH_DOMAIN),
    messagingSenderId: real(env.FIREBASE_MESSAGING_SENDER_ID),
    appId: real(env.FIREBASE_APP_ID),
    enabled: Boolean(apiKey) && fs.existsSync(serviceAccountPath),
    rtdbEnabled: Boolean(apiKey) && Boolean(databaseURL) && fs.existsSync(serviceAccountPath)
  }
};
