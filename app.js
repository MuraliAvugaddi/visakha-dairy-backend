// app.js — Visakha Dairy farmer manager API (Express 5).
process.env.TZ = process.env.TZ || 'Asia/Kolkata';
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { connectDb } = require('./db');
const M = require('./models');
const C = require('./core');
const S = require('./service');
const { T, te } = S;
const { makeCard } = require('./card');
const { makeExcel } = require('./excel');
const { Unit, Bcc, Village, User, Farmer, Photo, Request, Audit } = M;
const { HttpError, clean } = C;
const { oid } = S;

const DEFAULT_SECRET = 'change-this-secret-in-production';
const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_SECRET;
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '200kb' }));
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const audit = (u, action, target, detail) => Audit.create({ userId: u && u._id, action, target, detail }).catch(() => {});

app.get('/', (_q, r) => r.json({ app: 'Visakha Dairy farmer manager API', health: '/api/health' }));
app.get('/api/health', (_q, r) => r.json({ ok: true, time: new Date() }));
app.use('/api', async (_q, res, next) => {
  if (IS_PROD && (JWT_SECRET === DEFAULT_SECRET || JWT_SECRET.length < 16)) return res.status(500).json({ error: 'Server setup incomplete: set a long JWT_SECRET.' });
  try { await connectDb(); next(); } catch (e) { console.error('Database connect failed:', e.message); res.status(503).json({ error: 'Cannot reach the database. Check MONGODB_URI and the Atlas network access.' }); }
});

// ---------- login ----------
const fails = new Map(); // simple brute-force guard: 8 wrong tries per 15 minutes per name+ip
function tooMany(key) { const f = fails.get(key); return f && f.n >= 8 && Date.now() - f.t < 15 * 60 * 1000; }
function noteFail(key) { const f = fails.get(key); fails.set(key, f && Date.now() - f.t < 15 * 60 * 1000 ? { n: f.n + 1, t: f.t } : { n: 1, t: Date.now() }); }

const userOut = async u => {
  const [unit, bcc, village] = await Promise.all([u.unitId && Unit.findById(u.unitId), u.bccId && Bcc.findById(u.bccId), u.villageId && Village.findById(u.villageId)]);
  return {
    id: String(u._id), username: u.username, name: u.name, nameTe: te(u), age: u.age, mobile: u.mobile, role: u.role, active: u.active,
    unitId: u.unitId && String(u.unitId), bccId: u.bccId && String(u.bccId), villageId: u.villageId && String(u.villageId),
    unit: unit && { id: String(unit._id), name: unit.name, nameTe: te(unit), code: unit.code },
    bcc: bcc && { id: String(bcc._id), name: bcc.name, nameTe: te(bcc), code: bcc.code },
    village: village && { id: String(village._id), name: village.name, nameTe: te(village), code: village.code },
  };
};

app.post('/api/auth/login', ah(async (req, res) => {
  const username = clean(req.body.username).toLowerCase();
  const key = username + '|' + req.ip;
  if (tooMany(key)) throw new HttpError(429, 'Too many wrong tries. Please wait 15 minutes.');
  const u = await User.findOne({ username });
  if (!u || !u.active || !C.checkPassword(req.body.password, u)) { noteFail(key); throw new HttpError(401, 'Wrong username or password'); }
  fails.delete(key);
  const token = jwt.sign({ uid: String(u._id) }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: await userOut(u) });
}));

// ---------- who is calling ----------
// Normal calls send "Authorization: Bearer <token>".
// Downloads (card PDF, Excel) use a 3-minute link  ...?t=<token>  that only works for that one path.
app.use('/api', (req, _res, next) => (async () => {
  let payload;
  const h = req.headers.authorization || '';
  try {
    if (h.startsWith('Bearer ')) payload = jwt.verify(h.slice(7), JWT_SECRET);
    else if (req.query.t) {
      payload = jwt.verify(String(req.query.t), JWT_SECRET);
      if (!payload.dl || payload.p !== req.path) throw new Error('bad link');
    }
  } catch { throw new HttpError(401, 'Please login again'); }
  if (!payload || !payload.uid) throw new HttpError(401, 'Please login again');
  const u = await User.findById(payload.uid);
  if (!u || !u.active) throw new HttpError(401, 'Please login again');
  req.user = u;
})().then(() => next(), next));
const need = (...roles) => (req, _res, next) => (roles.includes(req.user.role) ? next() : next(new HttpError(403, 'You are not allowed to do this')));

app.get('/api/me', ah(async (req, res) => res.json(await userOut(req.user))));

app.post('/api/auth/password', ah(async (req, res) => {
  if (!C.checkPassword(req.body.oldPassword, req.user)) throw new HttpError(400, 'Old password is wrong');
  const np = String(req.body.newPassword || '');
  if (np.length < 6) throw new HttpError(400, 'New password must be at least 6 characters');
  Object.assign(req.user, C.newPassword(np));
  await req.user.save();
  res.json({ ok: true });
}));

const DL_PATHS = [/^\/reports\/export$/, /^\/farmers\/[a-f0-9]{24}\/card\.pdf$/];
app.post('/api/dl-token', ah(async (req, res) => {
  const path = clean(req.body.path);
  if (!DL_PATHS.some(r => r.test(path))) throw new HttpError(400, 'Not allowed');
  const t = jwt.sign({ uid: String(req.user._id), dl: true, p: path }, JWT_SECRET, { expiresIn: '3m' });
  const qs = new URLSearchParams({ ...(req.body.query || {}), t }).toString();
  res.json({ url: `${req.protocol}://${req.get('host')}/api${path}?${qs}` });
}));

