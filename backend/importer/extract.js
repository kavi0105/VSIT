// File extraction: PDF (text layer + embedded images, OCR for scanned pages), Excel/CSV (all sheets +
// embedded pictures), and image files (OCR). Produces raw records via the layout / grid parsers.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseLayout } = require('./layout');
const { parseGrid } = require('./grid');

const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');

function detectKind(filePath, head) {
  const ext = path.extname(filePath).toLowerCase();
  if (head.slice(0, 4).toString() === '%PDF') return 'pdf';
  if (['.xlsx', '.xlsm'].includes(ext) && head[0] === 0x50 && head[1] === 0x4b) return 'xlsx';
  if (ext === '.xls' && head.readUInt32BE(0) === 0xd0cf11e0) return 'xls';
  if (ext === '.csv') return 'csv';
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) return 'image';
  return null;
}

function saveImage(imagesDir, buf, ext) {
  const name = `${sha1(buf)}.${ext}`;
  const p = path.join(imagesDir, name);
  if (!fs.existsSync(p)) fs.writeFileSync(p, buf);
  return name;
}

async function extractPdf(filePath, imagesDir, log) {
  const mupdf = await import('mupdf');
  const doc = mupdf.Document.openDocument(fs.readFileSync(filePath), 'application/pdf');
  const pages = [];
  let ocrPages = 0, imagesExtracted = 0;
  const n = doc.countPages();
  for (let i = 0; i < n; i++) {
    const page = doc.loadPage(i);
    const [bx0, by0, bx1, by1] = page.getBounds();
    const st = page.toStructuredText('preserve-images');
    const json = JSON.parse(st.asJSON());
    const segments = [];
    for (const b of json.blocks) {
      if (b.type !== 'text') continue;
      for (const l of b.lines || []) {
        const text = (l.text || '').replace(/\uFFFD/g, '').trim();
        if (!text) continue;
        segments.push({ x0: l.bbox.x, y0: l.bbox.y, x1: l.bbox.x + l.bbox.w, y1: l.bbox.y + l.bbox.h, text, size: l.font ? l.font.size : 0, bold: !!(l.font && /bold/i.test(l.font.weight + ' ' + l.font.name)) });
      }
    }
    const images = [];
    st.walk({
      onImageBlock(bbox, transform, image) {
        try {
          const w = image.getWidth(), h = image.getHeight();
          if (w < 16 || h < 16) return;
          const png = Buffer.from(image.toPixmap().asPNG());
          const ref = saveImage(imagesDir, png, 'png');
          imagesExtracted++;
          images.push({ x0: bbox[0], y0: bbox[1], x1: bbox[2], y1: bbox[3], ref, w, h });
        } catch (e) { /* unsupported image encoding — skip */ }
      }
    });
    const textChars = segments.reduce((a, s) => a + s.text.length, 0);
    const pageArea = (bx1 - bx0) * (by1 - by0);
    const bigImage = images.some(im => (im.x1 - im.x0) * (im.y1 - im.y0) > pageArea * 0.4);
    if (textChars < 40 && (bigImage || images.length === 0)) {
      // scanned page → render and OCR
      const { ocrImage } = require('./ocr');
      const scale = 2.5;
      const pix = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
      const res = await ocrImage(Buffer.from(pix.asPNG()));
      for (const s of res.segments) segments.push({ ...s, x0: s.x0 / scale, x1: s.x1 / scale, y0: s.y0 / scale, y1: s.y1 / scale, size: s.size / scale, ocr: true });
      ocrPages++;
      log && log(`OCR page ${i + 1} (confidence ${res.confidence}%)`);
    }
    pages.push({ index: i, width: bx1 - bx0, height: by1 - by0, segments, images });
  }
  const parsed = parseLayout(pages);
  return { ...parsed, pageCount: n, ocrPages, imagesExtracted };
}

async function extractImageFile(filePath, imagesDir, log) {
  const { ocrImage } = require('./ocr');
  const buf = fs.readFileSync(filePath);
  // two preprocessing variants (binarised / greyscale); keep the one that yields more priced rows
  let res = null, parsed = null, best = -1;
  for (const binarize of [true, false]) {
    const r = await ocrImage(buf, { binarize });
    const p = parseLayout([{ index: 0, width: r.width, height: r.height, segments: r.segments.map(s => ({ ...s, ocr: true })), images: [] }]);
    const score = p.records.filter(x => x.prices.length).length * 1000 + r.confidence;
    if (score > best) { best = score; res = r; parsed = p; }
  }
  log && log(`OCR image (confidence ${res.confidence}%)`);
  const out = { ...parsed, pageCount: 1, ocrPages: 1, imagesExtracted: 0, ocrConfidence: res.confidence };
  if (!parsed.records.length) {
    // not a price list: treat as a product photo (matched to a product by its file name)
    const ref = saveImage(imagesDir, buf, path.extname(filePath).slice(1).toLowerCase().replace('jpeg', 'jpg'));
    out.productPhoto = { ref, nameHint: path.basename(filePath, path.extname(filePath)) };
  }
  return out;
}

