// Turn a raw extracted record into a product candidate: identity, brand, variant attributes, specs,
// title / descriptions / SEO and review flags. Only facts present in the source are used.
const { normalizeKey, splitModelCell, extractModelToken, isIdLike } = require('./ids');
const { findBrands, brandFromModel } = require('./meta');
const { classify, NOUN } = require('./categories');

const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
const KV_RE = /^([A-Za-z][A-Za-z0-9 ./()&+-]{1,40}?)\s*[:：]\s*(.+)$/;

function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/["”″]/g, 'in').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/, '');
}

const KEEP_UPPER = new Set(['USB', 'LED', 'LCD', 'UPS', 'NVR', 'DVR', 'XVR', 'POE', 'IP', 'IR', 'HD', 'FHD', 'QHD', 'UHD', 'WQHD', 'WUXGA', 'WQXGA', 'IPS', 'VA', 'TN', 'OLED', 'SSD', 'HDD', 'RAM', 'CPU', 'GPU', 'RGB', 'AI', 'PT', 'PTZ', 'AP', 'CAT', 'CAT5E', 'CAT6', 'RJ45', 'RJ11', 'UTP', 'FTP', 'AWG', 'SD', 'TF', 'KVA', 'VA', 'W', 'DOS', 'OS', 'PC', 'AIO', 'MFP', 'ADF', 'LAN', 'WAN', 'LTE', '4G', '5G', 'HDMI', 'VGA', 'DP', 'BT', 'NFC', 'EU', 'UK', 'US', 'II', 'III', 'IV', 'SMD', 'CCTV', 'HDCVI', 'TVI', 'AHD', 'PIR', 'EM', 'RFID', 'SFP', 'DC', 'AC', 'LKR', 'MP', 'HDR', 'NVME', 'TB', 'GB', 'MB']);
function smartCase(s) {
  const t = norm(s);
  const letters = t.replace(/[^A-Za-z]/g, '');
  if (!letters || letters !== letters.toUpperCase() || letters.length < 6) return t; // already mixed case
  return t.split(' ').map(w => {
    if (/\d/.test(w) || KEEP_UPPER.has(w.replace(/[^A-Z0-9]/g, ''))) return w;
    if (w.length <= 2 && !/^(OF|TO|IN|ON|AT|BY|OR|AN|AS)$/.test(w)) return w;
    return w.charAt(0) + w.slice(1).toLowerCase();
  }).join(' ');
}

