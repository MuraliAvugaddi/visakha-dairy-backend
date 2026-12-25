// excel.js — the Excel download. One workbook, many sheets:
//   All farmers · Active · Inactive · Dropout · Summary · Employees
// Every farmer sheet starts with a heading: the unit, BCC, village and buyer that were chosen.
const ExcelJS = require('exceljs');
const M = require('./models');
const C = require('./core');
const { te } = require('./service');

const BLUE = 'FF1E3CB4';
const ROLE = { unit_head: 'Unit head', bcc_head: 'BCC head', buyer: 'Village buyer', superadmin: 'Super admin' };

// farmer sheets: 4 title rows on top (name of the place), then the blue column-header row
const TOP = 4, HEAD = TOP + 1;

function styleHead(ws, at = 1) {
  const r = ws.getRow(at);
  r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLUE } };
  r.alignment = { vertical: 'middle', wrapText: true };
  r.height = 22;
  ws.views = [{ state: 'frozen', ySplit: at }];
  ws.autoFilter = { from: { row: at, column: 1 }, to: { row: at, column: ws.columns.length } };
}

const nameCode = d => (d ? `${d.name}${d.code ? ' (' + d.code + ')' : ''}` : '');
const today = () => { const d = new Date(Date.now() + 5.5 * 3600 * 1000); return [d.getUTCDate(), d.getUTCMonth() + 1, d.getUTCFullYear()].map(n => String(n).padStart(2, '0')).join('-'); };

// the heading on top of a farmer sheet:
//   Visakha Dairy · Farmers list (Active)
//   Unit: Narsipatanam (6)  ·  BCC: thadava (7)  ·  Village: kothrur (200)  ·  Buyer: ramana
//   Downloaded: 25-12-2026  ·  Farmers: 2
function farmerSheet(wb, title, place) {
  const ws = wb.addWorksheet(title);
  ws.columns = FARMER_COLS.map(c => ({ key: c.key, width: c.width })); // no header yet: it goes on row HEAD
  const where = [['Unit', place.unit], ['BCC', place.bcc], ['Village', place.village], ['Buyer', place.buyer]]
    .filter(([, d]) => d).map(([k, d]) => `${k}: ${k === 'Buyer' ? d.name : nameCode(d)}`).join('   ·   ');
  const last = FARMER_COLS.length;
  [[`Visakha Dairy · ${title === 'All farmers' ? 'Farmers list' : 'Farmers list (' + title + ')'}`, 16], [where || 'All units', 13], ['', 11]].forEach(([text, size], i) => {
    ws.mergeCells(i + 1, 1, i + 1, last);
    const c = ws.getCell(i + 1, 1);
    c.value = text;
    c.font = { bold: true, size, color: { argb: i === 2 ? 'FF555555' : BLUE } };
  });
  ws.getRow(1).height = 24;
  ws.getRow(HEAD).values = FARMER_COLS.map(c => c.header);
  styleHead(ws, HEAD);
  return ws;
}

const FARMER_COLS = [
  { header: 'S.No', key: 'sno', width: 7 }, { header: 'PD number', key: 'pd', width: 15 }, { header: 'Farmer name', key: 'name', width: 26 }, { header: 'రైతు పేరు', key: 'nameTe', width: 26 },
  { header: 'Age', key: 'age', width: 6 }, { header: 'Mobile', key: 'mobile', width: 13 }, { header: 'Aadhaar (masked)', key: 'aad', width: 17 },
  { header: 'Status', key: 'status', width: 10 }, { header: 'Date of birth', key: 'dob', width: 13 }, { header: 'Wife / Husband', key: 'spouse', width: 22 }, { header: 'Wife / Husband age', key: 'spouseAge', width: 10 }, { header: 'Children', key: 'kids', width: 9 }, { header: 'Children (name, age)', key: 'kidList', width: 30 },
  { header: 'Village', key: 'village', width: 20 }, { header: 'BCC', key: 'bcc', width: 18 }, { header: 'Unit', key: 'unit', width: 18 },
  { header: 'Buyer (employee)', key: 'buyer', width: 20 }, { header: 'Joined', key: 'joined', width: 12 }, { header: 'Transfers', key: 'transfers', width: 9 },
  { header: 'Dropout reason', key: 'reason', width: 16 }, { header: 'Address', key: 'address', width: 28 },
];

