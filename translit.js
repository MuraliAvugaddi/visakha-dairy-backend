// translit.js — English <-> Telugu spelling of NAMES (people, villages, units).
// Rule based, so it works offline and gives the same answer every time. It is a good first guess, not a dictionary of
// every name: the app always lets the person correct the Telugu / English spelling by hand.
const VIR = '\u0C4D';
const TELUGU_RX = /[\u0C00-\u0C7F]/;
const hasTelugu = s => TELUGU_RX.test(String(s || ''));

// ---------- English -> Telugu ----------
const WORDS = {
  rao: 'రావు', reddy: 'రెడ్డి', naidu: 'నాయుడు', raju: 'రాజు', rama: 'రామ', ramu: 'రాము', ramana: 'రమణ', ramesh: 'రమేష్', ram: 'రామ్',
  krishna: 'కృష్ణ', venkata: 'వెంకట', venkat: 'వెంకట్', venkatesh: 'వెంకటేష్', venkateswara: 'వెంకటేశ్వర', lakshmi: 'లక్ష్మి', laxmi: 'లక్ష్మి',
  lakshman: 'లక్ష్మణ్', lakman: 'లక్ష్మణ్', laxman: 'లక్ష్మణ్', lakshmana: 'లక్ష్మణ', suresh: 'సురేష్', satya: 'సత్య', sathya: 'సత్య',
  satyanarayana: 'సత్యనారాయణ', narayana: 'నారాయణ', srinivas: 'శ్రీనివాస్', srinivasa: 'శ్రీనివాస', srinivasarao: 'శ్రీనివాసరావు', sri: 'శ్రీ',
  sita: 'సీత', seeta: 'సీత', siva: 'శివ', shiva: 'శివ', rajesh: 'రాజేష్', ravi: 'రవి', kumar: 'కుమార్', kumari: 'కుమారి', devi: 'దేవి',
  prasad: 'ప్రసాద్', chandra: 'చంద్ర', mohan: 'మోహన్', gopal: 'గోపాల్', gopi: 'గోపి', murali: 'మురళి', murthy: 'మూర్తి', moorthy: 'మూర్తి',
  naresh: 'నరేష్', kiran: 'కిరణ్', anil: 'అనిల్', sunil: 'సునీల్', vijay: 'విజయ్', ganesh: 'గణేష్', rajeswari: 'రాజేశ్వరి', saraswati: 'సరస్వతి',
  padma: 'పద్మ', mahalakshmi: 'మహాలక్ష్మి', anjali: 'అంజలి', naga: 'నాగ', nageswara: 'నాగేశ్వర', nageswararao: 'నాగేశ్వరరావు', durga: 'దుర్గ',
  appalaraju: 'అప్పలరాజు', appala: 'అప్పల', apparao: 'అప్పారావు', appalanaidu: 'అప్పలనాయుడు', teja: 'తేజ', tirupati: 'తిరుపతి', anjaneyulu: 'ఆంజనేయులు',
  subbarao: 'సుబ్బారావు', subba: 'సుబ్బ', chinna: 'చిన్న', pedda: 'పెద్ద', swamy: 'స్వామి', swami: 'స్వామి', babu: 'బాబు', rani: 'రాణి', rama_: 'రామ',
  sai: 'సాయి', hari: 'హరి', mahesh: 'మహేష్', dinesh: 'దినేష్', ramakrishna: 'రామకృష్ణ', govinda: 'గోవింద', gowri: 'గౌరి', gauri: 'గౌరి', bhavani: 'భవాని',
  jyothi: 'జ్యోతి', jyoti: 'జ్యోతి', sunitha: 'సునీత', sunita: 'సునీత', anitha: 'అనిత', anita: 'అనిత', kavitha: 'కవిత', kavita: 'కవిత', rajya: 'రాజ్య',
  visakhapatnam: 'విశాఖపట్నం', vishakhapatnam: 'విశాఖపట్నం', vizag: 'విశాఖ', visakha: 'విశాఖ', vishakha: 'విశాఖ', narsipatnam: 'నర్సీపట్నం',
  nathavaram: 'నాతవరం', anakapalli: 'అనకాపల్లి', anakapalle: 'అనకాపల్లి', kotturu: 'కొత్తూరు', kothuru: 'కొత్తూరు', kotthuru: 'కొత్తూరు', kothapalli: 'కొత్తపల్లి',
  dairy: 'డెయిరీ', unit: 'యూనిట్', bcc: 'బీసీసీ', village: 'గ్రామం', milk: 'మిల్క్', ch: 'సీహెచ్', 'karora': 'కరోరా',
  gajuwaka: 'గాజువాక', bheemili: 'భీమిలి', bhimili: 'భీమిలి', paderu: 'పాడేరు', araku: 'అరకు', chodavaram: 'చోడవరం', madugula: 'మాడుగుల',
  yelamanchili: 'ఎలమంచిలి', payakaraopeta: 'పాయకరావుపేట', kasimkota: 'కశింకోట', rolugunta: 'రోలుగుంట', golugonda: 'గొలుగొండ', makavarapalem: 'మాకవరపాలెం',
};
const SUFFIX = [['palem', 'పాలెం'], ['puram', 'పురం'], ['peta', 'పేట'], ['pet', 'పేట'], ['nagar', 'నగర్'], ['palli', 'పల్లి'], ['pally', 'పల్లి'], ['palle', 'పల్లె'],
  ['gudem', 'గూడెం'], ['konda', 'కొండ'], ['varam', 'వరం'], ['patnam', 'పట్నం'], ['pur', 'పూర్'], ['abad', 'బాద్'], ['wada', 'వాడ'], ['vada', 'వాడ'], ['guda', 'గూడ']];

