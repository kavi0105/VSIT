// Price-list metadata: supplier, price-list date, currency and brand context — taken from the file name
// and the document's title area. Nothing is invented: unknown values stay null and are flagged.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthIdx = s => MONTHS.findIndex(m => m.startsWith(String(s).toLowerCase().slice(0, 3)));

// Brand dictionary: canonical name → aliases (lower-case, matched as whole words)
const BRANDS = {
  'Lenovo': ['lenovo', 'thinkpad', 'thinkbook', 'ideapad', 'thinkvision', 'thinkcentre', 'ideacentre', 'legion'],
  'Dell': ['dell'], 'HP': ['hp', 'hewlett packard'], 'ASUS': ['asus'], 'Acer': ['acer'], 'MSI': ['msi'], 'Apple': ['apple', 'macbook'],
  'Hikvision': ['hikvision', 'hikivison', 'hikivision', 'hik vision'], 'HiLook': ['hilook'], 'Dahua': ['dahua', 'dh sri lanka'],
  'Imou': ['imou'], 'EZVIZ': ['ezviz'], 'TP-Link': ['tp-link', 'tp link', 'tplink'], 'Tenda': ['tenda'], 'Netis': ['netis'],
  'D-Link': ['d-link', 'dlink'], 'Cisco': ['cisco'], 'Ubiquiti': ['ubiquiti', 'unifi'], 'Mercusys': ['mercusys'],
  'A4tech': ['a4tech', 'a4 tech'], 'Bloody': ['bloody'], 'Logitech': ['logitech'], 'Microsoft': ['microsoft'],
  'Pantum': ['pantum'], 'Epson': ['epson'], 'Canon': ['canon'], 'Brother': ['brother'], 'Samsung': ['samsung'], 'LG': ['lg'],
  'AOC': ['aoc'], 'ViewSonic': ['viewsonic'], 'Philips': ['philips'], 'East': ['east ups', 'east'], 'APC': ['apc'],
  'Prolink': ['prolink'], 'O-Wire': ['o-wire', 'owire'], 'Seagate': ['seagate'], 'Western Digital': ['western digital', 'wd purple'],
  'Kingston': ['kingston'], 'Transcend': ['transcend'], 'SanDisk': ['sandisk'], 'Lexar': ['lexar'], 'ZKTeco': ['zkteco'], 'Quick Heal': ['quick heal', 'quickheal'],
};

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BRAND_RES = Object.entries(BRANDS).map(([name, aliases]) => ({ name, re: new RegExp(`(^|[^a-z0-9])(${aliases.map(escapeRe).join('|')})([^a-z0-9]|$)`, 'i') }));

function findBrands(text) {
  const t = String(text || '');
  return BRAND_RES.filter(b => b.re.test(t)).map(b => b.name);
}

// Model-number prefixes that identify a brand unambiguously
const MODEL_PREFIX_BRANDS = [
  [/^(DS|IDS|iDS|HK-DS)-/i, 'Hikvision'], [/^(DH|DHI)-/i, 'Dahua'], [/^THC-|^IPC-[BT]\d|^DVR-\d|^NVR-\d{3}/i, null],
  [/^DELL-/i, 'Dell'], [/^TL-|^EAP\d|^CPE\d|^ER\d{3}|^TD-W/i, 'TP-Link'], [/^EA\d{3}/i, 'East'], [/^910-\d{6}|^920-\d{6}|^981-\d{6}/, 'Logitech'],
];

function brandFromModel(model) {
  for (const [re, b] of MODEL_PREFIX_BRANDS) if (b && re.test(String(model || ''))) return b;
  return null;
}

function parseDate(text) {
  const t = String(text || '');
  let m;
  if ((m = t.match(/DATE (20\d{2})-(\d{2})-(\d{2})/))) return { date: `${m[1]}-${m[2]}-${m[3]}`, text: m[0].slice(5), confidence: 'stated' };
  if ((m = t.match(/(?<!\d)(20\d{2})[ ._-]?(\d{2})[ ._-]?(\d{2})(?!\d)/))) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return { date: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, text: m[0], confidence: 'stated' };
  }
  if ((m = t.match(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](20\d{2})(?!\d)/))) {
    let [a, b, y] = [+m[1], +m[2], +m[3]];
    // Sri Lankan documents use day.month.year; month/day only when the first number cannot be a month day pair
    let d = a, mo = b, confidence = 'stated';
    if (b > 12 && a <= 12) { d = b; mo = a; }
    else if (a <= 12 && b <= 12) confidence = 'assumed-day-month-order';
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return { date: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, text: m[0], confidence };
  }
  if ((m = t.match(new RegExp(`\\b(${MONTHS.map(x => x.slice(0, 3)).join('|')})[a-z]*\\.?\\s*[-,]?\\s*(20\\d{2})\\b`, 'i')))) {
    return { date: `${m[2]}-${String(monthIdx(m[1]) + 1).padStart(2, '0')}-01`, text: m[0], confidence: 'month-only' };
  }
  if ((m = t.match(new RegExp(`\\b(20\\d{2})\\s*[-,]?\\s*(${MONTHS.map(x => x.slice(0, 3)).join('|')})[a-z]*\\b`, 'i')))) {
    return { date: `${m[1]}-${String(monthIdx(m[2]) + 1).padStart(2, '0')}-01`, text: m[0], confidence: 'month-only' };
  }
  if ((m = t.match(new RegExp(`\\b(${MONTHS.join('|')}|nov|dec|oct|sept?|aug)\\b`, 'i')))) {
    return { date: null, text: m[0], month: monthIdx(m[1]) + 1, confidence: 'month-without-year' };
  }
  return null;
}

