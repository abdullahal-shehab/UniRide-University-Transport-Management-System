'use strict';
// Creates the first administrator: npm run create-admin
const readline = require('readline/promises');
const store = require('../services/userStore');
const validate = require('../validators/auth');
const config = require('../config');

(async () => {
  console.log(`Saving to ${config.firebase.enabled ? 'Firebase' : 'local files'}.`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const input = { role: 'admin' };
  input.firstName = await rl.question('First name: ');
  input.lastName = await rl.question('Last name: ');
  input.email = await rl.question('Email: ');
  input.studentId = await rl.question('University ID: ');
  input.password = await rl.question('Password (8+ characters, shown as you type): ');
  rl.close();
  const user = await store.create(validate.adminAccount(input));
  console.log(`Admin ${user.studentId} created.`);
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
