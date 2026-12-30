'use strict';
const { contextBridge } = require('electron');

// Exposes only the non-secret API base URL (never admin keys or Node APIs)
const apiBase = process.env.UNIRIDE_API_BASE_URL || '';
if (apiBase) {
  contextBridge.exposeInMainWorld('UNIRIDE_API_BASE_URL', apiBase);
}
