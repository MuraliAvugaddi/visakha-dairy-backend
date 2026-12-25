// set-admin.js — change (or create) the Super Admin username and password.
// Run:   node scripts/set-admin.js venkat00 123456
// It needs MONGODB_URI (the same one your server uses: from the .env file or the Render settings).
// (load .env first: use  node --env-file=.env scripts/set-admin.js ...  on your computer)
const mongoose = require('mongoose');
const { connectDb } = require('../db');
const { User } = require('../models');
const C = require('../core');

(async () => {
  const username = String(process.argv[2] || '').trim().toLowerCase();
  const password = String(process.argv[3] || '');
  if (!username || password.length < 6) {
    console.log('Use:  node scripts/set-admin.js <username> <password with 6 or more letters>');
    process.exit(1);
  }
  await connectDb();
  const taken = await User.findOne({ username, role: { $ne: 'superadmin' } });
  if (taken) { console.log(`The username "${username}" is already used by another login. Choose a different one.`); process.exit(1); }
  const admin = await User.findOne({ role: 'superadmin' });
  if (admin) {
    admin.username = username;
    Object.assign(admin, C.newPassword(password));
    admin.active = true;
    await admin.save();
    console.log(`Super Admin updated. Username: ${username}`);
  } else {
    await User.create({ username, name: 'Super Admin', role: 'superadmin', ...C.newPassword(password) });
    console.log(`Super Admin created. Username: ${username}`);
  }
  await mongoose.disconnect();
  process.exit(0);
})().catch(e => { console.error('Failed:', e.message); process.exit(1); });
