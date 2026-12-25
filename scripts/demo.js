// demo.js — fills the database with sample data so you can show the app to the client.
//   DEMO_PASSWORD=something123 npm run demo         (the same password is given to every demo login)
// Safe to run once. Delete the demo data from Atlas when the real data starts.
const mongoose = require('mongoose');
const { connectDb } = require('../db');
const M = require('../models');
const C = require('../core');
const S = require('../service');

async function seedDemo(password) {
  await connectDb();
  if (await M.Unit.exists({ code: '8' })) { console.log('Demo data already exists.'); return; }
  const pw = () => C.newPassword(password);
  const unit = await M.Unit.create({ name: 'Narsipatnam', nameTe: 'నర్సీపట్నం', code: '8' });
  const bcc = await M.Bcc.create({ unitId: unit._id, name: 'Narsipatnam BCC', nameTe: 'నర్సీపట్నం బీసీసీ', code: '700' });
  const mk = (name, nameTe, code) => M.Village.create({ unitId: unit._id, bccId: bcc._id, name, nameTe, code, prefix: unit.code + bcc.code + code });
  const v1 = await mk('Nathavaram', 'నాతవరం', '60'), v2 = await mk('Karora', 'కరోరా', '70');
  const user = (username, name, role, extra) => M.User.create({ username, name, role, age: 40, ...extra, ...pw() });
  await user('unithead', 'Suresh Kumar', 'unit_head', { unitId: unit._id });
  await user('bcchead', 'Ravi Teja', 'bcc_head', { unitId: unit._id, bccId: bcc._id });
  const lakman = await user('lakman', 'Lakman', 'buyer', { unitId: unit._id, bccId: bcc._id, villageId: v1._id });
  await user('ramu', 'Ramu', 'buyer', { unitId: unit._id, bccId: bcc._id, villageId: v1._id });
  const karora = await user('karora1', 'Appa Rao', 'buyer', { unitId: unit._id, bccId: bcc._id, villageId: v2._id });
  const people = [['Ramana', 'Lakshmi', ['Sita', 'Gopi']], ['Venkata Rao', 'Padma', ['Ravi']], ['Appalaraju', 'Saroja', []], ['Naidu', 'Kamala', ['Anil', 'Sunitha']], ['Satyam', 'Jyothi', ['Raju']], ['Chinna', 'Bhavani', []]];
  let aad = 123400000000;
  for (const [vi, buyer] of [[v1, lakman], [v2, karora]]) {
    for (let i = 0; i < people.length; i++) {
      const [n, w, kids] = people[i];
      const f = await S.createFarmer(buyer, { name: n, age: 35 + i * 3, mobile: '98' + String(48000000 + Math.floor(Math.random() * 999999)).padStart(8, '0'), aadhaar: String(aad += 7919), address: vi.name,
        spouse: { name: w, age: 30 + i * 3 }, children: kids.map((k, j) => ({ name: k, age: 5 + j * 3 })) });
      if (i === 4) { f.status = 'inactive'; await f.save(); }
      if (i === 5) { f.status = 'dropout'; f.dropout = { reason: 'low_price', at: new Date() }; await f.save(); }
    }
  }
  console.log('Demo data created. Logins: unithead, bcchead, lakman, ramu, karora1 (password = DEMO_PASSWORD).');
}
module.exports = { seedDemo };
if (require.main === module) {
  const pw = process.env.DEMO_PASSWORD;
  if (!pw || pw.length < 6) { console.error('Set DEMO_PASSWORD (6+ characters) first.'); process.exit(1); }
  seedDemo(pw).then(() => mongoose.disconnect()).catch(e => { console.error(e); process.exit(1); });
}
