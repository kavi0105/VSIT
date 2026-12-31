// Column-header semantics shared by the PDF/OCR layout parser and the Excel/CSV grid parser.
// A header label is classified into a role. Price columns also get a tier and a VAT flag,
// taken only from what the header itself says (VAT is never assumed).

const norm = s => String(s || '').replace(/\s+/g, ' ').trim();

// Columns that carry distributor-internal economics: never imported as prices.
const INTERNAL_RE = /\b(margin|discount|price ?gap|gap|fob|landing|costing|cost\b|rate\b|zpr\d?|cny|adjust)\b|折扣|备注|系数|成本/i;

function priceTier(l) {
  if (/\b(dpp|ddp|dealer|msdp|tier ?\d*|dp)\b/.test(l)) return 'dealer';
  if (/\b(vasp|reseller|resller|wholesale|w\/s)\b/.test(l)) return 'wholesale';
  if (/\b(mrp|msrp|map|srp|end ?user|retail)\b/.test(l)) return 'mrp';
  if (/\b(selling|offer|promo)\b/.test(l)) return 'selling';
  if (/\b[po]?rice\b|\bpric\b|\blkr\b|\brs\.?\b/.test(l) && /(price|rice|pric|lkr|rs)/.test(l)) return 'list'; // tolerant of OCR slips ("orice")
  return null;
}

function vatFlag(l) {
  if (/(without|excl\.?|exclusive|ex\.? ?vat|\+ ?vat|before vat|w\/o vat)/.test(l)) return 'excl';
  if (/(with ?vat|incl|inclusive|\(vat\)|vat\)|vat price|price vat|\bvat\b)/.test(l)) return 'incl';
  return 'unstated';
}

/**
 * Classify one header label.
 * Returns { role, label, tier?, vat?, key? }
 * roles: index | model | part | sku | name | namemodel | desc | image | brand | category | series
 *        | warranty | stock | price | vatamount | spec | ignore
 */
function classifyHeader(raw) {
  const label = norm(raw).replace(/[`´]+/g, '');
  const l = label.toLowerCase();
  if (!l) return { role: 'ignore', label };
  if (INTERNAL_RE.test(l)) return { role: 'ignore', label, internal: true };
  if (/^(#|s\/?n|sn|no\.?|sr\.? ?no\.?|item no\.?)$/.test(l)) return { role: 'index', label };
  if (/accessor/.test(l)) return { role: 'spec', label, key: label };
  if (/^(18% )?vat( amount)?( \(lkr\))?$/.test(l) && /18%|amount/.test(l)) return { role: 'vatamount', label };
  if (/^vat( \(lkr\))?$/.test(l)) return { role: 'price', label, tier: null, vat: 'incl' }; // tier from preceding price column
  if (/(picture|image|appearance|photo)/.test(l) && !/price/.test(l)) return { role: 'image', label };
  if (/(singer code|sap code|item code|product code|\bsku\b|^code)/.test(l)) return { role: 'sku', label };
  if (/(part ?(no|number|#)|p\/n|\bmtm\b)/.test(l)) return { role: 'part', label };
  if (/name ?& ?model/.test(l)) return { role: 'namemodel', label };
  if (/(model|basic product name)/.test(l) && !/price/.test(l)) return { role: 'model', label };
  if (/(product name|^name$|^item$|^items?\b|product$)/.test(l)) return { role: 'name', label };
  if (/(description|descripton|^desp$|^desc\.?$|features?|spec\b|specification|key feature|functions?)/.test(l) && !/price/.test(l)) return { role: 'desc', label };
  if (/^brand$/.test(l)) return { role: 'brand', label };
  if (/(offering level|classification|category|product type)/.test(l)) return { role: 'category', label };
  if (/^(sub ?series|series)$/.test(l)) return { role: 'series', label };
  if (/(warrant|warrenty|^w$)/.test(l)) return { role: 'warranty', label };
  if (/(stock|status|availab|qty)/.test(l) && !/price/.test(l)) return { role: 'stock', label };
  // "VAT Price", "Price with VAT", "(VAT)": no tier word of its own → inherits the preceding price column's tier
  if (/vat/.test(l) && !l.replace(/vat|[po]?rice|with|incl\.?|\(lkr\)|lkr|rs\.?|[()%\d]/g, '').trim()) return { role: 'price', label, tier: null, vat: vatFlag(l) };
  const tier = priceTier(l);
  if (tier) return { role: 'price', label, tier, vat: vatFlag(l) };
  return { role: 'spec', label, key: label };
}

// Words that only appear in header rows (used to score candidate header rows).
const HEADER_WORD_RE = /^(model( no| number)?|part ?(no|number)|mtm( no)?|description|descripton|picture|image|appearance|dpp|ddp|dealer|vasp|reseller|resller|mrp|msrp|msdp|price|warranty|stock|status|sku|item|series|features?|spec|name & model|singer code|basic product name|product name|product image|product picture|# ?|sn|tier 1 price|availablity|availability|functions|map|end ?user|retail|wholesale|selling|qty)\b/i;

function isHeaderWord(text) {
  const t = norm(text).toLowerCase();
  if (!t || t.length > 40) return false;
  return HEADER_WORD_RE.test(t) || /\b(dpp|ddp|vasp|mrp|msrp|msdp)\b/.test(t) || /^(price|vat|with vat|\(vat\))$/.test(t);
}

/**
 * Given ordered columns (left→right) with classification, resolve dependent semantics:
 *  - "VAT" columns inherit the tier of the nearest preceding price column
 *  - only the first column of a unique role keeps the role; extra ones become specs
 */
function resolveColumns(cols) {
  const seen = new Set();
  let lastTier = null;
  for (const c of cols) {
    const k = c.cls;
    if (k.role === 'price') {
      if (!k.tier) k.tier = lastTier || 'list';
      else lastTier = k.tier;
    }
    if (['model', 'part', 'sku', 'name', 'namemodel', 'image', 'brand', 'warranty', 'stock', 'index'].includes(k.role)) {
      if (seen.has(k.role)) { c.cls = { role: 'spec', label: k.label, key: k.label }; continue; }
      seen.add(k.role);
    }
  }
  return cols;
}

// Parse a price cell. Returns { value, vat } or null.
function parsePrice(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return raw > 0 ? { value: Math.round(raw * 100) / 100, vat: null } : null;
  let s = String(raw).trim();
  if (!s) return null;
  let vat = null;
  if (/\+\s*vat/i.test(s)) vat = 'excl';
  s = s.replace(/\+\s*vat/ig, '').replace(/(rs\.?|lkr|රු)/ig, '').replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const v = parseFloat(s);
  if (!(v > 0)) return null;
  return { value: Math.round(v * 100) / 100, vat };
}

module.exports = { classifyHeader, isHeaderWord, resolveColumns, parsePrice, norm };
