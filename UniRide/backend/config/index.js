'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env'), quiet: true });

const env = process.env;
// Values copied unchanged from .env.example count as "not set"
const real = (v) => (v && !/^your[-_]/i.test(v) ? v : '');

const serviceAccountPath = path.resolve(
  __dirname, '..', env.FIREBASE_SERVICE_ACCOUNT_PATH || './config/firebase-service-account.json'
);
const apiKey = real(env.FIREBASE_API_KEY);

module.exports = {
  port: Number(env.PORT) || 3001,
  // Without a secret, a random one is used and sessions end when the app restarts
  jwtSecret: real(env.JWT_SECRET) || crypto.randomBytes(48).toString('hex'),
  frontendUrl: env.FRONTEND_URL || 'http://localhost:3000',
  dataDir: env.UNIRIDE_DATA_DIR || path.join(__dirname, '..', 'data'),
  firebase: {
    apiKey,
    serviceAccountPath,
    databaseURL: real(env.FIREBASE_DATABASE_URL),
    enabled: Boolean(apiKey) && fs.existsSync(serviceAccountPath)
  }
};
