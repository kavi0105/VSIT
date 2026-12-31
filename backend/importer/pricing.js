// Selling-price rules. Default mode is "none": no price is set automatically, products show
// "Contact for Price" until an admin approves a price. VAT is only added when the source says the
// basis price excludes VAT and the admin enabled it.

const DEFAULT_PRICING = {
  mode: 'none',              // none | mrp | markup | margin
  basis: 'dealer',           // cost tier for markup / margin: dealer | wholesale | mrp | list
  basisVat: 'excl',          // prefer the excl / incl / unstated value of the basis tier
  mrpVat: 'incl',            // for mode "mrp": prefer the VAT-inclusive or exclusive MRP
  markupPercent: 0,
  marginPercent: 0,
  vatPercent: 18,
  addVatWhenExcluded: false, // add VAT on top when the chosen basis is stated as VAT-exclusive
  rounding: 0,               // round up to the nearest N (0 = no rounding)
  preferredSupplier: '',     // use this supplier's offer when it has the basis tier
};

function pick(tierObj, prefer) {
  if (!tierObj) return null;
  const order = prefer === 'incl' ? ['incl', 'unstated', 'excl'] : prefer === 'unstated' ? ['unstated', 'excl', 'incl'] : ['excl', 'unstated', 'incl'];
  for (const v of order) if (tierObj[v] !== undefined) return { value: tierObj[v], vat: v };
  return null;
}

/**
 * @param offers product offers (only "active" ones are considered)
 * @param cfg pricing settings
 * @returns { price, vatIncluded, basis:{ supplier, tier, vat, value }, rule } | { price:null, reason }
 */
function computeSellingPrice(offers, cfg = {}) {
  const c = { ...DEFAULT_PRICING, ...cfg };
  if (c.mode === 'none') return { price: null, reason: 'Automatic pricing is off (Contact for Price until approved)' };
  const active = (offers || []).filter(o => o.status === 'active' && o.prices && Object.keys(o.prices).length);
  if (!active.length) return { price: null, reason: 'No supplier price available' };
  const tier = c.mode === 'mrp' ? 'mrp' : c.basis;
  const want = c.mode === 'mrp' ? c.mrpVat : c.basisVat;
  let cands = active.map(o => ({ o, p: pick(o.prices[tier], want) })).filter(x => x.p);
  if (!cands.length && c.mode === 'mrp') return { price: null, reason: 'No MRP in the supplier price list' };
  if (!cands.length) return { price: null, reason: `No ${tier} price in the supplier price list` };
  if (c.preferredSupplier) { const pref = cands.filter(x => x.o.supplier === c.preferredSupplier); if (pref.length) cands = pref; }
  // same VAT state first, then lowest value
  cands.sort((a, b) => (a.p.vat === want ? 0 : 1) - (b.p.vat === want ? 0 : 1) || a.p.value - b.p.value);
  const { o, p } = cands[0];
  let price = p.value;
  let rule = c.mode === 'mrp' ? 'supplier MRP' : '';
  if (c.mode === 'markup') { price = price * (1 + Number(c.markupPercent || 0) / 100); rule = `${tier} + ${c.markupPercent}% markup`; }
  if (c.mode === 'margin') { const m = Number(c.marginPercent || 0); if (m >= 100) return { price: null, reason: 'Margin must be below 100%' }; price = price / (1 - m / 100); rule = `${tier} at ${m}% margin`; }
  let vatIncluded = p.vat === 'incl' ? true : p.vat === 'excl' ? false : null;
  if (c.addVatWhenExcluded && p.vat === 'excl') { price = price * (1 + Number(c.vatPercent || 0) / 100); vatIncluded = true; rule += ` + ${c.vatPercent}% VAT`; }
  const r = Number(c.rounding || 0);
  price = r > 0 ? Math.ceil(price / r) * r : Math.round(price * 100) / 100;
  return { price, vatIncluded, basis: { supplier: o.supplier, tier, vat: p.vat, value: p.value, priceListDate: o.priceListDate }, rule };
}

module.exports = { computeSellingPrice, DEFAULT_PRICING };
