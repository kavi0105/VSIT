// Generic positional table parser for PDF pages and OCR'd images.
// Input: pages of positioned text segments + positioned images.
// Output: raw product records (no interpretation beyond what the table says).

const { classifyHeader, isHeaderWord, resolveColumns, parsePrice, norm } = require('./headers');
const { isIdLike, extractModelToken } = require('./ids');

// supplier letterhead / contact lines that are never product data
const BOILERPLATE_RE = /(\b(pvt|ltd|plc)\b.*\b(office|road|colombo)|head office|corporate office|coporate office|branch office|www\.|@[a-z0-9-]+\.|vat reg|sales contacts|hotline|\bfax\b|general inquiries)/i;
const median = arr => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// Split segments such as "4290.55 5062.85" or "7,360.00 LKR 7,728.00" into one segment per number.
function splitNumericSegments(segs) {
  const out = [];
  const numRe = /(?<![\w\-/.])(?:rs\.?\s*|lkr\s*)?\d[\d,]*(?:\.\d+)?(?:\s*\+\s*vat)?(?![\w\-/])/gi;
  for (const s of segs) {
    const t = s.text;
    const matches = [...t.matchAll(numRe)];
    const leftover = t.replace(numRe, '').replace(/lkr|rs\.?/gi, '').trim();
    if (matches.length >= 2 && leftover.length <= 2) {
      const w = (s.x1 - s.x0) / Math.max(t.length, 1);
      for (const m of matches) {
        out.push({ ...s, text: m[0].trim(), x0: s.x0 + m.index * w, x1: s.x0 + (m.index + m[0].length) * w });
      }
    } else out.push(s);
  }
  return out;
}

function groupRows(segs, tol) {
  const sorted = [...segs].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const rows = [];
  for (const s of sorted) {
    const yc = (s.y0 + s.y1) / 2;
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.yc - yc) <= tol) { last.segs.push(s); last.yc = (last.yc * (last.segs.length - 1) + yc) / last.segs.length; }
    else rows.push({ yc, segs: [s] });
  }
  rows.forEach(r => r.segs.sort((a, b) => a.x0 - b.x0));
  return rows;
}

function headerScore(row) {
  let score = 0, strong = 0;
  if (row.segs.filter(s => parsePrice(s.text)).length >= 1) return 0; // header rows never carry prices
  for (const s of row.segs) {
    if (isHeaderWord(s.text)) {
      score++;
      const c = classifyHeader(s.text);
      if (['price', 'model', 'part', 'namemodel', 'desc'].includes(c.role)) strong++;
    }
  }
  return strong >= 1 && score >= 2 ? score : 0;
}

function headerLike(row) {
  return row.segs.every(s => {
    const t = norm(s.text);
    if (parsePrice(t) && !/^18%/.test(t)) return false;
    return isHeaderWord(t) || (t.length <= 24 && t.split(' ').length <= 3 && !/\d{3,}/.test(t));
  });
}

// Split header runs that hold two price headings ("Reseller VAT MRP" → "Reseller VAT" | "MRP").
function splitHeaderFragments(frags) {
  const out = [];
  const tierRe = /\b(dpp|ddp|dealer|msdp|reseller|resller|vasp|wholesale|mrp|msrp|end ?user|retail)\b/gi;
  for (const f of frags) {
    const t = f.text;
    const hits = [...t.matchAll(tierRe)].map(m => m.index).filter(i => i > 0);
    if (!hits.length) { out.push(f); continue; }
    const w = (f.x1 - f.x0) / Math.max(t.length, 1);
    let start = 0;
    for (const h of [...hits, t.length]) {
      const piece = t.slice(start, h);
      if (piece.trim()) out.push({ ...f, text: piece.trim(), x0: f.x0 + start * w, x1: f.x0 + h * w });
      start = h;
    }
  }
  return out;
}