// ---------- structure: units / BCCs / villages ----------
const nmBoth = b => { const n = T.bothNames(C.needText(b.name, 'Name'), b.nameTe); return { name: C.needText(n.name, 'Name'), nameTe: n.nameTe }; };
const setNames = (doc, body) => { if (body.name !== undefined || body.nameTe !== undefined) Object.assign(doc, nmBoth({ name: body.name !== undefined ? body.name : doc.name, nameTe: body.nameTe !== undefined ? body.nameTe : '' })); };
const unitOut = u => ({ id: String(u._id), name: u.name, nameTe: te(u), code: u.code });
const bccOut = b => ({ id: String(b._id), unitId: String(b.unitId), name: b.name, nameTe: te(b), code: b.code });
const villageOut = v => ({ id: String(v._id), unitId: String(v.unitId), bccId: String(v.bccId), name: v.name, nameTe: te(v), code: v.code, prefix: v.prefix });
const scopeUnit = u => (u.role === 'superadmin' ? {} : { unitId: u.unitId });

app.get('/api/units', ah(async (req, res) => {
  const q = req.user.role === 'superadmin' ? {} : { _id: req.user.unitId };
  res.json((await Unit.find(q).sort({ name: 1 })).map(unitOut));
}));
app.post('/api/units', need('superadmin'), ah(async (req, res) => {
  const code = C.needCode(req.body.code, 'Unit code');
  if (await Unit.findOne({ code })) throw new HttpError(409, 'This unit code is already used');
  const u = await Unit.create({ ...nmBoth(req.body), code });
  await audit(req.user, 'unit.create', u.name, 'code ' + code);
  res.status(201).json(unitOut(u));
}));
app.put('/api/units/:id', need('superadmin'), ah(async (req, res) => {
  const u = await Unit.findById(oid(req.params.id));
  if (!u) throw new HttpError(404, 'Unit not found');
  const oldCode = u.code;
  setNames(u, req.body);
  let changed = 0;
  if (req.body.code !== undefined && clean(req.body.code) !== oldCode) {
    const code = C.needCode(req.body.code, 'Unit code');
    if (await Unit.findOne({ code, _id: { $ne: u._id } })) throw new HttpError(409, 'This unit code is already used');
    u.code = code;
    await u.save();
    try { changed = await S.recomputeBelow({ unitId: u._id }); }
    catch (e) { u.code = oldCode; await u.save(); throw e; }
  } else await u.save();
  await audit(req.user, 'unit.update', u.name, `code ${oldCode} -> ${u.code}, ${changed} farmer numbers changed`);
  res.json({ ...unitOut(u), farmersRenumbered: changed });
}));

app.get('/api/bccs', ah(async (req, res) => {
  const q = { ...scopeUnit(req.user) };
  if (req.user.role === 'bcc_head' || req.user.role === 'buyer') q._id = req.user.bccId;
  if (req.query.unitId) q.unitId = oid(req.query.unitId);
  res.json((await Bcc.find(q).sort({ name: 1 })).map(bccOut));
}));
app.post('/api/bccs', need('superadmin', 'unit_head'), ah(async (req, res) => {
  const unitId = req.user.role === 'unit_head' ? req.user.unitId : oid(req.body.unitId);
  if (!(await Unit.findById(unitId))) throw new HttpError(404, 'Unit not found');
  const code = C.needCode(req.body.code, 'BCC code');
  if (await Bcc.findOne({ unitId, code })) throw new HttpError(409, 'This BCC code is already used in this unit');
  const b = await Bcc.create({ unitId, ...nmBoth(req.body), code });
  await audit(req.user, 'bcc.create', b.name, 'code ' + code);
  res.status(201).json(bccOut(b));
}));
app.put('/api/bccs/:id', need('superadmin', 'unit_head'), ah(async (req, res) => {
  const b = await Bcc.findById(oid(req.params.id));
  if (!b || !S.inScope(req.user, { unitId: b.unitId, bccId: b._id })) throw new HttpError(404, 'BCC not found');
  const oldCode = b.code;
  setNames(b, req.body);
  let changed = 0;
  if (req.body.code !== undefined && clean(req.body.code) !== oldCode) {
    const code = C.needCode(req.body.code, 'BCC code');
    if (await Bcc.findOne({ unitId: b.unitId, code, _id: { $ne: b._id } })) throw new HttpError(409, 'This BCC code is already used in this unit');
    b.code = code;
    await b.save();
    try { changed = await S.recomputeBelow({ bccId: b._id }); }
    catch (e) { b.code = oldCode; await b.save(); throw e; }
  } else await b.save();
  await audit(req.user, 'bcc.update', b.name, `code ${oldCode} -> ${b.code}, ${changed} farmer numbers changed`);
  res.json({ ...bccOut(b), farmersRenumbered: changed });
}));

