'use strict';
const config = require('./config');
const app = require('./app');

function start() {
  return new Promise((resolve, reject) => {
    // Listen on this computer only
    const server = app.listen(config.port, 'localhost');
    server.once('listening', () => {
      console.log(`UniRide API on http://localhost:${config.port} (${config.firebase.enabled ? 'Firebase' : 'local file'} storage)`);
      resolve(server);
    });
    server.once('error', reject);
  });
}

module.exports = { start, port: config.port };

if (require.main === module) {
  start().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
