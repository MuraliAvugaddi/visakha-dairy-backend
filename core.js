// core.js — small helpers used everywhere.
const crypto = require('crypto');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---- passwords: salted scrypt (built into Node, no extra package) ----
function hashPassword(password, salt) { return crypto.scryptSync(password, salt, 32).toString('hex'); }
function newPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: hashPassword(password, salt) };
}
function checkPassword(password, user) {
  if (!user || !user.salt || !user.hash) return false;
  const a = Buffer.from(hashPassword(String(password || ''), user.salt), 'hex');
  const b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- small validators ----
const clean = v => (v === undefined || v === null ? '' : String(v).trim());
const digits = v => clean(v).replace(/\D/g, '');
function needText(v, label, max = 120) {
  const s = clean(v);
  if (!s) throw new HttpError(400, `${label} is required`);
  if (s.length > max) throw new HttpError(400, `${label} is too long`);
  return s;
}
function optNum(v, label, min, max) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label} must be between ${min} and ${max}`);
  return Math.round(n);
}
function needCode(v, label) {
  const s = clean(v);
  if (!/^[0-9]{1,4}$/.test(s)) throw new HttpError(400, `${label} must be 1 to 4 digits (numbers only)`);
  return s;
}
function mobile(v, required) {
  const s = digits(v).slice(-10);
  if (!s && !required) return '';
  if (!/^[6-9][0-9]{9}$/.test(s)) throw new HttpError(400, 'Mobile number must be 10 digits');
  return s;
}
function aadhaar(v, required, label = 'Aadhaar number') {
  const s = digits(v);
  if (!s && !required) return '';
  if (!/^[0-9]{12}$/.test(s)) throw new HttpError(400, `${label} must be 12 digits`);
  return s;
}
const maskAadhaar = a => (a ? 'XXXX XXXX ' + a.slice(-4) : '');

// ---- dates (India time) ----
const IST = 5.5 * 3600 * 1000;
function istYear(d = new Date()) { return new Date(d.getTime() + IST).getUTCFullYear(); }
function yearRange(y) { // start/end of a calendar year in India time, as real dates
  return [new Date(Date.UTC(y, 0, 1) - IST), new Date(Date.UTC(y + 1, 0, 1) - IST)];
}

const DROPOUT_REASONS = ['low_price', 'other_dairy', 'no_cattle', 'health', 'moved', 'deceased', 'other'];

module.exports = { HttpError, newPassword, checkPassword, clean, digits, needText, optNum, needCode, mobile, aadhaar, maskAadhaar, istYear, yearRange, DROPOUT_REASONS };