app.get('/api/villages', ah(async (req, res) => {
  const q = { ...S.scopeOf(req.user) };
  if (req.query.unitId) q.unitId = oid(req.query.unitId);
  if (req.query.bccId) q.bccId = oid(req.query.bccId);
  res.json((await Village.find(q).sort({ name: 1 })).map(villageOut));
}));
app.post('/api/villages', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const bccId = req.user.role === 'bcc_head' ? req.user.bccId : oid(req.body.bccId);
  const bcc = await Bcc.findById(bccId);
  if (!bcc || !S.inScope(req.user, { unitId: bcc.unitId, bccId: bcc._id })) throw new HttpError(404, 'BCC not found');
  const unit = await Unit.findById(bcc.unitId);
  const code = C.needCode(req.body.code, 'Village code');
  if (await Village.findOne({ bccId, code })) throw new HttpError(409, 'This village code is already used in this BCC');
  const prefix = unit.code + bcc.code + code;
  await S.assertPrefixesFree(new Map([['new', prefix]]));
  const v = await Village.create({ unitId: unit._id, bccId, ...nmBoth(req.body), code, prefix });
  await audit(req.user, 'village.create', v.name, 'prefix ' + prefix);
  res.status(201).json(villageOut(v));
}));
app.put('/api/villages/:id', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const v = await Village.findById(oid(req.params.id));
  if (!v || !S.inScope(req.user, v)) throw new HttpError(404, 'Village not found');
  setNames(v, req.body);
  let changed = 0;
  const oldCode = v.code;
  if (req.body.code !== undefined && clean(req.body.code) !== oldCode) {
    const code = C.needCode(req.body.code, 'Village code');
    if (await Village.findOne({ bccId: v.bccId, code, _id: { $ne: v._id } })) throw new HttpError(409, 'This village code is already used in this BCC');
    const unit = await Unit.findById(v.unitId), bcc = await Bcc.findById(v.bccId);
    const prefix = unit.code + bcc.code + code;
    await S.assertPrefixesFree(new Map([[String(v._id), prefix]]));
    v.code = code;
    changed = await S.renumberVillage(v, prefix);
  } else await v.save();
  await audit(req.user, 'village.update', v.name, `code ${oldCode} -> ${v.code}, ${changed} farmer numbers changed`);
  res.json({ ...villageOut(v), farmersRenumbered: changed });
}));

// ---------- logins (users) ----------
const RANK = { superadmin: 4, unit_head: 3, bcc_head: 2, buyer: 1 };
const canManage = (actor, target) => RANK[actor.role] > RANK[target.role] && S.inScope(actor, target);

// Everybody under the caller (employees), each with how many farmers they look after.
async function usersWithCounts(q, farmerMatch) {
  const users = await User.find(q).sort({ role: 1, name: 1 }).limit(1000);
  const counts = await S.empCounts(users, farmerMatch);
  const out = [];
  for (const u of users) out.push({ ...(await userOut(u)), counts: counts.get(String(u._id)) });
  return out;
}
app.get('/api/users', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const q = { ...S.scopeOf(req.user), role: { $in: Object.keys(RANK).filter(r => RANK[r] < RANK[req.user.role]) } };
  for (const k of ['unitId', 'bccId', 'villageId']) if (req.query[k]) q[k] = oid(req.query[k]);
  if (req.query.role) q.role = clean(req.query.role);
  const s = clean(req.query.q);
  if (s) { const rx = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); q.$or = [{ name: rx }, { nameTe: rx }, { username: rx }, { mobile: rx }]; }
  const out = await usersWithCounts(q, S.scopeOf(req.user));
  res.json(out.map(u => ({ ...u, farmers: u.counts.total - u.counts.dropout })));
}));

// one employee: his details, his numbers, and the place he works at
app.get('/api/users/:id', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const u = await User.findById(oid(req.params.id));
  if (!u || !canManage(req.user, u)) throw new HttpError(404, 'User not found');
  const key = { unit_head: 'unitId', bcc_head: 'bccId', buyer: 'buyerId' }[u.role];
  const counts = (await S.countBy({ [key]: u[key === 'buyerId' ? '_id' : key] }, null)).get('all') || S.zero();
  const out = await userOut(u);
  let area = null;
  if (u.role === 'unit_head' && out.unit) area = { type: 'unit', ...out.unit };
  if (u.role === 'bcc_head' && out.bcc) area = { type: 'bcc', ...out.bcc };
  if (u.role === 'buyer' && out.village) area = { type: 'village', ...out.village };
  res.json({ ...out, counts, area });
}));

app.post('/api/users', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const b = req.body, role = clean(b.role);
  if (!(role in RANK) || RANK[role] >= RANK[req.user.role]) throw new HttpError(403, 'You cannot create this kind of login');
  const username = C.needText(b.username, 'Username', 30).toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new HttpError(400, 'Username: 3-30 letters, numbers, dot, dash or underscore');
  const pw = String(b.password || '');
  if (pw.length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
  if (await User.findOne({ username })) throw new HttpError(409, 'This username is already taken');
  const nn = T.bothNames(C.needText(b.name, 'Name'), b.nameTe);
  const doc = { username, name: nn.name, nameTe: nn.nameTe, age: C.optNum(b.age, 'Age', 16, 90), mobile: C.mobile(b.mobile, false), role, createdBy: req.user._id, ...C.newPassword(pw) };
  if (role === 'unit_head') { doc.unitId = (await Unit.findById(oid(b.unitId)))?._id; if (!doc.unitId) throw new HttpError(400, 'Choose a unit'); }
  if (role === 'bcc_head') {
    const bcc = await Bcc.findById(oid(b.bccId));
    if (!bcc) throw new HttpError(400, 'Choose a BCC');
    Object.assign(doc, { unitId: bcc.unitId, bccId: bcc._id });
  }
  if (role === 'buyer') {
    const v = await Village.findById(oid(b.villageId));
    if (!v) throw new HttpError(400, 'Choose a village');
    Object.assign(doc, { unitId: v.unitId, bccId: v.bccId, villageId: v._id });
    if ((await User.countDocuments({ villageId: v._id, role: 'buyer', active: true })) >= S.MAX_BUYERS) throw new HttpError(409, `A village can have at most ${S.MAX_BUYERS} buyers`);
  }
  if (!canManage(req.user, doc)) throw new HttpError(403, 'This is outside your area');
  const u = await User.create(doc);
  await audit(req.user, 'user.create', u.username, role);
  res.status(201).json(await userOut(u));
}));

