const app = require('./app');
const { connectDb } = require('./db');
const { User } = require('./models');
const C = require('./core');
const PORT = process.env.PORT || 3000;

// First start: create the Super Admin login from environment variables (never from code).
async function firstAdmin() {
  if (await User.exists({ role: 'superadmin' })) return;
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw || pw.length < 6) { console.log('No Super Admin yet. Set ADMIN_PASSWORD (6+ characters) and restart to create one.'); return; }
  const username = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
  await User.create({ username, name: 'Super Admin', role: 'superadmin', ...C.newPassword(pw) });
  console.log(`Super Admin "${username}" created.`);
}
app.listen(PORT, () => console.log('Visakha Dairy API on port ' + PORT));
connectDb().then(firstAdmin).catch(e => console.error('Database not ready:', e.message));
