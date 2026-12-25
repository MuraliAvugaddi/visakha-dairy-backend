// service.js — the business rules: codes, PD numbers, scope (who may see what), farmer saving.
const mongoose = require('mongoose');
const M = require('./models');
const C = require('./core');
const { Unit, Bcc, Village, User, Farmer, Counter } = M;
const { HttpError } = C;
const T = require('./translit');
const te = d => (d ? d.nameTe || T.enToTe(d.name) : '');

const oid = v => {
  if (!v || !mongoose.isValidObjectId(String(v))) throw new HttpError(400, 'Invalid id');
  return new mongoose.Types.ObjectId(String(v));
};
const MAX_BUYERS = Number(process.env.MAX_BUYERS_PER_VILLAGE || 3);

// ---------- PD number ----------
// "PD" + unit code + BCC code + village code + 3 digit farmer number   e.g. PD + 8 + 700 + 60 + 001
const pdOf = (prefix, serial) => 'PD' + prefix + String(serial).padStart(3, '0');

// A new/changed prefix must not equal the prefix of any other village (otherwise two farmers could get one number).
async function assertPrefixesFree(changes /* Map villageIdString -> newPrefix */) {
  const wanted = [...changes.values()];
  if (new Set(wanted).size !== wanted.length) throw new HttpError(409, 'These codes would give two villages the same number. Use different codes.');
  const clash = await Village.find({ prefix: { $in: wanted } }).select('_id prefix name');
  for (const v of clash) {
    if (changes.get(String(v._id)) !== v.prefix) throw new HttpError(409, `The code ${v.prefix} is already used by village "${v.name}". Use different codes.`);
  }
}

// Give every farmer of a village the number that matches its (new) prefix.
async function renumberVillage(village, prefix) {
  village.prefix = prefix;
  await village.save();
  const farmers = await Farmer.find({ villageId: village._id }).select('serial');
  for (let i = 0; i < farmers.length; i += 500) {
    await Farmer.bulkWrite(farmers.slice(i, i + 500).map(f => ({ updateOne: { filter: { _id: f._id }, update: { $set: { pdNumber: pdOf(prefix, f.serial) } } } })));
  }
  return farmers.length;
}

// A unit code or BCC code changed -> recompute all villages below it. Returns how many farmer numbers changed.
async function recomputeBelow({ unitId, bccId }) {
  const q = bccId ? { bccId } : { unitId };
  const villages = await Village.find(q);
  if (!villages.length) return 0;
  const units = new Map((await Unit.find({ _id: { $in: [...new Set(villages.map(v => String(v.unitId)))] } })).map(u => [String(u._id), u]));
  const bccs = new Map((await Bcc.find({ _id: { $in: [...new Set(villages.map(v => String(v.bccId)))] } })).map(b => [String(b._id), b]));
  const changes = new Map(villages.map(v => [String(v._id), units.get(String(v.unitId)).code + bccs.get(String(v.bccId)).code + v.code]));
  await assertPrefixesFree(changes);
  let n = 0;
  for (const v of villages) {
    const p = changes.get(String(v._id));
    if (p !== v.prefix) n += await renumberVillage(v, p);
  }
  return n;
}

// ---------- who may see what ----------
// A filter for any collection that carries unitId / bccId / villageId.
function scopeOf(u) {
  switch (u.role) {
    case 'superadmin': return {};
    case 'unit_head': return { unitId: u.unitId };
    case 'bcc_head': return { bccId: u.bccId };
    default: return { villageId: u.villageId };
  }
}
function inScope(u, doc) {
  if (u.role === 'superadmin') return true;
  if (u.role === 'unit_head') return String(doc.unitId) === String(u.unitId);
  if (u.role === 'bcc_head') return String(doc.bccId) === String(u.bccId);
  return String(doc.villageId) === String(u.villageId);
}
const isBoss = u => u.role !== 'buyer';
const isOwner = (u, farmer) => u.role === 'buyer' && String(farmer.buyerId) === String(u._id);

async function loadFarmerFor(user, id, { mustOwn = false } = {}) {
  const f = await Farmer.findById(oid(id));
  if (!f || !inScope(user, f)) throw new HttpError(404, 'Farmer not found');
  if (mustOwn && !isOwner(user, f)) throw new HttpError(403, 'Only the buyer who owns this farmer can do this');
  return f;
}