app.put('/api/users/:id', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const u = await User.findById(oid(req.params.id));
  if (!u || !canManage(req.user, u)) throw new HttpError(404, 'User not found');
  const b = req.body;
  if (b.name !== undefined || b.nameTe !== undefined) setNames(u, b);
  if (b.age !== undefined) u.age = C.optNum(b.age, 'Age', 16, 90);
  if (b.mobile !== undefined) u.mobile = C.mobile(b.mobile, false);
  if (b.password) {
    if (String(b.password).length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
    Object.assign(u, C.newPassword(String(b.password)));
  }
  if (b.active !== undefined) {
    if (!b.active && u.role === 'buyer' && (await Farmer.countDocuments({ buyerId: u._id, status: { $ne: 'dropout' } })))
      throw new HttpError(409, 'This buyer still has farmers. Move them to another buyer first (Hand over).');
    if (b.active && u.role === 'buyer' && !u.active && (await User.countDocuments({ villageId: u.villageId, role: 'buyer', active: true })) >= S.MAX_BUYERS)
      throw new HttpError(409, `A village can have at most ${S.MAX_BUYERS} buyers`);
    u.active = !!b.active;
  }
  await u.save();
  await audit(req.user, 'user.update', u.username, b.password ? 'password reset' : 'edited');
  res.json(await userOut(u));
}));

// A buyer leaves or changes: move ALL his farmers to another buyer of the same village in one step.
app.post('/api/users/:id/handover', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const from = await User.findById(oid(req.params.id));
  if (!from || from.role !== 'buyer' || !canManage(req.user, from)) throw new HttpError(404, 'Buyer not found');
  const to = await User.findById(oid(req.body.toBuyerId));
  if (!to || to.role !== 'buyer' || !to.active || String(to.villageId) !== String(from.villageId) || String(to._id) === String(from._id)) throw new HttpError(400, 'Choose another active buyer of the same village');
  const r = await Farmer.updateMany({ buyerId: from._id, status: { $ne: 'dropout' }, pending: 'none' }, { $set: { buyerId: to._id } });
  await audit(req.user, 'buyer.handover', from.username, `to ${to.username}`);
  res.json({ moved: r.modifiedCount });
}));

// buyers of a village (a buyer needs this to pick who a farmer moves to)
app.get('/api/villages/:id/buyers', ah(async (req, res) => {
  const v = await Village.findById(oid(req.params.id));
  if (!v || !S.inScope(req.user, { unitId: v.unitId, bccId: v.bccId, villageId: v._id })) throw new HttpError(404, 'Village not found');
  const list = await User.find({ villageId: v._id, role: 'buyer', active: true }).sort({ name: 1 });
  res.json(list.map(u => ({ id: String(u._id), name: u.name, nameTe: te(u), mobile: u.mobile })));
}));

// ---------- farmers ----------
async function namesFor(items) {
  const get = async (Model, key) => new Map((await Model.find({ _id: { $in: [...new Set(items.map(i => String(i[key])).filter(Boolean))] } })).map(d => [String(d._id), d]));
  return { villages: await get(Village, 'villageId'), bccs: await get(Bcc, 'bccId'), units: await get(Unit, 'unitId'), buyers: await get(User, 'buyerId') };
}
function farmerOut(f, N, viewer, full) {
  const v = N.villages.get(String(f.villageId)), b = N.bccs.get(String(f.bccId)), u = N.units.get(String(f.unitId)), by = N.buyers.get(String(f.buyerId));
  const showFull = viewer.role === 'bcc_head' || S.isOwner(viewer, f);
  const o = {
    id: String(f._id), pdNumber: f.pdNumber, name: f.name, nameTe: te(f), age: f.age, mobile: f.mobile, status: f.status, pending: f.pending,
    hasPhoto: !!f.photoId, photoId: f.photoId ? String(f.photoId) : '', joinedAt: f.joinedAt,
    village: v && { id: String(v._id), name: v.name, nameTe: te(v), code: v.code },
    bcc: b && { id: String(b._id), name: b.name, nameTe: te(b), code: b.code },
    unit: u && { id: String(u._id), name: u.name, nameTe: te(u), code: u.code },
    buyer: by && { id: String(by._id), name: by.name, nameTe: te(by) }, mine: S.isOwner(viewer, f),
  };
  if (full) Object.assign(o, {
    dob: f.dob, address: f.address, aadhaar: showFull ? f.aadhaar : C.maskAadhaar(f.aadhaar),
    spouse: { name: f.spouse?.name || '', nameTe: f.spouse?.name ? (f.spouse.nameTe || T.enToTe(f.spouse.name)) : '', age: f.spouse?.age, address: f.spouse?.address || '', aadhaar: showFull ? (f.spouse?.aadhaar || '') : C.maskAadhaar(f.spouse?.aadhaar) },
    children: (f.children || []).map(c => ({ name: c.name, age: c.age })), transfers: f.transfers, dropout: f.dropout,
  });
  return o;
}

function farmerFilter(req) {
  const q = { ...S.scopeOf(req.user) };
  if (req.user.role === 'buyer' && req.query.all !== '1') q.buyerId = req.user._id;
  for (const k of ['unitId', 'bccId', 'villageId', 'buyerId']) if (req.query[k]) q[k] = oid(req.query[k]);
  if (req.user.role === 'buyer') { q.villageId = req.user.villageId; if (req.query.all !== '1') q.buyerId = req.user._id; }
  if (['active', 'inactive', 'dropout'].includes(req.query.status)) q.status = req.query.status;
  const s = clean(req.query.q);
  if (s) {
    const rx = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    q.$or = [{ pdNumber: rx }, { name: rx }, { nameTe: rx }, { mobile: rx }];
  }
  return q;
}

app.get('/api/farmers', ah(async (req, res) => {
  const q = farmerFilter(req);
  const limit = Math.min(200, Number(req.query.limit) || 50), page = Math.max(1, Number(req.query.page) || 1);
  const [items, total] = await Promise.all([Farmer.find(q).sort({ pdNumber: 1 }).skip((page - 1) * limit).limit(limit), Farmer.countDocuments(q)]);
  const N = await namesFor(items);
  res.json({ total, page, limit, items: items.map(f => farmerOut(f, N, req.user, false)) });
}));