const COMPANY_RE = /\b(pvt|private|ltd|limited|plc|\(pvt\)|computers?|systems?|peripherals|distributor|holdings|technologies)\b/i;

function cleanCompany(line) {
  let s = String(line).replace(/price ?list\s*[-–:]?/ig, '').replace(/\b(official|product|authori[sz]ed( distributor)?( in sri lanka)?|dealer)\b/ig, ' ');
  for (const al of Object.values(BRANDS).flat()) s = s.replace(new RegExp(`(^|[^a-z0-9])${escapeRe(al)}(?=[^a-z0-9]|$)`, 'ig'), ' ');
  s = s.replace(/[|•–-]+\s*$/, '').replace(/\s+/g, ' ').trim();
  return s;
}

function titleCase(s) {
  return s.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\b(Pvt|Ltd|Plc|It)\b/g, w => ({ Pvt: '(Pvt)', Ltd: 'Ltd', Plc: 'PLC', It: 'IT' }[w])).replace(/\(\(Pvt\)\)/g, '(Pvt)').replace(/\(\(pvt\)\)/gi, '(Pvt)');
}

/**
 * @param fileName original file name
 * @param titleText text found above the first table header
 * @param settings  importer settings (supplierAliases: [{match, name}])
 */
function detectMeta(fileName, titleText, settings = {}) {
  const base = String(fileName).replace(/\.[a-z0-9]+$/i, '');
  const flags = [];
  // supplier
  let supplier = null, supplierSource = null;
  const aliases = settings.supplierAliases || [];
  const hay = `${base}\n${titleText}`.toLowerCase();
  for (const a of aliases) { if (a.match && hay.includes(String(a.match).toLowerCase())) { supplier = a.name; supplierSource = 'alias'; break; } }
  if (!supplier) {
    const lines = String(titleText).split('\n').map(l => l.replace(/^\[[^\]]*\]\s*/, '').trim()).filter(Boolean).slice(0, 25);
    const line = lines.find(l => COMPANY_RE.test(l) && l.length < 90 && !/(office|road|tel|hotline|fax|inquir|contacts?|www\.|@|reg #|colombo)/i.test(l));
    if (line) { const c = cleanCompany(line); if (c.length >= 3) { supplier = titleCase(c); supplierSource = 'document'; } }
  }
  if (!supplier) {
    const m = base.match(/^(.*?)\s*(?:-|–)?\s*(?:price ?list|price ?book|pricelist|dpp|price)\b/i);
    const cand = m ? cleanCompany(m[1]).replace(/[-–_]+/g, ' ').trim() : '';
    // a brand name in the file name is not a supplier
    if (cand.length >= 2 && !findBrands(cand).length && !/^(sri lanka|cctv|price)$/i.test(cand)) { supplier = titleCase(cand); supplierSource = 'file-name'; flags.push('supplier-from-file-name'); }
  }
  if (!supplier) { supplier = 'Unknown supplier'; supplierSource = null; flags.push('supplier-unknown'); }

  // date
  // messaging-app / screenshot names carry the date the file was received, not the price-list date
  const receivedName = /^(whatsapp image|img[_-]|screenshot|scan[_-]?\d|photo)/i.test(base);
  let d = (!receivedName && parseDate(base)) || parseDate(titleText) || (receivedName ? parseDate(base) : null);
  if (d && receivedName && parseDate(base) && d.text === parseDate(base).text) d = { ...d, confidence: 'file-received-date' };
  if (!d) flags.push('price-list-date-unknown');
  else if (d.confidence !== 'stated') flags.push(`price-list-date-${d.confidence}`);

  // currency
  let currency = 'LKR', currencySource = 'default';
  if (/\b(usd|us\$)\b|\$\s?\d/i.test(titleText)) { currency = 'USD'; currencySource = 'document'; flags.push('currency-not-lkr'); }
  else if (/\b(lkr|rs\.?)\b|රු/i.test(`${titleText}`)) currencySource = 'document';

  // brand context
  const fileBrands = findBrands(base);
  const titleBrands = findBrands(titleText);
  const brandContext = fileBrands[0] || titleBrands[0] || null;

  return {
    supplier, supplierSource,
    priceListDate: d ? d.date : null, priceListDateText: d ? d.text : null, priceListDateConfidence: d ? d.confidence : null,
    currency, currencySource, brandContext, brandsInFile: [...new Set([...fileBrands, ...titleBrands])], flags,
  };
}

module.exports = { detectMeta, findBrands, brandFromModel, parseDate, BRANDS };