// ---------- farmer fields ----------
function farmerFields(b, { partial = false } = {}) {
  const out = {};
  const has = k => !partial || b[k] !== undefined;
  if (has('name') || has('nameTe')) {
    const n = T.bothNames(C.needText(b.name, 'Farmer name'), b.nameTe);
    out.name = C.needText(n.name, 'Farmer name', 120); out.nameTe = n.nameTe;
  }
  if (has('age')) out.age = C.optNum(b.age, 'Age', 10, 120);
  if (has('dob')) {
    if (b.dob) { const d = new Date(b.dob); if (isNaN(d) || d > new Date()) throw new HttpError(400, 'Date of birth is not valid'); out.dob = d; } else out.dob = null;
  }
  if (has('mobile')) out.mobile = C.mobile(b.mobile, false);
  if (has('aadhaar')) out.aadhaar = C.aadhaar(b.aadhaar, true);
  if (has('address')) out.address = C.clean(b.address).slice(0, 300);
  if (b.spouse !== undefined || !partial) {
    const s = b.spouse || {};
    const sn = T.bothNames(C.clean(s.name).slice(0, 120), s.nameTe);
    out.spouse = { name: sn.name, nameTe: sn.nameTe, age: C.optNum(s.age, 'Wife/husband age', 10, 120), aadhaar: C.aadhaar(s.aadhaar, false, 'Wife/husband Aadhaar'), address: C.clean(s.address).slice(0, 300) };
  }
  if (b.children !== undefined || !partial) {
    const list = Array.isArray(b.children) ? b.children : [];
    if (list.length > 15) throw new HttpError(400, 'Too many children listed');
    out.children = list.filter(c => C.clean(c && c.name)).map(c => ({ name: C.clean(c.name).slice(0, 120), age: C.optNum(c.age, 'Child age', 0, 100) }));
  }
  return out;
}

async function assertAadhaarFree(aadhaar, exceptId) {
  if (!aadhaar) return;
  const q = { aadhaar };
  if (exceptId) q._id = { $ne: exceptId };
  const other = await Farmer.findOne(q).select('pdNumber name status');
  if (other) throw new HttpError(409, `This Aadhaar number is already registered: ${other.pdNumber} (${other.name}${other.status === 'dropout' ? ', dropout - ask the BCC head to bring him back' : ''})`);
}

async function createFarmer(user, body) {
  if (user.role !== 'buyer') throw new HttpError(403, 'Only a village buyer can add farmers');
  const village = await Village.findById(user.villageId);
  if (!village) throw new HttpError(400, 'Your login is not linked to a village');
  const f = farmerFields(body);
  await assertAadhaarFree(f.aadhaar);
  // next number for this village. The counter is atomic; if two saves still ever meet (or the counter lags
  // behind), the unique index on pdNumber stops the clash and we simply take the next number.
  for (let attempt = 0; attempt < 8; attempt++) {
    const c = await Counter.findOneAndUpdate({ _id: 'v:' + village._id }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' });
    try {
      return await Farmer.create({
        ...f, serial: c.n, pdNumber: pdOf(village.prefix, c.n),
        unitId: village.unitId, bccId: village.bccId, villageId: village._id, buyerId: user._id,
        status: 'active', statusAt: new Date(), joinedAt: new Date(), createdBy: user._id,
      });
    } catch (e) {
      if (!(e && e.code === 11000)) throw e; // pdNumber is the only unique field on a farmer
    }
  }
  throw new HttpError(503, 'Server is busy. Please press Save again.');
}

// ---------- counts (how many farmers, active / inactive / dropout) ----------
const zero = () => ({ total: 0, active: 0, inactive: 0, dropout: 0 });
// farmers matching [match], counted per value of [field] (or all together with field = null). Returns Map(key -> counts); the key 'all' is used when field is null.
async function countBy(match, field) {
  const g = await Farmer.aggregate([{ $match: match }, { $group: { _id: { k: field ? '$' + field : null, s: '$status' }, n: { $sum: 1 } } }]);
  const m = new Map();
  for (const r of g) {
    const key = r._id.k ? String(r._id.k) : 'all';
    const o = m.get(key) || zero();
    o.total += r.n; o[r._id.s] = (o[r._id.s] || 0) + r.n;
    m.set(key, o);
  }
  return m;
}
// number of documents of [Model] per value of [field]
async function groupCount(Model, match, field) {
  const g = await Model.aggregate([{ $match: match }, { $group: { _id: '$' + field, n: { $sum: 1 } } }]);
  return new Map(g.map(r => [String(r._id), r.n]));
}
// farmer counts for a list of users: a buyer = his own farmers, a BCC head = his BCC, a unit head = his unit
async function empCounts(users, farmerMatch = {}) {
  const [byUnit, byBcc, byBuyer] = await Promise.all([countBy(farmerMatch, 'unitId'), countBy(farmerMatch, 'bccId'), countBy(farmerMatch, 'buyerId')]);
  return new Map(users.map(u => {
    const src = u.role === 'unit_head' ? byUnit.get(String(u.unitId)) : (u.role === 'bcc_head' ? byBcc.get(String(u.bccId)) : (u.role === 'buyer' ? byBuyer.get(String(u._id)) : null));
    return [String(u._id), src || zero()];
  }));
}

module.exports = { T, te, zero, countBy, groupCount, empCounts, oid, MAX_BUYERS, pdOf, assertPrefixesFree, renumberVillage, recomputeBelow, scopeOf, inScope, isBoss, isOwner, loadFarmerFor, farmerFields, assertAadhaarFree, createFarmer };