app.post('/api/farmers', ah(async (req, res) => {
  const f = await S.createFarmer(req.user, req.body);
  const N = await namesFor([f]);
  await audit(req.user, 'farmer.create', f.pdNumber, f.name);
  res.status(201).json(farmerOut(f, N, req.user, true));
}));

app.get('/api/farmers/:id', ah(async (req, res) => {
  const f = await S.loadFarmerFor(req.user, req.params.id);
  res.json(farmerOut(f, await namesFor([f]), req.user, true));
}));

// edit details (never the PD number, village or buyer)
app.put('/api/farmers/:id', need('buyer'), ah(async (req, res) => {
  const f = await S.loadFarmerFor(req.user, req.params.id, { mustOwn: true });
  if (f.status === 'dropout') throw new HttpError(409, 'This farmer is a dropout. Ask the BCC head to bring him back first.');
  const fields = S.farmerFields(req.body, { partial: true });
  if (fields.aadhaar !== undefined && fields.aadhaar !== f.aadhaar) await S.assertAadhaarFree(fields.aadhaar, f._id);
  Object.assign(f, fields);
  await f.save();
  await audit(req.user, 'farmer.update', f.pdNumber, Object.keys(fields).join(','));
  res.json(farmerOut(f, await namesFor([f]), req.user, true));
}));

app.post('/api/farmers/:id/photo', express.raw({ type: ['image/jpeg', 'image/png'], limit: '2mb' }), ah(async (req, res) => {
  const f = await S.loadFarmerFor(req.user, req.params.id, { mustOwn: true });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw new HttpError(400, 'Send a JPG or PNG photo (max 2 MB)');
  const old = f.photoId;
  const p = await Photo.create({ farmerId: f._id, type: req.headers['content-type'], data: req.body });
  f.photoId = p._id;
  await f.save();
  if (old) await Photo.deleteOne({ _id: old });
  res.json({ photoId: String(p._id) });
}));

app.get('/api/photos/:id', ah(async (req, res) => {
  const p = await Photo.findById(oid(req.params.id));
  if (!p) throw new HttpError(404, 'Photo not found');
  const f = await Farmer.findById(p.farmerId);
  if (!f || !S.inScope(req.user, f)) throw new HttpError(404, 'Photo not found');
  res.set('Content-Type', p.type).set('Cache-Control', 'private, max-age=3600').send(p.data);
}));

app.get('/api/farmers/:id/card.pdf', ah(async (req, res) => {
  const f = await S.loadFarmerFor(req.user, req.params.id);
  const N = await namesFor([f]);
  const photo = f.photoId ? await Photo.findById(f.photoId) : null;
  const pdf = await makeCard(f, N, photo);
  res.set('Content-Type', 'application/pdf').set('Content-Disposition', `attachment; filename="Sukhibhava-${f.pdNumber}.pdf"`).send(pdf);
}));

// Active / Inactive (giving milk or not). A dropout is different: it needs the BCC head's OK.
app.post('/api/farmers/:id/status', ah(async (req, res) => {
  const f = await S.loadFarmerFor(req.user, req.params.id);
  const to = clean(req.body.status);
  if (!['active', 'inactive'].includes(to)) throw new HttpError(400, 'Status must be active or inactive');
  if (f.status === 'dropout') {
    if (req.user.role === 'buyer' || to !== 'active') throw new HttpError(403, 'Only the BCC head can bring a dropout farmer back');
    f.dropout = undefined;
  } else if (!S.isOwner(req.user, f)) throw new HttpError(403, 'Only the buyer who owns this farmer can change this');
  if (f.pending !== 'none') throw new HttpError(409, 'A request for this farmer is waiting for approval');
  f.status = to; f.statusAt = new Date();
  await f.save();
  await audit(req.user, 'farmer.status', f.pdNumber, to);
  res.json(farmerOut(f, await namesFor([f]), req.user, true));
}));

async function newRequest(user, f, extra) {
  if (f.pending !== 'none') throw new HttpError(409, 'A request for this farmer is already waiting');
  if (f.status === 'dropout') throw new HttpError(409, 'This farmer is already a dropout');
  const r = await Request.create({ farmerId: f._id, unitId: f.unitId, bccId: f.bccId, villageId: f.villageId, fromBuyerId: f.buyerId, requestedBy: user._id, ...extra });
  f.pending = extra.type;
  await f.save();
  return r;
}
app.post('/api/farmers/:id/dropout', need('buyer'), ah(async (req, res) => {
  const f = await S.loadFarmerFor(req.user, req.params.id, { mustOwn: true });
  const reason = clean(req.body.reason), note = clean(req.body.note).slice(0, 300);
  if (!C.DROPOUT_REASONS.includes(reason)) throw new HttpError(400, 'Choose a reason');
  if (reason === 'other' && !note) throw new HttpError(400, 'Please write the reason');
  const r = await newRequest(req.user, f, { type: 'dropout', reason, note });
  res.status(201).json({ id: String(r._id) });
}));
app.post('/api/farmers/:id/transfer', need('buyer'), ah(async (req, res) => {
  const f = await S.loadFarmerFor(req.user, req.params.id, { mustOwn: true });
  const to = await User.findById(S.oid(req.body.toBuyerId));
  if (!to || to.role !== 'buyer' || !to.active || String(to.villageId) !== String(f.villageId) || String(to._id) === String(f.buyerId)) throw new HttpError(400, 'Choose another buyer of the same village');
  const r = await newRequest(req.user, f, { type: 'transfer', toBuyerId: to._id, note: clean(req.body.note).slice(0, 300) });
  res.status(201).json({ id: String(r._id) });
}));