const C2 = { chh: 'ఛ', ksh: 'క్ష', kh: 'ఖ', gh: 'ఘ', ch: 'చ', jh: 'ఝ', th: 'త', dh: 'ధ', ph: 'ఫ', bh: 'భ', sh: 'ష' };
const C1 = { k: 'క', g: 'గ', c: 'క', j: 'జ', t: 'ట', d: 'డ', n: 'న', p: 'ప', b: 'బ', m: 'మ', y: 'య', r: 'ర', l: 'ల', v: 'వ', w: 'వ', s: 'స', h: 'హ', f: 'ఫ', z: 'జ', q: 'క', x: 'క్స' };
const V_IND = { a: 'అ', aa: 'ఆ', i: 'ఇ', ii: 'ఈ', u: 'ఉ', uu: 'ఊ', e: 'ఎ', E: 'ఏ', ai: 'ఐ', o: 'ఒ', O: 'ఓ', au: 'ఔ' };
const V_MAT = { a: '', aa: 'ా', i: 'ి', ii: 'ీ', u: 'ు', uu: 'ూ', e: 'ె', E: 'ే', ai: 'ై', o: 'ొ', O: 'ో', au: 'ౌ' };
const STOPS = new Set(['k', 'g', 'c', 'j', 't', 'd', 'p', 'b', 'kh', 'gh', 'ch', 'jh', 'th', 'dh', 'ph', 'bh', 'chh', 'sh', 's', 'ksh', 'f']);

function tokens(w) {
  const out = [];
  let i = 0;
  while (i < w.length) {
    const t3 = w.slice(i, i + 3), t2 = w.slice(i, i + 2), t1 = w[i];
    if (C2[t3]) { out.push({ c: t3 }); i += 3; continue; }
    if (C2[t2]) { out.push({ c: t2 }); i += 2; continue; }
    if (t2 === 'ee') { out.push({ v: 'ii' }); i += 2; continue; }
    if (t2 === 'oo') { out.push({ v: 'uu' }); i += 2; continue; }
    if (['aa', 'ai', 'au', 'ii', 'uu'].includes(t2)) { out.push({ v: t2 }); i += 2; continue; }
    if ('aeiou'.includes(t1)) { out.push({ v: t1 }); i++; continue; }
    if (C1[t1]) { out.push({ c: t1 }); i++; continue; }
    out.push({ x: t1 }); i++;
  }
  return out;
}
const cons = c => C2[c] || C1[c];

function wordEnTe(word) {
  const w = word.toLowerCase();
  if (WORDS[w]) return WORDS[w];
  for (const [suf, te] of SUFFIX) {
    if (w.length > suf.length + 1 && w.endsWith(suf)) return wordEnTe(w.slice(0, -suf.length)) + te;
  }
  let tk = tokens(w);
  // a word that ends in consonant + y (Reddy, Murthy) ends in the vowel "i"
  if (tk.length > 1 && tk[tk.length - 1].c === 'y' && tk[tk.length - 2].c) tk[tk.length - 1] = { v: 'i' };
  let out = '';
  for (let i = 0; i < tk.length; i++) {
    const t = tk[i], prev = tk[i - 1], next = tk[i + 1], next2 = tk[i + 2];
    if (t.x !== undefined) { out += t.x; continue; }
    if (t.v) {
      let v = t.v;
      if ((v === 'e' || v === 'o') && !(next && next.c && next2 && next2.c)) v = v === 'e' ? 'E' : 'O'; // open syllable: long e / o
      const afterCons = prev && prev.c;
      out += afterCons ? V_MAT[v] : V_IND[v];
      continue;
    }
    // consonant
    const prevIsVowel = prev && prev.v;
    if ((t.c === 'n' || t.c === 'm') && prevIsVowel && next && next.c && STOPS.has(next.c)) { out += 'ం'; continue; }
    out += cons(t.c);
    if (next && next.c) out += VIR; // cluster or double letter
    else if (!next) out += VIR; // consonant at the end of a word
  }
  return out;
}

