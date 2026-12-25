// card.js — the "Sukhibhava card - Visakha Dairy" as a PDF, laid out like the old ID card: header with logo, big family photo,
// PD number + village, and a barcode along the bottom.
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const bwipjs = require('bwip-js');

const TE_REG = fs.readFileSync(path.join(__dirname, 'fonts/te-regular.woff'));
const TE_BOLD = fs.readFileSync(path.join(__dirname, 'fonts/te-bold.woff'));
const LOGO = path.join(__dirname, 'assets/logo.png');
const BLUE = '#1E3CB4', GREEN = '#1E9B4B', INK = '#14283A', MUTED = '#5B6B7A';
const TELUGU = /[\u0C00-\u0C7F\u200C\u200D]+/;

// Writes text that may mix Telugu and English: each piece uses the right font.
function put(doc, str, x, y, { size = 11, bold = false, color = INK, width } = {}) {
  const parts = String(str || '').split(/([\u0C00-\u0C7F\u200C\u200D]+)/).filter(Boolean);
  doc.fillColor(color).fontSize(size);
  if (!parts.length) return;
  parts.forEach((p, i) => {
    doc.font(TELUGU.test(p) ? (bold ? 'te-b' : 'te') : (bold ? 'Helvetica-Bold' : 'Helvetica'));
    const last = i === parts.length - 1;
    const opts = { continued: !last, lineBreak: false };
    if (i === 0) doc.text(p, x, y, opts); else doc.text(p, opts);
  });
}
function fit(doc, str, maxW, size, bold) {
  // shorten text that would run out of the box
  let s = String(str || '');
  const w = t => { let tot = 0; for (const p of t.split(/([\u0C00-\u0C7F\u200C\u200D]+)/).filter(Boolean)) { doc.font(TELUGU.test(p) ? (bold ? 'te-b' : 'te') : (bold ? 'Helvetica-Bold' : 'Helvetica')).fontSize(size); tot += doc.widthOfString(p); } return tot; };
  while (s.length > 1 && w(s) > maxW) s = s.slice(0, -1);
  return s === String(str || '') ? s : s.trimEnd() + '…';
}

async function makeCard(f, N, photo) {
  const village = N.villages.get(String(f.villageId));
  const W = 340.2, H = 246.6;
  const doc = new PDFDocument({ size: [W, H], margin: 0, info: { Title: 'Sukhibhava card - Visakha Dairy', Author: 'Visakha Dairy' } });
  doc.registerFont('te', TE_REG); doc.registerFont('te-b', TE_BOLD);
  // Some Telugu names (for example "ప్రియ") crash the font engine while it positions the marks (GPOS "abvm").
  // If that happens we lay the text out again without that one feature: the letters are still correct.
  for (const n of ['te', 'te-b']) {
    const fk = doc.font(n)._font.font;
    if (fk && !fk._safeLayout) {
      const orig = fk.layout.bind(fk);
      fk.layout = (str, feats, ...rest) => {
        try { return orig(str, feats, ...rest); }
        catch { const o = {}; (Array.isArray(feats) ? feats : []).forEach(k => { o[k] = true; }); return orig(str, Object.assign(o, { abvm: false, abvs: false }), ...rest); }
      };
      fk._safeLayout = true;
    }
  }
  doc.font('Helvetica');
  const chunks = []; doc.on('data', c => chunks.push(c));
  const done = new Promise(r => doc.on('end', () => r(Buffer.concat(chunks))));

  // green frame
  doc.roundedRect(5, 5, W - 10, H - 10, 5).lineWidth(2).stroke(GREEN);

  // header: logo + trust name (same words as the old card)
  const year = process.env.CARD_YEAR || (new Date().getFullYear() + '/' + String((new Date().getFullYear() + 1) % 100).padStart(2, '0'));
  if (fs.existsSync(LOGO)) { try { doc.image(LOGO, 13, 10, { fit: [36, 36] }); } catch {} }
  put(doc, 'Milk Producers & Employees Educational Health', 54, 14, { size: 9.3, bold: true, color: BLUE });
  put(doc, '& Medical Welfare Trust Service ID Card ' + year, 54, 27, { size: 9.3, bold: true, color: BLUE });
  doc.moveTo(14, 50).lineTo(W - 14, 50).lineWidth(2.5).stroke('#9CC3E6');

  // big family photo (the slate with the number stays visible: nothing is drawn on top)
  const px = 14, py = 56, pw = W - 28, ph = 124;
  doc.rect(px, py, pw, ph).fill('#E8F1FA');
  if (photo && photo.data) {
    try { doc.save(); doc.rect(px, py, pw, ph).clip(); doc.image(photo.data, px, py, { cover: [pw, ph], align: 'center', valign: 'center' }); doc.restore(); }
    catch { put(doc, 'Photo', px + pw / 2 - 14, py + ph / 2 - 5, { size: 10, color: MUTED }); }
  } else put(doc, 'Family photo', px + pw / 2 - 30, py + ph / 2 - 5, { size: 10, color: MUTED });

  // PD number (blue) and village (green label, blue name) only — no other text
  put(doc, f.pdNumber, 14, 188, { size: 16, bold: true, color: BLUE });
  const vname = village ? village.name : '';
  put(doc, 'Village:', 136, 192, { size: 9.5, bold: true, color: GREEN });
  put(doc, fit(doc, vname, 135, 9.5, true), 176, 192, { size: 9.5, bold: true, color: BLUE });

  // barcode (Code 128 of the PD number) along the bottom
  const png = await bwipjs.toBuffer({ bcid: 'code128', text: f.pdNumber, scale: 3, height: 12, includetext: false, paddingwidth: 0 });
  doc.image(png, 14, 212, { width: W - 28, height: 24 });
  doc.end();
  return done;
}
module.exports = { makeCard };