// ---------- requests (dropout / transfer) ----------
async function requestOut(r) {
  const [f, from, to, by] = await Promise.all([Farmer.findById(r.farmerId), User.findById(r.fromBuyerId), r.toBuyerId && User.findById(r.toBuyerId), User.findById(r.requestedBy)]);
  const v = f && (await Village.findById(f.villageId));
  return {
    id: String(r._id), type: r.type, status: r.status, reason: r.reason, note: r.note, createdAt: r.createdAt, decidedAt: r.decidedAt, decisionNote: r.decisionNote,
    farmer: f && { id: String(f._id), name: f.name, nameTe: te(f), pdNumber: f.pdNumber }, village: v && { name: v.name, nameTe: te(v) },
    from: from && { id: String(from._id), name: from.name, nameTe: te(from) }, to: to && { id: String(to._id), name: to.name, nameTe: te(to) }, by: by && by.name,
  };
}
app.get('/api/requests', ah(async (req, res) => {
  const q = { ...S.scopeOf(req.user) };
  if (req.user.role === 'buyer') q.$or = [{ fromBuyerId: req.user._id }, { toBuyerId: req.user._id }];
  q.status = req.query.status === 'done' ? { $ne: 'pending' } : 'pending';
  if (['dropout', 'transfer'].includes(req.query.type)) q.type = req.query.type;
  const list = await Request.find(q).sort({ createdAt: -1 }).limit(200);
  res.json(await Promise.all(list.map(requestOut)));
}));

app.post('/api/requests/:id/decide', need('bcc_head', 'unit_head', 'superadmin'), ah(async (req, res) => {
  const r0 = await Request.findById(oid(req.params.id));
  if (!r0 || !S.inScope(req.user, r0)) throw new HttpError(404, 'Request not found');
  const approve = req.body.approve === true;
  // claim it first so two heads clicking together cannot both apply it
  const r = await Request.findOneAndUpdate({ _id: r0._id, status: 'pending' }, { $set: { status: approve ? 'approved' : 'rejected', decidedBy: req.user._id, decidedAt: new Date(), decisionNote: clean(req.body.note).slice(0, 300) } }, { returnDocument: 'after' });
  if (!r) throw new HttpError(409, 'This request was already decided');
  const f = await Farmer.findById(r.farmerId);
  if (f) {
    if (approve && r.type === 'dropout') { f.status = 'dropout'; f.statusAt = new Date(); f.dropout = { reason: r.reason, note: r.note, at: new Date() }; }
    if (approve && r.type === 'transfer') {
      const to = await User.findById(r.toBuyerId);
      if (!to || !to.active) { await Request.updateOne({ _id: r._id }, { $set: { status: 'rejected', decisionNote: 'New buyer is not active' } }); f.pending = 'none'; await f.save(); throw new HttpError(409, 'The new buyer is not active any more. Request closed.'); }
      f.buyerId = to._id; f.transfers = (f.transfers || 0) + 1;
    }
    f.pending = 'none';
    await f.save();
  }
  await audit(req.user, 'request.' + (approve ? 'approve' : 'reject'), String(r._id), r.type);
  res.json(await requestOut(r));
}));

app.delete('/api/requests/:id', need('buyer'), ah(async (req, res) => {
  const r = await Request.findOneAndUpdate({ _id: oid(req.params.id), status: 'pending', requestedBy: req.user._id }, { $set: { status: 'cancelled', decidedAt: new Date() } }, { returnDocument: 'after' });
  if (!r) throw new HttpError(404, 'Request not found');
  await Farmer.updateOne({ _id: r.farmerId }, { $set: { pending: 'none' } });
  res.json({ ok: true });
}));