async function extractWorkbook(filePath, kind, imagesDir, opts, log) {
  const XLSX = require('xlsx');
  const wb = XLSX.read(fs.readFileSync(filePath), { type: 'buffer', cellDates: false });
  const hidden = new Map(((wb.Workbook || {}).Sheets || []).map(s => [s.name, !!s.Hidden]));
  // embedded pictures (xlsx only)
  const picturesBySheet = new Map();
  let imagesExtracted = 0;
  if (kind === 'xlsx') {
    try {
      const ExcelJS = require('exceljs');
      const ewb = new ExcelJS.Workbook();
      await ewb.xlsx.readFile(filePath);
      ewb.eachSheet(ws => {
        const list = [];
        for (const im of ws.getImages()) {
          const media = ewb.getImage(Number(im.imageId));
          if (!media || !media.buffer) continue;
          const ext = (media.extension || 'png').toLowerCase().replace('jpeg', 'jpg');
          if (!['png', 'jpg', 'gif', 'bmp', 'webp'].includes(ext)) continue;
          const ref = saveImage(imagesDir, Buffer.from(media.buffer), ext);
          imagesExtracted++;
          list.push({ row: Math.round(im.range.tl.nativeRow ?? im.range.tl.row), col: Math.round(im.range.tl.nativeCol ?? im.range.tl.col), ref });
        }
        picturesBySheet.set(ws.name, list);
      });
    } catch (e) { log && log(`Picture extraction failed: ${e.message}`); }
  }
  const all = { records: [], titleText: '', warnings: [], headersSeen: [], sheets: [] };
  for (const name of wb.SheetNames) {
    if (hidden.get(name) && !opts.includeHiddenSheets) { all.warnings.push(`Sheet "${name}" is hidden — skipped (enable "include hidden sheets" in settings to read it)`); all.sheets.push({ name, skipped: 'hidden' }); continue; }
    const ws = wb.Sheets[name];
    if (!ws['!ref']) continue;
    const range = XLSX.utils.decode_range(ws['!ref']);
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true, range: { s: { r: 0, c: 0 }, e: range.e } });
    for (const m of ws['!merges'] || []) {
      const v = (rows[m.s.r] || [])[m.s.c];
      if (v === '' || v === undefined) continue;
      for (let r = m.s.r; r <= m.e.r; r++) { rows[r] = rows[r] || []; for (let c = m.s.c; c <= m.e.c; c++) if (rows[r][c] === '' || rows[r][c] === undefined) rows[r][c] = v; }
    }
    // date serials in the title area (e.g. a cell formatted as a date above the table)
    let dateHints = '';
    for (let r = 0; r < Math.min(rows.length, 12); r++) for (const v of rows[r] || []) if (typeof v === 'number' && v > 43000 && v < 55000 && Number.isInteger(v)) { const d = XLSX.SSF.parse_date_code(v); dateHints += ` DATE ${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`; }
    const res = parseGrid(rows, picturesBySheet.get(name) || [], { sheet: name });
    all.records.push(...res.records);
    all.titleText += `[${name}] ` + res.titleText + dateHints + '\n';
    all.warnings.push(...res.warnings);
    all.headersSeen.push(...res.headersSeen.map(h => `[${name}] ${h}`));
    all.sheets.push({ name, records: res.records.length });
  }
  return { ...all, pageCount: wb.SheetNames.length, ocrPages: 0, imagesExtracted };
}

async function extractFile(filePath, imagesDir, opts = {}, log) {
  fs.mkdirSync(imagesDir, { recursive: true });
  const head = Buffer.alloc(8);
  const fd = fs.openSync(filePath, 'r'); fs.readSync(fd, head, 0, 8, 0); fs.closeSync(fd);
  const kind = detectKind(filePath, head);
  if (!kind) throw new Error('Unsupported or mismatched file type');
  let res;
  if (kind === 'pdf') res = await extractPdf(filePath, imagesDir, log);
  else if (kind === 'image') res = await extractImageFile(filePath, imagesDir, log);
  else res = await extractWorkbook(filePath, kind, imagesDir, opts, log);
  return { kind, ...res };
}

module.exports = { extractFile, detectKind };
