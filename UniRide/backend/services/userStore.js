'use strict';
const config = require('../config');
module.exports = config.firebase.enabled ? require('./firebaseStore') : require('./localStore');