// query: a mongo filter for the farmers (status is ignored: every status gets its own sheet)
// place: { unit, bcc, village, buyer } — what was chosen, printed on top of every farmer sheet
async function makeExcel({ query, summary, employees, place = {} }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Visakha Dairy';

  // farmer sheets FIRST, so the file opens on the farmer names
  const sheets = {
    all: farmerSheet(wb, 'All farmers', place), active: farmerSheet(wb, 'Active', place), inactive: farmerSheet(wb, 'Inactive', place), dropout: farmerSheet(wb, 'Dropout', place),
  };

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Name', key: 'name', width: 28 }, { header: 'పేరు', key: 'nameTe', width: 28 }, { header: 'Code', key: 'code', width: 8 }, { header: 'Total farmers', key: 'total', width: 14 }, { header: 'Active', key: 'active', width: 10 }, { header: 'Inactive', key: 'inactive', width: 10 }, { header: 'Dropout', key: 'dropout', width: 10 }, { header: 'Transferred (ever)', key: 'transferred', width: 18 }];
  summary.breakdown.forEach(r => s.addRow(r));
  const t = s.addRow({ name: 'TOTAL', ...summary.totals }); t.font = { bold: true };
  styleHead(s);


  const [units, bccs, villages, users] = await Promise.all([M.Unit.find(), M.Bcc.find(), M.Village.find(), M.User.find({ role: 'buyer' })]);
  const map = l => new Map(l.map(d => [String(d._id), d]));
  const U = map(units), B = map(bccs), V = map(villages), Y = map(users);
  const nm = (m, id) => (m.get(String(id)) || {}).name || '';
  const sn = { all: 0, active: 0, inactive: 0, dropout: 0 };
  for await (const f of M.Farmer.find(query).sort({ pdNumber: 1 }).lean().cursor()) {
    const row = {
      pd: f.pdNumber, dob: f.dob ? new Date(f.dob).toISOString().slice(0, 10) : '', spouseAge: f.spouse && f.spouse.age != null ? f.spouse.age : '',
      kidList: (f.children || []).map(c => c.name + (c.age != null ? ' (' + c.age + ')' : '')).join(', '), name: f.name, nameTe: te(f), age: f.age, mobile: f.mobile, aad: C.maskAadhaar(f.aadhaar), status: f.status,
      spouse: f.spouse && f.spouse.name ? f.spouse.name : '', kids: (f.children || []).length,
      village: nm(V, f.villageId), bcc: nm(B, f.bccId), unit: nm(U, f.unitId), buyer: nm(Y, f.buyerId),
      joined: f.joinedAt ? new Date(f.joinedAt).toISOString().slice(0, 10) : '', transfers: f.transfers || 0, reason: f.dropout && f.dropout.reason, address: f.address,
    };
    sheets.all.addRow({ ...row, sno: ++sn.all });
    if (sheets[f.status]) sheets[f.status].addRow({ ...row, sno: ++sn[f.status] });
  }
  for (const [k, ws] of Object.entries(sheets)) {
    ws.getCell(3, 1).value = `Downloaded: ${today()}   ·   Farmers: ${sn[k]}` + (k === 'all' ? `   (Active ${sn.active} · Inactive ${sn.inactive} · Dropout ${sn.dropout})` : '');
    if (!sn[k]) ws.addRow({ name: 'No farmers' });
  }

  const es = wb.addWorksheet('Employees');
  es.columns = [
    { header: 'Name', key: 'name', width: 24 }, { header: 'పేరు', key: 'nameTe', width: 24 }, { header: 'Role', key: 'role', width: 14 }, { header: 'Username', key: 'username', width: 16 },
    { header: 'Mobile', key: 'mobile', width: 13 }, { header: 'Unit', key: 'unit', width: 18 }, { header: 'BCC', key: 'bcc', width: 18 }, { header: 'Village', key: 'village', width: 18 },
    { header: 'Login active', key: 'on', width: 11 }, { header: 'Farmers', key: 'total', width: 9 }, { header: 'Active', key: 'active', width: 9 }, { header: 'Inactive', key: 'inactive', width: 9 }, { header: 'Dropout', key: 'dropout', width: 9 },
  ];
  for (const e of employees || []) {
    es.addRow({
      name: e.name, nameTe: e.nameTe, role: ROLE[e.role] || e.role, username: e.username, mobile: e.mobile,
      unit: e.unit ? e.unit.name : '', bcc: e.bcc ? e.bcc.name : '', village: e.village ? e.village.name : '', on: e.active ? 'Yes' : 'No',
      total: e.counts.total, active: e.counts.active, inactive: e.counts.inactive, dropout: e.counts.dropout,
    });
  }
  styleHead(es);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
module.exports = { makeExcel };