// Split a data run that crosses column zones when a numeric token falls in a price column ("1401.84 3 YEAR").
function splitAcrossColumns(seg, cols) {
  const t = seg.text;
  const toks = [...t.matchAll(/\S+/g)];
  if (toks.length < 2) return [seg];
  const w = (seg.x1 - seg.x0) / Math.max(t.length, 1);
  const zoneOf = x => cols.find(c => x >= c.zx0 && x < c.zx1) || null;
  const placed = toks.map(m => { const x0 = seg.x0 + m.index * w, x1 = x0 + m[0].length * w; return { text: m[0], x0, x1, col: zoneOf((x0 + x1) / 2) }; });
  const zones = new Set(placed.map(p => p.col));
  if (zones.size < 2) return [seg];
  // only runs that start with a price inside a price column (text that merely contains numbers is left intact)
  const numericInPrice = placed[0].col && placed[0].col.cls.role === 'price' && parsePrice(placed[0].text);
  if (!numericInPrice) return [seg];
  const groups = [];
  for (const p of placed) {
    const g = groups[groups.length - 1];
    if (g && g.col === p.col && !(p.col && p.col.cls.role === 'price')) { g.text += ' ' + p.text; g.x1 = p.x1; }
    else groups.push({ ...p });
  }
  return groups.map(g => ({ ...seg, text: g.text, x0: g.x0, x1: g.x1 }));
}

// Merge header fragments (possibly over several visual rows) into columns.
function buildColumns(fragments) {
  const cols = [];
  const frs = splitHeaderFragments(fragments).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  for (const f of frs) {
    let best = null, bestOv = 0;
    for (const c of cols) {
      const ov = Math.min(c.x1, f.x1) - Math.max(c.x0, f.x0);
      const minW = Math.min(c.x1 - c.x0, f.x1 - f.x0) || 1;
      const fc = (f.x0 + f.x1) / 2;
      const ratio = ov / minW;
      if ((ratio >= 0.35 || (fc > c.x0 && fc < c.x1 && ov > 0)) && ratio > bestOv) { best = c; bestOv = ratio; }
    }
    if (best && best.lastY < f.y0 - 0.5) { // only stack vertically, never merge same-row neighbours
      best.label += ' ' + norm(f.text); best.x0 = Math.min(best.x0, f.x0); best.x1 = Math.max(best.x1, f.x1); best.lastY = f.y0;
    } else cols.push({ label: norm(f.text), x0: f.x0, x1: f.x1, lastY: f.y0 });
  }
  cols.sort((a, b) => a.x0 - b.x0);
  cols.forEach(c => { c.cls = classifyHeader(c.label); c.xc = (c.x0 + c.x1) / 2; });
  resolveColumns(cols);
  // zone boundaries
  for (let i = 0; i < cols.length; i++) {
    const prev = cols[i - 1], next = cols[i + 1];
    cols[i].zx0 = prev ? (prev.x1 <= cols[i].x0 ? (prev.x1 + cols[i].x0) / 2 : (prev.xc + cols[i].xc) / 2) : -Infinity;
    cols[i].zx1 = next ? (cols[i].x1 <= next.x0 ? (cols[i].x1 + next.x0) / 2 : (cols[i].xc + next.xc) / 2) : Infinity;
  }
  return cols;
}

function columnFor(cols, seg) {
  const numeric = !!parsePrice(seg.text);
  if (!numeric && seg.x1 - seg.x0 > 4) {
    // text: the zone it overlaps most (left-aligned text often starts left of a centred header)
    let best = null, bo = 0;
    for (const c of cols) { const ov = Math.min(c.zx1, seg.x1) - Math.max(c.zx0, seg.x0); if (ov > bo) { bo = ov; best = c; } }
    if (best && bo >= Math.min(12, (seg.x1 - seg.x0) * 0.5)) return best;
  }
  const px = numeric ? (seg.x0 + seg.x1) / 2 : seg.x0 + Math.min((seg.x1 - seg.x0) / 2, 12);
  return cols.find(c => px >= c.zx0 && px < c.zx1) || null;
}

