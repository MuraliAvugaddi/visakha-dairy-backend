// models.js — the MongoDB collections.
// Hierarchy:  Unit -> Bcc (sub unit) -> Village -> Farmer        Users sit on one level of it.
const mongoose = require('mongoose');
const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;

const Unit = mongoose.model('Unit', new Schema({
  name: { type: String, required: true },
  nameTe: { type: String, default: '' },
  code: { type: String, required: true, unique: true },   // e.g. "8"
}, { timestamps: true }));

const Bcc = mongoose.model('Bcc', new Schema({
  unitId: { type: ObjectId, required: true, index: true },
  name: { type: String, required: true },
  nameTe: { type: String, default: '' },
  code: { type: String, required: true },                 // e.g. "700"  (unique inside its unit)
}, { timestamps: true }));

const Village = mongoose.model('Village', new Schema({
  unitId: { type: ObjectId, required: true, index: true },
  bccId: { type: ObjectId, required: true, index: true },
  name: { type: String, required: true },
  nameTe: { type: String, default: '' },
  code: { type: String, required: true },                 // e.g. "60"  (unique inside its BCC)
  prefix: { type: String, required: true, unique: true }, // unit+bcc+village code, e.g. "870060"
}, { timestamps: true }));

const User = mongoose.model('User', new Schema({
  username: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  nameTe: { type: String, default: '' },
  age: Number,
  mobile: { type: String, default: '' },
  role: { type: String, enum: ['superadmin', 'unit_head', 'bcc_head', 'buyer'], required: true },
  unitId: ObjectId, bccId: ObjectId, villageId: ObjectId,
  active: { type: Boolean, default: true },
  salt: String, hash: String,
  createdBy: ObjectId,
}, { timestamps: true }));

const Farmer = mongoose.model('Farmer', new Schema({
  pdNumber: { type: String, required: true, unique: true },  // "PD" + prefix + 3 digit serial
  serial: { type: Number, required: true },
  unitId: { type: ObjectId, required: true, index: true },
  bccId: { type: ObjectId, required: true, index: true },
  villageId: { type: ObjectId, required: true, index: true },
  buyerId: { type: ObjectId, required: true, index: true },
  name: { type: String, required: true },
  nameTe: { type: String, default: '' },
  age: Number,
  dob: Date,
  mobile: { type: String, default: '' },
  aadhaar: { type: String, default: '' },
  address: { type: String, default: '' },
  spouse: { name: { type: String, default: '' }, nameTe: { type: String, default: '' }, age: Number, aadhaar: { type: String, default: '' }, address: { type: String, default: '' } },
  children: [{ _id: false, name: String, age: Number }],
  photoId: ObjectId,
  status: { type: String, enum: ['active', 'inactive', 'dropout'], default: 'active', index: true },
  statusAt: Date,
  dropout: { reason: String, note: String, at: Date },
  pending: { type: String, enum: ['none', 'dropout', 'transfer'], default: 'none' },
  transfers: { type: Number, default: 0 },
  joinedAt: { type: Date, default: Date.now },
  createdBy: ObjectId,
}, { timestamps: true }));

const Photo = mongoose.model('Photo', new Schema({
  farmerId: { type: ObjectId, index: true },
  type: String,
  data: Buffer,
}, { timestamps: true }));

// one counter per village gives the next farmer number (never reused, never repeated)
const Counter = mongoose.model('Counter', new Schema({
  _id: String, n: { type: Number, default: 0 },
}));

const Request = mongoose.model('Request', new Schema({
  type: { type: String, enum: ['dropout', 'transfer'], required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending', index: true },
  farmerId: { type: ObjectId, required: true, index: true },
  unitId: ObjectId, bccId: { type: ObjectId, index: true }, villageId: ObjectId,
  fromBuyerId: ObjectId, toBuyerId: ObjectId,
  reason: String, note: String,
  requestedBy: ObjectId, decidedBy: ObjectId, decidedAt: Date, decisionNote: String,
}, { timestamps: true }));

const Audit = mongoose.model('Audit', new Schema({
  userId: ObjectId, action: String, target: String, detail: String,
}, { timestamps: true }));

module.exports = { Unit, Bcc, Village, User, Farmer, Photo, Counter, Request, Audit };