// Merge PDF-wrapped lines: a line continues the previous one when the previous does not end a clause.
function mergeWrapped(lines) {
  const out = [];
  for (const raw of lines.map(norm).filter(Boolean)) {
    const prev = out[out.length - 1];
    if (prev && (/[,(\-/&+]$/.test(prev) || /^[a-z(,]/.test(raw) || /\b(and|or|with|to|of|the|for|up|in)$/i.test(prev)) && !KV_RE.test(raw) && !/^[-•●*]/.test(raw)) out[out.length - 1] = `${prev} ${raw}`;
    else out.push(raw);
  }
  return out;
}

function pickVariant(text, specs) {
  const t = ` ${text} `;
  const v = {};
  const spec = k => { const e = specs.find(s => new RegExp(`^(${k})$`, 'i').test(s.key)); return e ? e.value : null; };
  let m;
  const ramSpec = spec('total ram|ram|memory|dimm memory');
  if (ramSpec && (m = ramSpec.match(/(\d{1,3})\s?GB/i))) v.ram = `${m[1]}GB`;
  else if ((m = t.match(/\b(\d{1,3})\s?GB\s?(RAM|DDR\d?x?|LPDDR\d?x?|memory)\b/i)) || (m = t.match(/\b(?:\dx\s?)?(\d{1,2})(?:\.0)?\s?GB(?=,|\s+1x|\s+\d+GB SSD|\s+\d+(TB|GB)\b)/i))) v.ram = `${m[1]}GB`;
  const stSpec = spec('ssd|hdd|storage|storage selection');
  if (stSpec && (m = stSpec.match(/(\d+(?:\.\d+)?)\s?(TB|GB)/i))) v.storage = `${m[1]}${m[2].toUpperCase()}`;
  else if ((m = t.match(/\b(?:1x)?(\d+(?:\.\d+)?)\s?(TB|GB)\s?(SSD|HDD|NVMe|eMMC|M\.2)\b/i))) v.storage = `${m[1]}${m[2].toUpperCase()} ${m[3].toUpperCase().replace('NVME', 'NVMe')}`;
  const col = spec('colou?r');
  if (col && !/^[-_–]$/.test(col)) v.color = smartCase(col);
  else if ((m = t.match(/\b(luna grey|arctic grey|iron grey|eclipse black|seashell|graphite|off[- ]white|rose|black-charcoal|black|white|silver|grey|gray|red|blue|pink|green|magnetite)\b(?![-\s]*(red|blue|white|warning)\b)(?!\s*(light|&|and|led|\/|\+|-?\s?leds?\b|sir|warm|alarm|strobe|flash))/i)) && !/black(,| \||\+)/i.test(m[0])) v.color = smartCase(m[1]);
  if ((m = t.match(/\(?\b(\d(?:\.\d)?)\s?mm\)?/i)) && /(lens|camera|\(\d(\.\d)?mm\)|turret|bullet|dome)/i.test(t)) v.lens = `${m[1]}mm`;
  if ((m = t.match(/\b(\d{1,2}(?:\.\d)?)\s?MP\b/i))) v.resolution = `${m[1]}MP`;
  if ((m = t.match(/\b(\d+(?:\.\d+)?)\s?(K?VA)\b/i))) v.capacity = `${m[1]}${m[2].toUpperCase()}`;
  else if ((m = t.match(/\b(\d+)\s?AH\b/i))) v.capacity = `${m[1]}Ah`;
  if ((m = t.match(/\b(\d{2}(?:\.\d)?)\s?(?:["”″]|-?\s?inch\b)/i))) v.size = `${m[1]}"`;
  const cpu = spec('cpu|processor');
  if (cpu) v.cpu = norm(cpu).slice(0, 60);
  else if ((m = t.match(/\b(core\s?(?:ultra\s?)?[3579i][-\s]?\d{0,5}[a-z]{0,2}|ultra [3579] \d{3}[a-z]?|ryzen [3579] \d{4}[a-z]{0,2}|celeron [a-z0-9]+|intel® n\d{3}|n\d{3}\b|i[3579][- ]\d{4,5}[a-z]{0,2})/i))) v.cpu = norm(m[1]);
  return v;
}

function priceBlock(prices) {
  // { dealer: { excl, incl, unstated }, wholesale: {...}, mrp: {...}, list: {...}, selling: {...} }
  const out = {};
  for (const p of prices) {
    const tier = p.tier || 'list';
    out[tier] = out[tier] || {};
    const vat = p.vat === 'incl' ? 'incl' : p.vat === 'excl' ? 'excl' : 'unstated';
    if (out[tier][vat] === undefined) out[tier][vat] = p.value;
  }
  return out;
}

/**
 * @param rec  raw record from layout/grid parser
 * @param file { name, meta, kind, sheet? }
 * @param settings importer settings
 */
function buildCandidate(rec, file, settings = {}) {
  const flags = [];
  const meta = file.meta;
  // ── identity
  const callouts = [];
  let model = null, name = norm(rec.name), part = rec.ids.part ? norm(rec.ids.part) : null, sku = rec.ids.sku ? norm(rec.ids.sku) : null;
  if (rec.ids.model) {
    const raw = norm(rec.ids.model);
    if (isIdLike(raw) || /^[A-Z0-9][A-Za-z0-9\-/.+()]{2,}$/.test(raw.split(' ')[0]) && raw.split(' ').length <= 3) {
      const sp = splitModelCell(raw);
      model = sp.model || raw;
      if (sp.rest && !name) name = sp.rest;
    } else {
      // the "model" cell holds a product name (e.g. "Dell Pro Tower Essential QVT1260 i3")
      if (!name) name = raw;
      model = extractModelToken(raw);
    }
    if (rec.modelText && rec.modelText !== raw && !name) {
      // extra text in the model cell: a short product name, or (if long) feature call-outs
      const extra = norm(norm(rec.modelText).replace(raw, ' '));
      if (extra.split(' ').length <= 6 && !/\b(\d+-in-one|\d+-way|clicks|lifetime|months|dpi)\b/i.test(extra)) name = norm(rec.modelText);
      else callouts.push(extra);
    }
  }
  // placeholders and plain words are not model numbers
  const notId = v => !v || /^(n\/?a|na|nil|none|tba|tbc|-+|_+|–)$/i.test(v);
  if (notId(part)) part = null;
  if (notId(sku)) sku = null;
  if (notId(model)) model = null;
  else if (model && !/\d/.test(model)) { if (!name) name = model; else if (!name.toLowerCase().includes(model.toLowerCase())) name = `${model} ${name}`; model = extractModelToken(name); }
  const descLines = mergeWrapped(rec.descLines || []);
  if (!model && !part && !sku) {
    const src = name || descLines[0] || '';
    model = extractModelToken(src);
    if (model) flags.push('model-derived-from-name');
  }
  if (!name && !descLines.length && !model && !part) return null;
  if (!model && !part && !sku) flags.push('model-missing');
  // item codes like "ACCESSORIES:1 FACE PLATE" are supplier item names: keep as SKU
  if (!model && !part && !sku && /^[A-Z ]+:[^\s]/.test(name)) { sku = name; name = ''; }

  // ── brand
  let brand = null, brandSource = null;
  if (rec.brand) { brand = findBrands(rec.brand)[0] || smartCase(rec.brand); brandSource = 'column'; }
  if (!brand) {
    const b = brandFromModel(model || part || sku);
    // 'TL-' is both a TP-Link model prefix and a Pantum toner prefix: the file's brand decides
    const ambiguous = /^TL-/i.test(String(model || part || '')) && meta.brandContext && meta.brandContext !== b;
    if (b && !ambiguous) { brand = b; brandSource = 'model-prefix'; }
  }
  if (!brand) { const b = findBrands([name, descLines.slice(0, 2).join(' '), rec.section, rec.category, file.sheet].join(' ')); if (b.length) { brand = b[0]; brandSource = 'text'; } }
  if (!brand && meta.brandContext) { brand = meta.brandContext; brandSource = 'file'; }
  // a brand named in the product's own text beats the file's brand (e.g. Quick Heal in an A4tech list)
  if (brandSource === 'file') { const own = findBrands([name, descLines[0]].join(' ')); if (own.length && own[0] !== brand) { brand = own[0]; brandSource = 'text'; } }
  if (brand === 'Hikvision' && /hilook/i.test(`${file.sheet || ''} ${rec.section || ''} ${name}`)) brand = 'HiLook';
  if (!brand) { brand = 'Generic'; flags.push('brand-unknown'); }

  // ── specs & features
  const specs = [];
  const addSpec = (k, v) => { k = norm(k).replace(/[:：]$/, ''); v = norm(v); if (k && v && !/^[-_–]$/.test(v) && !specs.some(s => s.key.toLowerCase() === k.toLowerCase())) specs.push({ key: smartCase(k), value: v }); };
  const features = [];
  for (const line of descLines) {
    const kv = line.match(KV_RE);
    if (kv && !/^https?$/i.test(kv[1])) addSpec(kv[1], kv[2]);
    else if (/\s\|\s/.test(line)) features.push(...line.split(/\s*\|\s*/).map(norm).filter(Boolean));
    else features.push(line.replace(/^[-•●*]\s*/, ''));
  }
  for (const [k, v] of Object.entries(rec.specs || {})) addSpec(k, v);
  if (rec.series) addSpec('Series', rec.series);
  if (rec.warranty) addSpec('Warranty', rec.warranty);

  for (const c of callouts) if (!features.includes(c)) features.push(c);
  const variant = pickVariant([name, model, descLines.join(' ')].join(' '), specs);

  // ── category
  const cls = classify({
    model: model || part, partNumber: part, name, description: descLines.slice(0, 4).join(' '), section: rec.section, sheet: file.sheet,
    category: rec.category, series: rec.series, fileName: file.name, specsText: specs.map(s => `${s.key} ${s.value}`).join(' '), brand,
  }, settings.categoryRules);
  if (cls.confidence === 'fallback') flags.push('category-uncertain');
  if (cls.confidence === 'context') flags.push('category-from-context');

  // ── title
  const noun = NOUN[cls.subcategory] || '';
  let core = name && !/^\d+$/.test(name) ? smartCase(name) : '';
  if (core && model && core.toUpperCase().includes(String(model).toUpperCase())) core = norm(core.replace(new RegExp(String(model).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ' '));
  const brandRe = new RegExp(`^${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[®™]?\\b`, 'i');
  if (core) core = norm(core.replace(brandRe, ''));
  // no name column: the first description line often is the product name ("Lenovo 120 Wired Mouse")
  if (!core && features[0] && (brandRe.test(features[0]) || (!model && !part))) {
    core = norm(smartCase(features[0]).replace(brandRe, ''));
    if (core.length > 80) core = core.slice(0, 80).replace(/\s+\S*$/, '');
  }
  if (core.length > 90) core = core.split(/,|\s\|\s/)[0];
  // supplier region / packaging codes are not part of a product name
  core = norm(core.replace(/\s-\s(N\/A|NA)\b/gi, '').replace(/\s?-?\s?\bAPANZ\b(-\s?\d+)?/gi, '').replace(/\s-\s*$/, ''));
  // supplier names like 'Mouse M90 - BLACK-CHARCOAL - USB-' → 'Mouse M90, Black-Charcoal, USB'
  if (/\s-\s/.test(core)) core = core.split(/\s+-\s*|\s*-\s+/).map(x => x.replace(/-$/, '').trim()).filter(Boolean).map(x => (/^[A-Z][A-Z-]{2,}$/.test(x) && !KEEP_UPPER.has(x) ? x.toLowerCase().replace(/(^|-)([a-z])/g, (m, a, b) => a + b.toUpperCase()) : x)).join(', ');
  // very short names ("Unmanaged", "Duplex", "A100") get the product noun
  if (core && noun && core.split(' ').length <= 2 && !core.toLowerCase().includes(noun.toLowerCase().split(' ').pop())) core = `${core} ${noun}`;
  const idShown = model || part || (sku && !/:/.test(sku) ? sku : '');
  const hint = !core ? (features.find(f => !callouts.includes(f)) || '').split(/,|\s\|\s/)[0].slice(0, 50) : '';
  let title;
  if (core) title = norm(`${brand} ${core}${idShown && !core.toUpperCase().includes(idShown.toUpperCase()) ? ' ' + idShown : ''}`);
  else title = norm(`${brand}${rec.series && !/^\d/.test(rec.series) ? ' ' + smartCase(rec.series) : ''} ${idShown} ${noun}`) + (hint && hint.length > 8 ? ` – ${smartCase(hint)}` : '');
  title = title.replace(/\s+–\s*$/, '').replace(/[®™]/g, '').slice(0, 150);

  // ── descriptions
  const shortParts = features.slice(0, 3).join('; ');
  let shortDescription = shortParts || specs.filter(s => s.key !== 'Warranty').slice(0, 4).map(s => `${s.key}: ${s.value}`).join(', ');
  shortDescription = shortDescription.slice(0, 240);
  const description = [features.length ? features.join('\n') : '', specs.length ? '' : ''].join('').trim();
  if (!features.length && specs.length <= 1) flags.push('missing-specifications');

  // ── stock / warranty
  const stockText = rec.stock ? norm(rec.stock).replace(/^●\s*/, '') : '';
  let inStock = null;
  if (stockText) inStock = !/(no stock|out of stock|pre ?order|not available|n\/a|delist)/i.test(stockText) && /(stock|available|few|limited|yes|qty|\d)/i.test(stockText);

  // ── offer (supplier price record)
  const prices = priceBlock(rec.prices || []);
  if (!rec.prices || !rec.prices.length) flags.push('no-price-in-source');
  if (Object.values(prices).some(p => p.unstated !== undefined && p.incl === undefined && p.excl === undefined)) flags.push('vat-status-not-stated');
  if (rec.prices && rec.prices.some(p => p.value < 20)) flags.push('suspicious-price');
  if (file.kind === 'image' || rec.ocr) flags.push('ocr-extracted-verify');
  if (model && meta.modelPrefixMajority && !String(model).startsWith(meta.modelPrefixMajority) && /^[0-9]/.test(model)) flags.push('model-may-be-truncated');

  const offer = {
    supplier: meta.supplierOverride || meta.supplier,
    sourceFile: file.name, sourceKind: file.kind, sheet: file.sheet || null, page: rec.source.page || null, row: rec.source.row || null,
    priceListDate: meta.priceListDate, priceListDateText: meta.priceListDateText, priceListDateConfidence: meta.priceListDateConfidence,
    currency: meta.currency, prices, rawPrices: rec.prices || [], stock: stockText || null, warranty: rec.warranty || null,
    supplierSku: sku && /^HK-|^DELL-|:/.test(sku) ? sku : null,
  };

  const matchKeys = [];
  if (part) matchKeys.push(`P:${normalizeKey(part)}`);
  if (model) matchKeys.push(`M:${normalizeKey(brand)}:${normalizeKey(model)}`);
  for (const a of rec.altIds || []) if (a.type === 'part') matchKeys.push(`P:${normalizeKey(a.value)}`);
  if (sku && !offer.supplierSku) matchKeys.push(`S:${normalizeKey(sku)}`);
  if (!matchKeys.length) matchKeys.push(`N:${normalizeKey(brand)}:${slugify(title)}`);

  const familyBase = [brand, core || model || ''].join(' ').replace(/\b\d{1,3}\s?GB\b|\b\d+(\.\d+)?\s?TB\b|\(\d(\.\d)?mm\)|\b\d(\.\d)?mm\b/gi, '').replace(/\s+/g, ' ').trim();

  return {
    key: matchKeys[0], matchKeys,
    brand, brandSource, model, partNumber: part, sku: offer.supplierSku ? null : sku, altIds: (rec.altIds || []).map(a => a.value),
    title, name: core, shortDescription, description, features, specs, variant, familyKey: slugify(familyBase),
    cat: cls.cat, subcategory: cls.subcategory, categoryConfidence: cls.confidence,
    warranty: rec.warranty || null, stockStatus: stockText || null, inStock,
    images: (rec.images || []).map(ref => ({ ref, source: 'embedded', sourceFile: file.name })),
    offers: [offer], flags,
    sourceRefs: [{ file: file.name, sheet: file.sheet || null, page: rec.source.page || null, row: rec.source.row || null, section: rec.section || null }],
  };
}

function seoFor(p, siteName = 'VSIT') {
  const metaTitle = `${p.title}`.slice(0, 60 - siteName.length - 3).replace(/\s+\S*$/, m => (p.title.length > 57 - siteName.length ? '' : m)) + ` | ${siteName}`;
  const md = [p.shortDescription || '', p.warranty ? `Warranty: ${p.warranty}.` : '', 'Available in Sri Lanka.'].filter(Boolean).join(' ');
  const keywords = [...new Set([p.brand, p.model, p.partNumber, p.subcategory, p.cat, ...Object.values(p.variant || {}), `${p.brand} ${p.subcategory}`, `${p.brand} Sri Lanka`].filter(Boolean).map(k => String(k).toLowerCase()))].slice(0, 15);
  return { metaTitle, metaDescription: md.slice(0, 158), keywords };
}

module.exports = { buildCandidate, seoFor, slugify, smartCase, mergeWrapped };
