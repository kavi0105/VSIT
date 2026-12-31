// Identifier helpers: detect model / part numbers in text and normalise them for matching.

const UNIT_RE = /^\d+(\.\d+)?\s?(mp|gb|tb|mb|hz|khz|ghz|w|wh|v|vdc|vac|va|kva|kw|mm|cm|m|y|yr|yrs|years?|pcs|ppm|dpi|"|inch|in|k|ah|mah|ch|port|ports|lm|nits?|ms|x|%)$/i;
const SPEC_TOKEN_RE = /^(ip\d\d|ik\d\d|h\.?26[45]\+?|wi-?fi\s?\d?e?|bt\s?\d(\.\d)?|usb-?[abc]?\d?(\.\d)?|cat\s?\d[ae]?|poe\+*|4g|5g|3g|lte|2k|3k|4k|8k|fhd|qhd|uhd|ddr\d|nvme|m\.2|rj45|rj11|1080p|720p|hdmi\d?|ax\d+|ac\d+|n\d00|win\s?\d+|w\d+|\d+c|\d+t)$/i;
const STOPWORDS = new Set(['STOCK', 'AVAILABLE', 'NO', 'YES', 'N/A', 'NA', 'MODEL', 'PICTURE', 'IMAGE', 'LIMITED', 'PRE', 'ORDER', 'FEW', 'PCS']);

function cleanToken(t) { return String(t || '').replace(/^[\s,;:|•●]+|[\s,;:|•●]+$/g, ''); }

function isIdToken(tok) {
  const t = cleanToken(tok);
  if (t.length < 3 || t.length > 40) return false;
  if (STOPWORDS.has(t.toUpperCase())) return false;
  if (UNIT_RE.test(t) || SPEC_TOKEN_RE.test(t)) return false;
  if (/^[\d.,]+$/.test(t)) return false;                 // a plain number
  if (/^\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4}$/.test(t)) return false; // a date
  if (/^\d{3}-\d{6}$/.test(t)) return true;               // Logitech style 910-001795
  if (!/\d/.test(t) || !/[A-Za-z]/.test(t)) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9\-_/.+()#]*$/.test(t)) return false;
  return t.length >= 4 || /^[A-Z]\d{2,}$/.test(t);
}

// True if a cell text looks like an identifier (one id token, optionally followed by a few short tokens)
function isIdLike(text) {
  const toks = String(text || '').trim().split(/\s+/);
  if (!toks[0] || toks.length > 4) return false;
  return isIdToken(toks[0]);
}

// Split "P3300DW Duplex" → { model:'P3300DW', rest:'Duplex' }; keeps "G7-810 Air2", "EA9010H-G4 3/1"
function splitModelCell(text) {
  const toks = String(text || '').trim().split(/\s+/);
  const model = [];
  let i = 0;
  for (; i < toks.length; i++) {
    const t = toks[i];
    if (i === 0 ? isIdToken(t) || /^[A-Z0-9][A-Za-z0-9\-]{2,}$/.test(t) : (/\d/.test(t) && t.length <= 8 && !UNIT_RE.test(t))) model.push(t);
    else break;
  }
  return { model: model.join(' '), rest: toks.slice(i).join(' ') };
}

// Find the most model-like token inside free text (e.g. "Ranger mini 3MP IPC-PS2MP-3R1").
function extractModelToken(text, brand) {
  const toks = String(text || '').replace(/([A-Za-z0-9])-\s+(?=[A-Za-z0-9])/g, '$1-').split(/[\s,|]+/).map(cleanToken).filter(Boolean);
  let best = null, bestScore = 0;
  toks.forEach((t, i) => {
    if (!isIdToken(t)) return;
    let score = t.length;
    if (/-/.test(t)) score += 6;
    if (/^[A-Z0-9\-/.()+]+$/.test(t)) score += 4;
    if (brand && i > 0 && toks[i - 1].toLowerCase() === String(brand).toLowerCase()) score += 5;
    if (/^\d/.test(t)) score -= 3;
    if (score > bestScore) { best = t; bestScore = score; }
  });
  return best;
}

function normalizeKey(s) {
  return String(s || '')
    .toUpperCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9\-/.+()#_]/g, '')
    .replace(/^[-/.]+|[-/.]+$/g, '');
}

// Looser key used only to *suggest* possible duplicates (never to merge automatically).
function looseKey(s) {
  return normalizeKey(s).replace(/\(.*?\)/g, '').replace(/[-/._()#+]/g, '');
}

module.exports = { isIdToken, isIdLike, splitModelCell, extractModelToken, normalizeKey, looseKey };