function enToTe(text) {
  return String(text || '').replace(/[A-Za-z]+/g, wordEnTe);
}

// ---------- Telugu -> English ----------
const IND = { 'అ': 'a', 'ఆ': 'aa', 'ఇ': 'i', 'ఈ': 'ee', 'ఉ': 'u', 'ఊ': 'oo', 'ఋ': 'ru', 'ఎ': 'e', 'ఏ': 'e', 'ఐ': 'ai', 'ఒ': 'o', 'ఓ': 'o', 'ఔ': 'au' };
const MAT = { 'ా': 'a', 'ి': 'i', 'ీ': 'i', 'ు': 'u', 'ూ': 'u', 'ృ': 'ru', 'ె': 'e', 'ే': 'e', 'ై': 'ai', 'ొ': 'o', 'ో': 'o', 'ౌ': 'au' };
const CT = {
  'క': 'k', 'ఖ': 'kh', 'గ': 'g', 'ఘ': 'gh', 'ఙ': 'ng', 'చ': 'ch', 'ఛ': 'chh', 'జ': 'j', 'ఝ': 'jh', 'ఞ': 'ny', 'ట': 't', 'ఠ': 'th', 'డ': 'd', 'ఢ': 'dh', 'ణ': 'n',
  'త': 't', 'థ': 'th', 'ద': 'd', 'ధ': 'dh', 'న': 'n', 'ప': 'p', 'ఫ': 'ph', 'బ': 'b', 'భ': 'bh', 'మ': 'm', 'య': 'y', 'ర': 'r', 'ల': 'l', 'వ': 'v', 'శ': 'sh',
  'ష': 'sh', 'స': 's', 'హ': 'h', 'ళ': 'l', 'ఱ': 'r',
};
const REV = {};
for (const [en, te] of Object.entries(WORDS)) if (!REV[te] && /^[a-z]+$/.test(en)) REV[te] = en.charAt(0).toUpperCase() + en.slice(1);
REV['లక్ష్మణ్'] = 'Lakshman';
REV['శ్రీ'] = 'Sri';

function wordTeEn(w) {
  if (REV[w]) return REV[w];
  const chars = [...w];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i], next = chars[i + 1];
    if (IND[ch]) { out += IND[ch]; continue; }
    if (CT[ch]) {
      out += CT[ch];
      if (next === VIR) { i++; continue; } // joined with the next letter, no vowel
      if (next && MAT[next]) { out += MAT[next]; i++; continue; }
      out += 'a';
      continue;
    }
    if (ch === 'ం') { out += i === chars.length - 1 ? 'm' : 'n'; continue; }
    if (ch === 'ః') { out += 'h'; continue; }
    if (ch === 'ఁ') { out += 'n'; continue; }
    if (ch === VIR || ch === '\u200C' || ch === '\u200D') continue;
    out += ch;
  }
  return out.replace(/aa+$/, 'a');
}
function teToEn(text) {
  return String(text || '').replace(/[\u0C00-\u0C7F\u200C\u200D]+/g, m => {
    const s = wordTeEn(m);
    return s.charAt(0).toUpperCase() + s.slice(1);
  });
}
const cap = s => String(s || '').replace(/(^|\s)([a-z])/g, (_m, a, b) => a + b.toUpperCase());

// Takes whatever the person typed and returns { name (English), nameTe (Telugu) } with both filled in.
// The person may type English, Telugu, or both. A Telugu spelling that was typed by hand is never overwritten.
function bothNames(name, nameTe) {
  let en = String(name || '').trim(), te = String(nameTe || '').trim();
  if (hasTelugu(en)) { // Telugu typed in the English box
    const typed = en;
    if (!hasTelugu(te)) { en = te || teToEn(typed); te = typed; } else en = teToEn(typed);
  }
  if (te && !hasTelugu(te)) { if (!en) en = cap(te); te = enToTe(te); } // English typed in the Telugu box
  if (!te && en) te = enToTe(en);
  if (!en && te) en = teToEn(te);
  return { name: en, nameTe: te };
}

module.exports = { enToTe, teToEn, bothNames, hasTelugu };
