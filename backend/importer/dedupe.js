// Duplicate detection & merging.
//  - candidates sharing a part number merge; same brand+model merge unless their part numbers differ
//  - repeated rows of one file merge only when their prices agree (otherwise kept apart and flagged)
//  - near-identical model numbers (e.g. lens suffix) are only *flagged* as possible duplicates
//  - offers: identical offers collapse; per supplier the latest price list is active, older ones superseded;
//    differing prices from the same supplier & date are flagged as conflicts
const { looseKey, normalizeKey } = require('./ids');
const { slugify } = require('./normalize');

const CONF_RANK = { custom: 5, model: 4, text: 3, context: 2, fallback: 1 };
const BRAND_RANK = { column: 4, 'model-prefix': 3, text: 2, file: 1 };

// prices agree when every shared tier/VAT value is equal within rounding (PDF copies of a sheet are often rounded)
const near = (x, y) => Math.abs(x - y) <= Math.max(1, Math.abs(x) * 0.001);
function samePrices(a, b) {
  const ka = Object.keys(a || {}), kb = Object.keys(b || {});
  if (!ka.length && !kb.length) return true;
  let shared = 0;
  for (const t of ka) if (b[t]) for (const v of Object.keys(a[t])) if (b[t][v] !== undefined) { shared++; if (!near(a[t][v], b[t][v])) return false; }
  return shared > 0;
}

function mergeInto(t, s) {
  for (const k of s.matchKeys) if (!t.matchKeys.includes(k)) t.matchKeys.push(k);
  if (!t.partNumber && s.partNumber) t.partNumber = s.partNumber;
  if (!t.model && s.model) t.model = s.model;
  if (!t.sku && s.sku) t.sku = s.sku;
  for (const a of s.altIds) if (!t.altIds.includes(a)) t.altIds.push(a);
  if ((BRAND_RANK[s.brandSource] || 0) > (BRAND_RANK[t.brandSource] || 0)) { t.brand = s.brand; t.brandSource = s.brandSource; }
  const richness = c => c.features.length + c.specs.length * 2 + (c.name ? 3 : 0);
  if (richness(s) > richness(t)) { t.title = s.title; t.name = s.name; t.shortDescription = s.shortDescription; }
  for (const f of s.features) if (!t.features.includes(f)) t.features.push(f);
  // drop lines repeated inside a longer line (same text from two price lists)
  const low = t.features.map(f => f.toLowerCase());
  t.features = t.features.filter((f, i) => !low.some((g, j) => j !== i && g.length > low[i].length && g.includes(low[i])) && low.indexOf(low[i]) === i);
  for (const sp of s.specs) {
    const ex = t.specs.find(x => x.key.toLowerCase() === sp.key.toLowerCase());
    if (!ex) t.specs.push(sp);
    else if (ex.value !== sp.value && sp.key !== 'Warranty' && !(t.specConflicts || []).some(c => c.key === sp.key)) (t.specConflicts = t.specConflicts || []).push({ key: sp.key, values: [ex.value, sp.value] });
  }
  t.variant = { ...s.variant, ...t.variant };
  if ((CONF_RANK[s.categoryConfidence] || 0) > (CONF_RANK[t.categoryConfidence] || 0)) { t.cat = s.cat; t.subcategory = s.subcategory; t.categoryConfidence = s.categoryConfidence; }
  t.warranty = t.warranty || s.warranty;
  t.stockStatus = t.stockStatus || s.stockStatus;
  if (t.inStock === null) t.inStock = s.inStock;
  for (const im of s.images) if (!t.images.some(x => x.ref === im.ref)) t.images.push(im);
  t.offers.push(...s.offers);
  t.flags = [...new Set([...t.flags, ...s.flags])];
  t.sourceRefs.push(...s.sourceRefs);
  t.mergedCount = (t.mergedCount || 1) + (s.mergedCount || 1);
}

function mergeCandidates(cands) {
  const merged = [];
  const index = new Map(); // matchKey → merged candidates
  let duplicatesMerged = 0;
  for (const c of cands) {
    let target = null;
    const c0 = c.offers[0];
    for (const k of c.matchKeys) {
      const list = index.get(k);
      if (!list) continue;
      // prefer the earlier candidate whose prices agree (repeated rows / PDF + XLSX copies)
      const t = list.find(x => x.offers.some(o => samePrices(o.prices, c0.prices))) || list[0];
      // same model but different part numbers → variants, not duplicates
      if (k.startsWith('M:') && t.partNumber && c.partNumber && normalizeKey(t.partNumber) !== normalizeKey(c.partNumber)) {
        if (!c.flags.includes('same-model-different-part-number')) c.flags.push('same-model-different-part-number');
        if (!t.flags.includes('same-model-different-part-number')) t.flags.push('same-model-different-part-number');
        continue;
      }
      // repeated key inside one file with different prices → keep apart, flag
      const sameFile = t.offers.some(o => o.sourceFile === c.offers[0].sourceFile && o.sheet === c.offers[0].sheet);
      if (sameFile && !t.offers.some(o => o.sourceFile === c.offers[0].sourceFile && samePrices(o.prices, c.offers[0].prices))) {
        if (Object.keys(c.offers[0].prices).length) {
          c.flags.push('possible-duplicate-row-different-price');
          if (!t.flags.includes('possible-duplicate-row-different-price')) t.flags.push('possible-duplicate-row-different-price');
          continue;
        }
      }
      target = t; break;
    }
    if (target) { mergeInto(target, c); duplicatesMerged++; }
    else { merged.push(c); target = c; c.mergedCount = 1; }
    for (const k of target.matchKeys) { if (!index.has(k)) index.set(k, []); if (!index.get(k).includes(target)) index.get(k).push(target); }
  }
  // possible duplicates by loose key (never merged automatically)
  const loose = new Map();
  for (const m of merged) {
    const lk = m.model ? `${normalizeKey(m.brand)}:${looseKey(m.model)}` : null;
    if (!lk || lk.length < 6) continue;
    if (!loose.has(lk)) loose.set(lk, []);
    loose.get(lk).push(m);
  }
  for (const group of loose.values()) if (group.length > 1) {
    for (const m of group) {
      m.possibleDuplicates = group.filter(x => x !== m).map(x => x.model);
      if (!m.flags.includes('possible-duplicate')) m.flags.push('possible-duplicate');
    }
  }
  for (const m of merged) resolveOffers(m);
  return { merged, duplicatesMerged };
}

