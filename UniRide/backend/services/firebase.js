'use strict';
const config = require('../config');

let appInstance = null;

function getFirebaseApp() {
  if (!config.firebase.enabled) return null;
  if (appInstance) return appInstance;
  const { initializeApp, cert, getApps } = require('firebase-admin/app');
  if (getApps().length) {
    appInstance = getApps()[0];
  } else {
    appInstance = initializeApp({
      credential: cert(require(config.firebase.serviceAccountPath)),
      databaseURL: config.firebase.databaseURL || undefined
    });
  }
  return appInstance;
}

function getRealtimeDb() {
  if (!config.firebase.rtdbEnabled) return null;
  try {
    const app = getFirebaseApp();
    if (!app) return null;
    return require('firebase-admin/database').getDatabase(app);
  } catch (e) {
    console.warn('Firebase RTDB unavailable, using local fallback:', e.message);
    return null;
  }
}

function getMessaging() {
  if (!config.firebase.enabled) return null;
  try {
    const app = getFirebaseApp();
    if (!app) return null;
    return require('firebase-admin/messaging').getMessaging(app);
  } catch (e) {
    console.warn('Firebase Cloud Messaging unavailable:', e.message);
    return null;
  }
}

module.exports = { getFirebaseApp, getRealtimeDb, getMessaging };