// ---------- the tree: one call per screen of the drill-down (all units -> unit -> BCC -> village) ----------
const ref = (type, d) => ({ type, id: String(d._id), name: d.name, nameTe: te(d), code: d.code });
const byCode = (a, b) => (Number(a.code) - Number(b.code)) || a.name.localeCompare(b.name);
app.get('/api/node', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const type = clean(req.query.type) || 'root';
  const U = req.user, role = U.role;
  let self, path = [], match = {}, kids = [], kidType = null, kidKey = null, userQ = {}, subOf = () => ({}), employeeRole = null, stats = {};
  if (type === 'root') {
    if (role !== 'superadmin') throw new HttpError(403, 'You are not allowed to do this');
    const units = await Unit.find();
    const [bccN, vilN, buyN] = await Promise.all([S.groupCount(Bcc, {}, 'unitId'), S.groupCount(Village, {}, 'unitId'), S.groupCount(User, { role: 'buyer', active: true }, 'unitId')]);
    kids = units.sort(byCode); kidType = 'unit'; kidKey = 'unitId';
    subOf = d => ({ bccs: bccN.get(String(d._id)) || 0, villages: vilN.get(String(d._id)) || 0, buyers: buyN.get(String(d._id)) || 0 });
    userQ = { role: { $in: ['unit_head', 'bcc_head', 'buyer'] } };
    stats = { units: units.length, bccs: await Bcc.countDocuments(), villages: await Village.countDocuments(), employees: await User.countDocuments({ role: { $ne: 'superadmin' }, active: true }) };
    self = { type: 'root', id: '', name: 'All units', nameTe: 'అన్ని యూనిట్లు', code: '' };
  } else if (type === 'unit') {
    if (role === 'bcc_head') throw new HttpError(403, 'You are not allowed to do this');
    const d = await Unit.findById(oid(req.query.id));
    if (!d || !S.inScope(U, { unitId: d._id })) throw new HttpError(404, 'Unit not found');
    const [vilN, buyN] = await Promise.all([S.groupCount(Village, { unitId: d._id }, 'bccId'), S.groupCount(User, { unitId: d._id, role: 'buyer', active: true }, 'bccId')]);
    kids = (await Bcc.find({ unitId: d._id })).sort(byCode); kidType = 'bcc'; kidKey = 'bccId'; match = { unitId: d._id };
    subOf = x => ({ villages: vilN.get(String(x._id)) || 0, buyers: buyN.get(String(x._id)) || 0 });
    userQ = { unitId: d._id, role: { $in: ['unit_head', 'bcc_head', 'buyer'] } }; employeeRole = 'unit_head';
    stats = { bccs: kids.length, villages: await Village.countDocuments({ unitId: d._id }), employees: await User.countDocuments({ unitId: d._id, active: true }) };
    self = ref('unit', d);
  } else if (type === 'bcc') {
    const d = await Bcc.findById(oid(req.query.id));
    if (!d || !S.inScope(U, { unitId: d.unitId, bccId: d._id })) throw new HttpError(404, 'BCC not found');
    const unit = await Unit.findById(d.unitId);
    path = [ref('unit', unit)];
    const buyN = await S.groupCount(User, { bccId: d._id, role: 'buyer', active: true }, 'villageId');
    kids = (await Village.find({ bccId: d._id })).sort(byCode); kidType = 'village'; kidKey = 'villageId'; match = { bccId: d._id };
    subOf = x => ({ buyers: buyN.get(String(x._id)) || 0 });
    userQ = { bccId: d._id, role: { $in: ['bcc_head', 'buyer'] } }; employeeRole = 'bcc_head';
    stats = { villages: kids.length, employees: await User.countDocuments({ bccId: d._id, active: true }) };
    self = ref('bcc', d);
  } else if (type === 'village') {
    const d = await Village.findById(oid(req.query.id));
    if (!d || !S.inScope(U, d)) throw new HttpError(404, 'Village not found');
    const [unit, bcc] = await Promise.all([Unit.findById(d.unitId), Bcc.findById(d.bccId)]);
    path = [ref('unit', unit), ref('bcc', bcc)];
    match = { villageId: d._id };
    userQ = { villageId: d._id, role: 'buyer' }; employeeRole = 'buyer';
    stats = { employees: await User.countDocuments({ villageId: d._id, role: 'buyer', active: true }) };
    self = { ...ref('village', d), prefix: d.prefix };
  } else throw new HttpError(400, 'Unknown type');

  const total = (await S.countBy(match, null)).get('all') || S.zero();
  const perKid = kidKey ? await S.countBy(match, kidKey) : new Map();
  const children = kids.map(d => ({ ...ref(kidType, d), prefix: d.prefix, counts: perKid.get(String(d._id)) || S.zero(), sub: subOf(d) }));
  const employees = await usersWithCounts(userQ, match);
  // a head sees his own unit/BCC page without the "add" buttons of the levels above him
  const can = {
    edit: type === 'unit' ? role === 'superadmin' : (type === 'bcc' ? role !== 'bcc_head' : type === 'village'),
    addChild: type === 'root' ? role === 'superadmin' : (type === 'unit' ? role !== 'bcc_head' : (type === 'bcc' ? true : false)),
    addEmployee: type === 'root' ? false : (type === 'unit' ? role === 'superadmin' : (type === 'bcc' ? role !== 'bcc_head' : true)),
  };
  res.json({ ...self, path, counts: total, stats, childType: kidType, children, employees, employeeRole, can });
}));

// live helper for the forms: type a name in English or Telugu, get both spellings
app.get('/api/translit', ah(async (req, res) => {
  const n = T.bothNames(clean(req.query.name).slice(0, 120), clean(req.query.nameTe).slice(0, 120));
  res.json(n);
}));