/**
 * @param pages [{ index, width, height, segments:[{x0,y0,x1,y1,text,size,bold}], images:[{x0,y0,x1,y1,ref,w,h}] }]
 * @returns { records, titleText, warnings, headersSeen }
 */
function parseLayout(pages, opts = {}) {
  const records = [];
  const warnings = [];
  const headersSeen = [];
  let titleText = '';
  let cols = null;
  let section = '';

  for (const page of pages) {
    const segs = splitNumericSegments(page.segments.filter(s => norm(s.text)));
    if (!segs.length) continue;
    const lh = median(segs.map(s => s.y1 - s.y0)) || 8;
    const medSize = median(segs.map(s => s.size || 0)) || 0;
    const rows = groupRows(segs, Math.max(1.5, lh * 0.45));

    // ── locate header rows on this page
    const headerIdx = [];
    rows.forEach((r, i) => { if (headerScore(r) >= 2) headerIdx.push(i); });

    // Region list: [startRow, endRow, cols]
    const regions = [];
    if (!headerIdx.length) {
      if (cols) regions.push({ start: 0, end: rows.length, cols, headerBottom: -Infinity });
      else { titleText += rows.map(r => r.segs.map(s => s.text).join(' ')).join('\n') + '\n'; continue; }
    } else {
      // text above first header = title / section text
      const firstH = headerIdx[0];
      const above = rows.slice(0, Math.max(0, firstH - 0)).filter(r => !headerLike(r) || r.segs.length === 1);
      if (page.index === 0 || !titleText) titleText += above.map(r => r.segs.map(s => s.text).join(' ')).join('\n') + '\n';
      if (cols && firstH > 0) regions.push({ start: 0, end: firstH, cols, headerBottom: -Infinity, carry: true });
      const used = new Set();
      const accepted = [];
      const bandRowOk = (k, hi) => headerLike(rows[k]) && rows[k].segs.every(s => isHeaderWord(s.text) || (norm(s.text).split(' ').length <= 2 && rows[hi].segs.some(h => Math.min(h.x1, s.x1) - Math.max(h.x0, s.x0) > 0)));
      for (const hi of headerIdx) {
        if (used.has(hi)) continue;
        // header band: neighbouring header rows within ~2.6 line heights (multi-line header cells)
        const band = [hi];
        for (let k = hi - 1; k >= 0 && rows[hi].yc - rows[k].yc <= lh * 2.6; k--) { if (bandRowOk(k, hi)) band.unshift(k); else break; }
        for (let k = hi + 1; k < rows.length && rows[k].yc - rows[hi].yc <= lh * 2.6; k++) { if (bandRowOk(k, hi)) band.push(k); else break; }
        band.forEach(k => used.add(k));
        const newCols = buildColumns(band.flatMap(k => rows[k].segs));
        const hasPrice = newCols.some(c => c.cls.role === 'price');
        const hasIdent = newCols.some(c => ['model', 'part', 'sku', 'namemodel', 'name', 'desc'].includes(c.cls.role));
        if (!hasPrice && !newCols.some(c => ['model', 'part', 'namemodel'].includes(c.cls.role))) continue;
        let useCols = newCols, title = null;
        if (!hasIdent && cols) {
          // repeated header that only carries price labels + a section title: keep the known layout
          useCols = cols;
          title = newCols.filter(c => c.cls.role === 'spec').map(c => c.label).join(' ').trim() || null;
        } else {
          headersSeen.push(newCols.map(c => `${c.label}→${c.cls.role}${c.cls.tier ? ':' + c.cls.tier + '/' + c.cls.vat : ''}`).join(' | '));
          const prevRow = rows[band[0] - 1];
          if (prevRow && prevRow.segs.length === 1 && norm(prevRow.segs[0].text).length < 70 && !parsePrice(prevRow.segs[0].text)) title = norm(prevRow.segs[0].text);
        }
        cols = useCols;
        accepted.push({ first: band[0], last: band[band.length - 1], cols: useCols, headerBottom: Math.max(...band.map(k => rows[k].yc)), title });
      }
      for (let h = 0; h < accepted.length; h++) {
        const a = accepted[h], next = accepted[h + 1];
        if (a.title) section = a.title;
        regions.push({ start: a.last + 1, end: next ? next.first : rows.length, cols: a.cols, headerBottom: a.headerBottom, sectionAtStart: a.title || undefined });
      }
      if (!accepted.length && cols) regions.push({ start: firstH, end: rows.length, cols, headerBottom: -Infinity });
    }

    for (const reg of regions) {
      const rcols = reg.cols;
      const priceCols = rcols.filter(c => c.cls.role === 'price');
      const idCols = rcols.filter(c => ['model', 'part', 'sku', 'namemodel'].includes(c.cls.role));
      const imageCol = rcols.find(c => c.cls.role === 'image');
      const regionRows = rows.slice(reg.start, reg.end).map(r => ({ ...r, segs: r.segs.flatMap(sg => splitAcrossColumns(sg, rcols)) }));
      if (reg.sectionAtStart) section = reg.sectionAtStart;

      // annotate segments with their column
      const items = [];
      for (const r of regionRows) {
        for (const s of r.segs) items.push({ ...s, yc: (s.y0 + s.y1) / 2, col: columnFor(rcols, s), row: r });
      }

      // headings: single-segment rows that are not data
      const headingYs = [];
      for (const r of regionRows) {
        if (r.segs.length !== 1) continue;
        const s = r.segs[0];
        const t = norm(s.text);
        if (t.length < 3 || t.length > 70 || parsePrice(t) || isIdLike(t) || /^[\d\s.,%]+$/.test(t)) continue;
        const c = columnFor(rcols, s);
        const spans = rcols.filter(cc => s.x1 > cc.zx0 + 2 && s.x0 < cc.zx1 - 2).length;
        const big = (medSize && s.size >= medSize * 1.15) || s.bold;
        const inIdCol = c && ['index', 'model', 'part', 'sku', 'category', 'image'].includes(c.cls.role);
        const shouty = t === t.toUpperCase() && /[A-Z]/.test(t) && t.length <= 40;
        if (c && ['desc', 'spec', 'name', 'namemodel', 'price', 'warranty', 'stock'].includes(c.cls.role) && spans < 3) continue;
        if ((spans >= 3 && (big || shouty)) || (big && spans >= 2) || (inIdCol && !idCols.some(ic => ic === c && rowsHaveIdNear(items, c, r.yc, lh)))) headingYs.push({ y: r.yc, text: t });
      }
      const isHeading = it => headingYs.some(h => Math.abs(h.y - it.yc) < 0.5 && it.row.segs.length === 1);

      // price anchors
      const priceRows = [];
      for (const r of regionRows) {
        const vals = r.segs.map(s => ({ s, c: columnFor(rcols, s) })).filter(x => x.c && x.c.cls.role === 'price' && parsePrice(x.s.text));
        if (vals.length) priceRows.push({ yc: r.yc, vals });
      }
      // merge vertically-split price rows that don't collide
      const anchors = [];
      for (const pr of priceRows) {
        const last = anchors[anchors.length - 1];
        const collide = last && pr.vals.some(v => last.vals.some(lv => lv.c === v.c));
        if (last && !collide && pr.yc - last.ylast <= lh * 1.3) { last.vals.push(...pr.vals); last.ylast = pr.yc; if (pr.vals.length > last.best) { last.yc = pr.yc; last.best = pr.vals.length; } }
        else anchors.push({ yc: pr.yc, ylast: pr.yc, vals: [...pr.vals], best: pr.vals.length });
      }

      // id anchors (rows with an id-like token in an id column) that are not near a price anchor
      const idItems = items.filter(it => it.col && idCols.includes(it.col) && !isHeading(it) && (it.col.cls.role === 'namemodel' ? extractModelToken(it.text) : isIdLike(norm(it.text))));
      if (!anchors.length && !idItems.length) continue;
      const pitch = anchors.length > 1 ? median(anchors.slice(1).map((a, i) => a.yc - anchors[i].yc)) : lh * 6;
      for (const it of idItems) {
        const near = anchors.some(a => Math.abs(a.yc - it.yc) <= Math.max(lh * 1.2, pitch * 0.45));
        if (!near && it.col.cls.role !== 'namemodel') anchors.push({ yc: it.yc, ylast: it.yc, vals: [], best: 0, idOnly: true });
      }
      anchors.sort((a, b) => a.yc - b.yc);
      const A = anchors.map(a => a.yc);
      const nearestAnchor = y => { let bi = 0, bd = Infinity; A.forEach((ay, i) => { const d = Math.abs(ay - y); if (d < bd) { bd = d; bi = i; } }); return { i: bi, d: bd }; };
      const topLimit = reg.headerBottom === -Infinity ? -Infinity : reg.headerBottom + lh * 0.6;
      const maxDist = Math.max(pitch * 1.1, lh * 8);
      const effTop = reg.headerBottom === -Infinity && A.length ? A[0] - Math.max(pitch * 0.6, lh * 3) : topLimit;
      const content = items.filter(it => it.col && !isHeading(it) && !BOILERPLATE_RE.test(it.text) && it.yc >= effTop && nearestAnchor(it.yc).d <= maxDist);

      // assign every content segment to one anchor
      const assign = new Map();
      for (const c of rcols) {
        if (c.cls.role === 'price') continue;
        const colItems = content.filter(it => it.col === c);
        if (!colItems.length) continue;
        if (['model', 'part', 'sku', 'index'].includes(c.cls.role)) { colItems.forEach(it => assign.set(it, nearestAnchor(it.yc).i)); continue; }
        dpAssign(colItems, A, { pitch, lh }).forEach((ai, it) => assign.set(it, ai));
      }

      for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        const prevY = i > 0 ? A[i - 1] : -Infinity;
        for (const h of headingYs) if (h.y > prevY && h.y < a.yc) section = h.text;
        const mine = content.filter(it => assign.get(it) === i);
        const rec = { ids: {}, altIds: [], name: '', descLines: [], specs: {}, prices: [], images: [], section, source: { page: page.index + 1, y: Math.round(a.yc) } };
        // ids: nearest to anchor per column
        for (const c of idCols) {
          const cand = mine.filter(it => it.col === c).sort((p, q) => Math.abs(p.yc - a.yc) - Math.abs(q.yc - a.yc));
          if (!cand.length) continue;
          if (c.cls.role === 'namemodel') {
            const text = cand.sort((p, q) => p.yc - q.yc || p.x0 - q.x0).map(x => norm(x.text)).join(' ');
            const tok = extractModelToken(text);
            if (tok) rec.ids.model = tok;
            rec.name = norm(text.replace(/([A-Za-z0-9])-\s+(?=[A-Za-z0-9])/g, '$1-').replace(tok || '\u0000', ' '));
          } else {
            const idc = [...cand.filter(x => isIdLike(norm(x.text))), ...cand.filter(x => !isIdLike(norm(x.text)) && c.cls.role === 'model' && norm(x.text).length <= 40 && !/^(un)?managed?$/i.test(norm(x.text)))];
            if (!idc.length) continue;
            const primary = norm(idc[0].text);
            rec.ids[c.cls.role] = primary;
            if (c.cls.role === 'model') { const all = cand.sort((p, q) => p.yc - q.yc || p.x0 - q.x0).map(x => norm(x.text)); if (all.length > 1) rec.modelText = all.join(' '); }
            for (const x of idc.slice(1)) { const t = norm(x.text); if (t !== primary && isIdLike(t)) rec.altIds.push({ type: c.cls.role, value: t }); }
          }
        }
        // prices: nearest value per price column
        const usedCols = new Set();
        const pv = [...a.vals].sort((p, q) => Math.abs((p.s.y0 + p.s.y1) / 2 - a.yc) - Math.abs((q.s.y0 + q.s.y1) / 2 - a.yc));
        for (const v of pv) {
          if (usedCols.has(v.c)) continue; usedCols.add(v.c);
          const p = parsePrice(v.s.text);
          rec.prices.push({ tier: v.c.cls.tier, vat: p.vat || v.c.cls.vat, value: p.value, label: v.c.label });
        }
        // other columns
        for (const c of rcols) {
          const role = c.cls.role;
          if (['price', 'model', 'part', 'sku', 'namemodel', 'image', 'ignore', 'index', 'vatamount'].includes(role)) continue;
          const parts = mine.filter(it => it.col === c).sort((p, q) => p.yc - q.yc || p.x0 - q.x0).map(it => norm(it.text)).filter(Boolean);
          if (!parts.length) continue;
          if (role === 'desc') rec.descLines.push(...parts);
          else if (role === 'name') rec.name = joinWrapped(parts);
          else if (role === 'spec') rec.specs[c.cls.key] = joinWrapped(parts);
          else if (role === 'warranty') rec.warranty = joinWrapped(parts);
          else if (role === 'stock') rec.stock = joinWrapped(parts);
          else if (role === 'category') rec.category = joinWrapped(parts);
          else if (role === 'series') rec.series = joinWrapped(parts);
          else if (role === 'brand') rec.brand = joinWrapped(parts);
        }
        // images: pictures in the image column whose nearest anchor is this one
        const imgs = (page.images || []).filter(im => {
          const cy = (im.y0 + im.y1) / 2, cx = (im.x0 + im.x1) / 2;
          if (cy < topLimit || im.w < 16 || im.h < 16) return false;
          const na = nearestAnchor(cy);
          if (na.i !== i || na.d > maxDist) return false;
          // only pictures placed in a declared picture/image column are product images (others are logos/banners)
          return !!imageCol && cx >= imageCol.zx0 - 20 && cx < imageCol.zx1 + 20;
        }).sort((p, q) => (q.x1 - q.x0) * (q.y1 - q.y0) - (p.x1 - p.x0) * (p.y1 - p.y0));
        rec.images = imgs.slice(0, 3).map(im => im.ref);
        if (!rec.ids.model && !rec.ids.part && !rec.ids.sku && !rec.name && !rec.descLines.length) {
          if (rec.prices.length) warnings.push(`Page ${page.index + 1}: price row at y=${Math.round(a.yc)} has no identifiable product`);
          continue;
        }
        records.push(rec);
      }
    }
  }
  return { records, titleText, warnings, headersSeen };
}

