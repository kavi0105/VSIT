// Grid parser for Excel / CSV worksheets.
const { classifyHeader, isHeaderWord, resolveColumns, parsePrice, norm } = require('./headers');
const { isIdLike, extractModelToken } = require('./ids');

const cellText = v => (v === null || v === undefined) ? '' : (typeof v === 'number' ? String(v) : norm(v));

function headerScore(row) {
  let score = 0, strong = 0;
  if (row.some(v => typeof v === 'number' && v > 100) || row.filter(v => parsePrice(v) && !/^(18%|\d{1,2})$/.test(cellText(v))).length >= 2) return 0; // header rows never carry prices
  for (const v of row) {
    const t = cellText(v);
    if (!t || t.length > 45) continue;
    if (isHeaderWord(t)) {
      score++;
      const c = classifyHeader(t);
      if (['price', 'model', 'part', 'namemodel', 'desc'].includes(c.role)) strong++;
    }
  }
  return strong >= 1 && score >= 2 ? score : 0;
}

/**
 * @param rows   2-D array (merged cells already filled), row index = sheet row index
 * @param images [{ row, col, ref }]
 * @param merges [{s:{r,c}, e:{r,c}}]
 */
function parseGrid(rows, images = [], opts = {}) {
  const records = [];
  const warnings = [];
  const headersSeen = [];
  let titleText = '';
  let cols = null;
  let section = '';
  let current = null;
  const recRows = [];  // [{rec, start, end}]

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] || [];
    const texts = row.map(cellText);
    const nonEmpty = texts.filter(Boolean);
    if (!nonEmpty.length) continue;

    // header row?
    if (headerScore(row) >= 2) {
      const next = rows[r + 1] || [];
      const subIsHeader = next.some(v => cellText(v)) && next.every(v => { const t = cellText(v); return !t || (!parsePrice(t) && t.length <= 45 && (isHeaderWord(t) || t.split(' ').length <= 4)); }) && !next.some(v => isIdLike(cellText(v)) && !isHeaderWord(cellText(v)));
      const width = Math.max(row.length, subIsHeader ? next.length : 0);
      const newCols = [];
      for (let c = 0; c < width; c++) {
        let label = texts[c] || '';
        if (subIsHeader) { const sub = cellText(next[c]); if (sub && sub !== label) label = label ? `${label} ${sub}` : sub; }
        if (!label) continue;
        if (c > 0 && newCols.length && newCols[newCols.length - 1].label === label && newCols[newCols.length - 1].c === c - 1 && !/price|vat|dpp|mrp/i.test(label)) { newCols[newCols.length - 1].c2 = c; continue; } // horizontally merged label
        newCols.push({ c, c2: c, label, cls: classifyHeader(label) });
      }
      // no id column but an unlabelled (blank / stray symbol) column left of the description: treat it as the model column
      if (!newCols.some(c => ['model', 'part', 'sku', 'namemodel'].includes(c.cls.role))) {
        const firstText = newCols.find(c => ['desc', 'image', 'name'].includes(c.cls.role));
        if (firstText) for (let c = 0; c < firstText.c; c++) {
          const ex = newCols.find(x => x.c === c);
          if (!ex || !/[a-z0-9]/i.test(ex.label)) { if (ex) newCols.splice(newCols.indexOf(ex), 1); newCols.push({ c, c2: c, label: '(model)', cls: { role: 'model', label: '(model)' } }); newCols.sort((p, q) => p.c - q.c); break; }
        }
      }
      resolveColumns(newCols);
      const hasIdent = newCols.some(c => ['model', 'part', 'sku', 'namemodel', 'name', 'desc'].includes(c.cls.role));
      if (!hasIdent && cols && newCols.some(c => c.cls.role === 'price')) {
        // repeated header carrying only price labels + a section title: keep the known layout
        const title = [...new Set(newCols.filter(c => c.cls.role === 'spec').map(c => c.label))].join(' ').trim();
        if (title) section = title;
        current = null;
        if (subIsHeader) r++;
        continue;
      }
      if (newCols.some(c => c.cls.role === 'price') || newCols.some(c => ['model', 'part', 'namemodel'].includes(c.cls.role))) {
        cols = newCols;
        headersSeen.push(cols.map(c => `${c.label}→${c.cls.role}${c.cls.tier ? ':' + c.cls.tier + '/' + c.cls.vat : ''}`).join(' | '));
        current = null;
        if (subIsHeader) r++;
        continue;
      }
    }

    if (!cols) { titleText += [...new Set(nonEmpty)].join(' ') + '\n'; if (nonEmpty.length === 1 && nonEmpty[0].length < 80) section = nonEmpty[0]; continue; }

    const get = role => cols.filter(c => c.cls.role === role);
    const val = col => { const parts = []; for (let c = col.c; c <= col.c2; c++) { const t = texts[c]; if (t && !parts.includes(t)) parts.push(t); } return parts.join(' '); };
    const prices = [];
    for (const pc of get('price')) {
      const p = parsePrice(row[pc.c]);
      if (p) prices.push({ tier: pc.cls.tier, vat: p.vat || pc.cls.vat, value: p.value, label: pc.label });
    }
    const ids = {};
    for (const role of ['model', 'part', 'sku', 'namemodel']) {
      const c = get(role)[0];
      if (!c) continue;
      const t = val(c);
      if (!t) continue;
      if (role === 'namemodel') { const tok = extractModelToken(t); if (tok) ids.model = tok; ids._nameFromModel = norm(t.replace(/([A-Za-z0-9])-\s+(?=[A-Za-z0-9])/g, '$1-').replace(tok || '\u0000', ' ')); }
      else if (role === 'model' ? t.length <= 60 : isIdLike(t)) ids[role] = t;
    }
    const distinct = [...new Set(nonEmpty)];

    // section row: one distinct value, no price, not an id
    if (!prices.length && distinct.length === 1 && !isIdLike(distinct[0]) && distinct[0].length < 80 && !ids.part && !ids.sku) {
      section = distinct[0]; current = null; continue;
    }

    const hasId = ids.model || ids.part || ids.sku;
    const sameAsCurrent = current && ((ids.model && ids.model === current.ids.model) || (ids.part && ids.part === current.ids.part));
    if ((hasId || prices.length) && !sameAsCurrent) {
      current = { ids: { model: ids.model, part: ids.part, sku: ids.sku }, altIds: [], name: ids._nameFromModel || '', descLines: [], specs: {}, prices, images: [], section, source: { sheet: opts.sheet, row: r + 1 } };
      Object.keys(current.ids).forEach(k => current.ids[k] === undefined && delete current.ids[k]);
      records.push(current);
      recRows.push({ rec: current, start: r, end: r });
    } else if (!current) {
      continue;
    } else {
      recRows[recRows.length - 1].end = r;
      if (sameAsCurrent) for (const p of prices) if (!current.prices.some(x => x.label === p.label)) current.prices.push(p);
    }
    // descriptive columns (append for continuation rows)
    for (const c of cols) {
      const role = c.cls.role;
      const t = val(c);
      if (!t) continue;
      if (role === 'desc') { for (const line of String(t).split(/\n|(?=●)|(?=•)/).map(norm).filter(Boolean)) if (!current.descLines.includes(line)) current.descLines.push(line); }
      else if (role === 'name') { if (!current.name.includes(t)) current.name = current.name ? `${current.name} ${t}` : t; }
      else if (role === 'spec') { if (!current.specs[c.cls.key]) current.specs[c.cls.key] = t; else if (!current.specs[c.cls.key].includes(t)) current.specs[c.cls.key] += ' ' + t; }
      else if (role === 'warranty') current.warranty = current.warranty || t;
      else if (role === 'stock') current.stock = current.stock || t;
      else if (role === 'category') current.category = current.category || t;
      else if (role === 'series') current.series = current.series || t;
      else if (role === 'brand') current.brand = current.brand || t;
    }
    // unlabelled trailing column right after prices (e.g. STOCK without header)
    if (!get('stock').length && current) {
      const lastPrice = Math.max(-1, ...get('price').map(c => c.c2));
      const t = texts[lastPrice + 1];
      if (lastPrice >= 0 && t && /^(stock|available|no stock|few pcs|limited.*|pre ?order|out of stock|in stock)$/i.test(t)) current.stock = current.stock || t;
    }
  }

  // images → record whose row span contains the anchor row (or nearest start within 3 rows)
  const imageCol = cols && cols.find(c => c.cls.role === 'image');
  if (!imageCol && images.length) warnings.push(`Sheet "${opts.sheet}": ${images.length} picture(s) ignored — no picture/image column`);
  for (const im of imageCol ? images : []) {
    let target = recRows.find(x => im.row >= x.start && im.row <= x.end);
    if (!target) {
      let best = null, bd = 4;
      for (const x of recRows) { const d = Math.abs(x.start - im.row); if (d < bd) { bd = d; best = x; } }
      target = best;
    }
    if (!target) continue;
    if (Math.abs(im.col - imageCol.c) > 3) continue; // picture outside the image column
    target.rec.images.push(im.ref);
  }
  return { records, titleText, warnings, headersSeen };
}

module.exports = { parseGrid };
