const mongoose = require('mongoose');
let pending;
function connectDb() {
  if (mongoose.connection.readyState === 1) return Promise.resolve();
  const uri = process.env.MONGODB_URI;
  if (!uri) return Promise.reject(new Error('MONGODB_URI is not set'));
  if (!pending) {
    pending = mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 }).then(async () => {
      for (const m of Object.values(mongoose.models)) await m.init().catch(() => {});
    }).catch(e => { pending = null; throw e; });
  }
  return pending;
}
module.exports = { connectDb };