function rowsHaveIdNear(items, col, yc, lh) {
  return items.some(it => it.col === col && Math.abs(it.yc - yc) > 0.5 && Math.abs(it.yc - yc) < lh * 0.5 && isIdLike(norm(it.text)));
}

// Join wrapped cell fragments: "WINDOWS_11_" + "HOME_64_SL" → "WINDOWS_11_HOME_64_SL"; otherwise with a space.
function joinWrapped(parts) {
  let out = '';
  for (const p of parts) {
    if (!out) out = p;
    else if (/[_\-/]$/.test(out) || /^[_\-/]/.test(p)) out += p;
    else out += ' ' + p;
  }
  return out;
}

module.exports = { parseLayout, joinWrapped, dpAssign: (...a) => dpAssign(...a) };

// Assign a column's segments to row anchors as contiguous vertical blocks (Excel-exported tables put a
// cell's lines around the row's anchor line). Rules:
//  - gap-separated groups of lines are atomic cell blocks (unless a group spans two or more anchors)
//  - a line lying on an anchor's row is pinned to that anchor
//  - a block may not reach past the neighbouring anchors' row lines
//  - cost = (block centre − anchor)² + weak nearest-anchor prior; leaving an anchor empty costs (0.4·pitch)²
// Returns Map(item → anchorIndex).
function dpAssign(colItems, A, opts = {}) {
  const lh = opts.lh || 8;
  const pitch = opts.pitch || lh * 6;
  const pinTol = lh * 0.45;
  const nearestIdx = y => { let bi = -1, bd = Infinity; A.forEach((a, i) => { const d = Math.abs(a - y); if (d < bd) { bd = d; bi = i; } }); return { i: bi, d: bd }; };
  let units = [];
  for (const it of [...colItems].sort((p, q) => p.yc - q.yc || p.x0 - q.x0)) {
    const last = units[units.length - 1];
    if (last && Math.abs(last.yc - it.yc) < 0.8) { last.items.push(it); last.y0 = Math.min(last.y0, it.y0); last.y1 = Math.max(last.y1, it.y1); }
    else units.push({ yc: it.yc, y0: it.y0, y1: it.y1, items: [it] });
  }
  units.forEach(u => { const n = nearestIdx(u.yc); u.pin = n.d < pinTol ? n.i : -1; });
  if (units.length > 2) {
    const sp = median(units.slice(1).map((u, i) => u.yc - units[i].yc));
    const blocks = [];
    for (const u of units) {
      const last = blocks[blocks.length - 1];
      if (last && u.yc - last[last.length - 1].yc <= sp * 1.6) last.push(u); else blocks.push([u]);
    }
    const merged = [];
    for (const b of blocks) {
      const y0 = b[0].y0, y1 = b[b.length - 1].y1;
      const pins = new Set(b.map(u => u.pin).filter(p => p >= 0));
      if (b.length === 1 || pins.size > 1 || A.filter(a => a > y0 && a < y1).length >= 2) merged.push(...b);
      else merged.push({ yc: (b[0].yc + b[b.length - 1].yc) / 2, y0, y1, items: b.flatMap(x => x.items), pin: pins.size ? [...pins][0] : -1 });
    }
    units = merged;
  }
  const n = units.length, m = A.length;
  const out = new Map();
  if (m === 1) { units.forEach(u => u.items.forEach(it => out.set(it, 0))); return out; }
  const INF = 1e15;
  const EMPTY = (0.4 * pitch) ** 2;
  const P1 = new Float64Array(n + 1), P2 = new Float64Array(n + 1);
  units.forEach((u, i) => { P1[i + 1] = P1[i] + u.yc; P2[i + 1] = P2[i] + u.yc * u.yc; });
  const lo = new Float64Array(m), hi = new Float64Array(m);
  for (let i = 0; i < m; i++) { lo[i] = i > 0 ? A[i - 1] : -Infinity; hi[i] = i < m - 1 ? A[i + 1] : Infinity; }
  // nearby[i]: are there any units that could belong to anchor i (if none, an empty block costs nothing)
  const nearby = A.map((a, i) => units.some(u => u.yc > lo[i] && u.yc < hi[i]));
  const cost = (i, j, k) => {
    if (j === k) return nearby[i] ? EMPTY : 0;
    if (units[j].yc < lo[i] || units[k - 1].yc > hi[i]) return INF;
    for (let u = j; u < k; u++) if (units[u].pin >= 0 && units[u].pin !== i) return INF;
    const c = (units[j].y0 + units[k - 1].y1) / 2 - A[i];
    const cnt = k - j, s1 = P1[k] - P1[j], s2 = P2[k] - P2[j];
    return c * c + 0.05 * (s2 - 2 * A[i] * s1 + cnt * A[i] * A[i]);
  };
  const dp = Array.from({ length: m }, () => new Float64Array(n + 1).fill(INF * 10));
  const from = Array.from({ length: m }, () => new Int32Array(n + 1).fill(0));
  for (let k = 0; k <= n; k++) dp[0][k] = cost(0, 0, k);
  for (let i = 1; i < m; i++) {
    for (let k = 0; k <= n; k++) {
      let best = Infinity, bj = 0;
      for (let j = 0; j <= k; j++) { const v = dp[i - 1][j] + cost(i, j, k); if (v < best) { best = v; bj = j; } }
      dp[i][k] = best; from[i][k] = bj;
    }
  }
  let k = n;
  for (let i = m - 1; i >= 0; i--) {
    const j = i === 0 ? 0 : from[i][k];
    for (let u = j; u < k; u++) units[u].items.forEach(it => out.set(it, i));
    k = j;
  }
  return out;
}