function offerDate(o) { return o.priceListDate || o.fileDate || null; }

function resolveOffers(p) {
  // collapse identical offers (e.g. the PDF and XLSX copy of one price list)
  // keep the more precise / more complete copy (e.g. the XLSX rather than the rounded PDF)
  const score = x => Object.values(x.prices).reduce((a, t) => a + Object.keys(t).length * 10 + Object.values(t).filter(v => !Number.isInteger(v)).length, 0);
  const uniq = [];
  for (const o of p.offers) {
    const i = uniq.findIndex(u => u.supplier === o.supplier && u.priceListDate === o.priceListDate && samePrices(u.prices, o.prices));
    if (i < 0) { uniq.push({ ...o }); continue; }
    const kept = uniq[i];
    const files = [...new Set([kept.sourceFile, ...(kept.alsoIn || []), o.sourceFile])];
    const winner = score(o) > score(kept) ? { ...o } : kept;
    winner.alsoIn = files.filter(f => f !== winner.sourceFile);
    uniq[i] = winner;
  }
  const bySupplier = new Map();
  for (const o of uniq) { if (!bySupplier.has(o.supplier)) bySupplier.set(o.supplier, []); bySupplier.get(o.supplier).push(o); }
  const conflicts = [];
  for (const [supplier, list] of bySupplier) {
    list.sort((a, b) => String(offerDate(b) || '').localeCompare(String(offerDate(a) || '')));
    const latestDate = offerDate(list[0]);
    list.forEach((o, i) => { o.status = offerDate(o) === latestDate ? 'active' : 'superseded'; });
    const active = list.filter(o => o.status === 'active' && Object.keys(o.prices).length);
    if (active.length > 1) {
      // same supplier, same date, different numbers
      for (const tier of ['dealer', 'wholesale', 'mrp', 'list', 'selling']) for (const vat of ['excl', 'incl', 'unstated']) {
        const vals = [...new Set(active.map(o => o.prices[tier] && o.prices[tier][vat]).filter(v => v !== undefined))];
        if (vals.length > 1) conflicts.push({ supplier, tier, vat, values: vals, files: active.map(o => o.sourceFile) });
      }
      if (!conflicts.length) active.slice(1).forEach(o => { o.status = 'duplicate'; });
    }
  }
  p.offers = uniq;
  p.priceConflicts = conflicts;
  p.flags = p.flags.filter(f => f !== 'conflicting-prices');
  if (conflicts.length) p.flags.push('conflicting-prices');
  if (p.offers.some(o => Object.keys(o.prices).length)) p.flags = p.flags.filter(f => f !== 'no-price-in-source');
  // supplier comparison (informational)
  const activeAll = p.offers.filter(o => o.status === 'active' && Object.keys(o.prices).length);
  p.supplierCount = new Set(activeAll.map(o => o.supplier)).size;
}

// Index of existing website products for matching.
function buildExistingIndex(products) {
  const idx = new Map();
  for (const p of products) {
    const keys = [];
    if (p.partNumber) keys.push(`P:${normalizeKey(p.partNumber)}`);
    if (p.model) keys.push(`M:${normalizeKey(p.brand)}:${normalizeKey(p.model)}`);
    if (p.sku) keys.push(`S:${normalizeKey(p.sku)}`);
    for (const k of (p.importMeta && p.importMeta.matchKeys) || []) keys.push(k);
    keys.push(`N:${normalizeKey(p.brand)}:${slugify(p.name)}`);
    for (const k of keys) if (!idx.has(k)) idx.set(k, p);
  }
  return idx;
}

const words = s => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1));
function jaccard(a, b) { const A = words(a), B = words(b); if (!A.size || !B.size) return 0; let i = 0; for (const w of A) if (B.has(w)) i++; return i / (A.size + B.size - i); }

function matchExisting(cand, idx, existing) {
  for (const k of cand.matchKeys) { const p = idx.get(k); if (p) return { product: p, how: k.split(':')[0] }; }
  // uncertain: same brand and very similar name → flag only
  let best = null, bs = 0;
  for (const p of existing) {
    if (String(p.brand).toLowerCase() !== String(cand.brand).toLowerCase()) continue;
    const s = jaccard(p.name, cand.title);
    if (s > bs) { bs = s; best = p; }
  }
  if (best && bs >= 0.6) return { uncertain: true, product: best, score: Math.round(bs * 100) / 100 };
  return null;
}

module.exports = { mergeCandidates, resolveOffers, buildExistingIndex, matchExisting, offerDate };