// ---------- reports ----------
async function buildSummary(user, query) {
  const match = { ...S.scopeOf(user) };
  if (user.role === 'buyer') match.buyerId = user._id;
  for (const k of ['unitId', 'bccId', 'villageId']) if (query[k]) match[k] = oid(query[k]);
  if (query.buyerId && user.role !== 'buyer') match.buyerId = oid(query.buyerId);
  let level = { superadmin: 'unitId', unit_head: 'bccId', bcc_head: 'villageId', buyer: null }[user.role];
  if (user.role !== 'buyer') {
    if (query.unitId) level = 'bccId';
    if (query.bccId) level = 'villageId';
    if (query.villageId) level = 'buyerId';
  }
  // group by (level, status, waiting-or-not); the small tally is done below in JS (works on every MongoDB)
  const g = await Farmer.aggregate([{ $match: match }, { $group: { _id: { k: level ? '$' + level : null, s: '$status', p: '$pending' }, n: { $sum: 1 } } }]);
  const gt = await Farmer.aggregate([{ $match: match }, { $group: { _id: level ? '$' + level : null, t: { $sum: '$transfers' } } }]);
  const tMap = new Map(gt.map(r => [r._id ? String(r._id) : 'all', r.t || 0]));
  const byKey = new Map();
  for (const r of g) {
    const key = r._id.k ? String(r._id.k) : 'all';
    const o = byKey.get(key) || { _id: r._id.k, total: 0, active: 0, inactive: 0, dropout: 0, waiting: 0, transferred: 0 };
    o.total += r.n; o[r._id.s] += r.n; if (r._id.p && r._id.p !== 'none') o.waiting += r.n;
    o.transferred = tMap.get(key) || 0;
    byKey.set(key, o);
  }
  const rows = [...byKey.values()];
  const Model = { unitId: Unit, bccId: Bcc, villageId: Village, buyerId: User }[level];
  const names = Model ? new Map((await Model.find({ _id: { $in: rows.map(r => r._id) } })).map(d => [String(d._id), d])) : new Map();
  const breakdown = rows.map(r => { const d = names.get(String(r._id)); return { id: r._id && String(r._id), name: d ? d.name : 'All', nameTe: d ? te(d) : '', code: d && d.code, total: r.total, active: r.active, inactive: r.inactive, dropout: r.dropout, waiting: r.waiting, transferred: r.transferred }; })
    .sort((a, b) => (a.code || '').localeCompare(b.code || '') || a.name.localeCompare(b.name));
  const totals = breakdown.reduce((t, r) => { for (const k of ['total', 'active', 'inactive', 'dropout', 'waiting', 'transferred']) t[k] += r[k]; return t; }, { total: 0, active: 0, inactive: 0, dropout: 0, waiting: 0, transferred: 0 });

  // the chosen year: who joined, who dropped out, how many transfers, month by month
  const year = Number(query.year) || C.istYear();
  const [from, to] = C.yearRange(year);
  const months = Array.from({ length: 12 }, () => ({ joined: 0, dropout: 0 }));
  const monthOf = d => new Date(new Date(d).getTime() + 5.5 * 3600 * 1000).getUTCMonth();
  const joined = await Farmer.find({ ...match, joinedAt: { $gte: from, $lt: to } }).select('joinedAt').lean();
  joined.forEach(j => months[monthOf(j.joinedAt)].joined++);
  const dropped = await Farmer.find({ ...match, 'dropout.at': { $gte: from, $lt: to } }).select('dropout.at').lean();
  dropped.forEach(j => months[monthOf(j.dropout.at)].dropout++);
  const rq = { ...S.scopeOf(user), type: 'transfer', status: 'approved', decidedAt: { $gte: from, $lt: to } };
  ['unitId', 'bccId', 'villageId'].forEach(k => { if (query[k]) rq[k] = oid(query[k]); });
  if (user.role === 'buyer') rq.$or = [{ fromBuyerId: user._id }, { toBuyerId: user._id }];
  const transfers = await Request.countDocuments(rq);
  const pendingReq = await Request.countDocuments({ ...S.scopeOf(user), status: 'pending', ...(user.role === 'buyer' ? { $or: [{ fromBuyerId: user._id }, { toBuyerId: user._id }] } : {}) });
  return { level, totals, breakdown, year: { year, joined: joined.length, dropout: dropped.length, transfers, months }, pendingRequests: pendingReq };
}
app.get('/api/reports/summary', ah(async (req, res) => res.json(await buildSummary(req.user, req.query))));

// Which unit / BCC / village / buyer an Excel download is about (for the heading on top of the sheet).
// Works upward: a buyer gives his village, a village gives its BCC, a BCC gives its unit.
async function placeOf(req) {
  const q = req.query, u = req.user, p = {};
  const same = (a, b) => String(a) === String(b);
  // only show a name the caller is allowed to see
  const mine = (d, kind) => {
    const id = { unit: d.unitId, bcc: d.bccId, village: d.villageId };
    id[kind] = d._id;
    if (u.role === 'superadmin') return true;
    if (u.role === 'unit_head') return same(id.unit, u.unitId);
    if (u.role === 'bcc_head') return kind === 'unit' ? same(id.unit, u.unitId) : same(id.bcc, u.bccId);
    return kind === 'unit' || kind === 'bcc' || same(id.village, u.villageId);
  };
  const get = async (Model, id, kind) => { if (!id) return null; const d = await Model.findById(oid(id)); return d && mine(d, kind) ? d : null; };
  if (q.buyerId) p.buyer = await get(User, q.buyerId, 'buyer');
  p.village = await get(Village, q.villageId || (p.buyer && p.buyer.villageId) || (u.role === 'buyer' ? u.villageId : null), 'village');
  p.bcc = await get(Bcc, q.bccId || (p.village && p.village.bccId) || (['bcc_head', 'buyer'].includes(u.role) ? u.bccId : null), 'bcc');
  p.unit = await get(Unit, q.unitId || (p.bcc && p.bcc.unitId) || (u.role !== 'superadmin' ? u.unitId : null), 'unit');
  return p;
}

app.get('/api/reports/export', need('superadmin', 'unit_head', 'bcc_head'), ah(async (req, res) => {
  const q = farmerFilter(req);
  delete q.status; // every status gets its own sheet
  const uq = { ...S.scopeOf(req.user), role: { $in: Object.keys(RANK).filter(r => RANK[r] < RANK[req.user.role]) } };
  for (const k of ['unitId', 'bccId', 'villageId']) if (req.query[k]) uq[k] = oid(req.query[k]);
  const empMatch = { ...S.scopeOf(req.user) };
  for (const k of ['unitId', 'bccId', 'villageId']) if (req.query[k]) empMatch[k] = oid(req.query[k]);
  const [summary, employees] = await Promise.all([buildSummary(req.user, req.query), usersWithCounts(uq, empMatch)]);
  const place = await placeOf(req);
  const buf = await makeExcel({ query: q, summary, employees, place });
  // file name: the place that was chosen, e.g. Visakha-Dairy-kothrur-Village.xlsx (letters and digits only)
  let label = 'All';
  if (place.buyer) label = `${place.buyer.name}-Buyer`;
  else if (req.query.villageId && place.village) label = `${place.village.name}-Village`;
  else if (req.query.bccId && place.bcc) label = `${place.bcc.name}-BCC`;
  else if (req.query.unitId && place.unit) label = `${place.unit.name}-Unit`;
  const file = 'Visakha-Dairy-' + label.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.xlsx';
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').set('Content-Disposition', `attachment; filename="${file}"`).send(buf);
}));

app.use('/api', (_q, _r, next) => next(new HttpError(404, 'Not found')));
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Too big' });
  if (err && err.name === 'CastError') return res.status(400).json({ error: 'Invalid value' });
  if (err && err.code === 11000) return res.status(409).json({ error: 'This value is already used' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

module.exports = app;