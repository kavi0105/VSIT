// OCR for screenshots / photos / scanned pages using tesseract.js.
// Produces positioned "cell" segments compatible with the layout parser.
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const { CACHE_DIR } = require('./paths');

let workerPromise = null;
async function getWorker() {
  if (!workerPromise) {
    const { createWorker } = require('tesseract.js');
    const cachePath = path.join(CACHE_DIR, 'tesseract');
    fs.mkdirSync(cachePath, { recursive: true });
    workerPromise = createWorker('eng', 1, { cachePath, logger: () => {} }).then(async w => {
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }); // uniform block: best for table screenshots
      return w;
    });
  }
  return workerPromise;
}

async function terminate() {
  if (workerPromise) { const w = await workerPromise; await w.terminate(); workerPromise = null; }
}

/**
 * OCR an image buffer. Returns { width, height, segments:[{x0,y0,x1,y1,text,size}], text, confidence }
 * Words on the same OCR line are joined into one segment unless separated by a wide gap (table cell boundary).
 */
async function ocrImage(buffer, opts = {}) {
  const meta = await sharp(buffer).metadata();
  const scale = meta.width && meta.width < 2200 ? 2 : 1;
  const { data: raw, info } = await sharp(buffer).resize({ width: Math.round(meta.width * scale) }).grayscale().normalise().raw().toBuffer({ resolveWithObject: true });
  const prepared = await sharp(removeGridLines(raw, info.width, info.height, 140, opts.binarize !== false), { raw: { width: info.width, height: info.height, channels: 1 } }).png().toBuffer();
  const worker = await getWorker();
  const { data } = await worker.recognize(prepared, {}, { blocks: true, text: true });
  const segments = [];
  const words = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const ws = (l.words || []).map(w => ({ ...w, text: String(w.text || '').replace(/^[|\[\]{}]+|[|\[\]{}]+$/g, '') })).filter(w => w.text.trim() && /[A-Za-z0-9]/.test(w.text) && w.confidence > 20);
    if (!ws.length) continue;
    const h = Math.max(1, ...ws.map(w => w.bbox.y1 - w.bbox.y0));
    let cur = null;
    for (const w of ws) {
      words.push(w);
      const gap = cur ? w.bbox.x0 - cur.x1 : 0;
      if (cur && gap < h * 1.1) { cur.text += ' ' + w.text; cur.x1 = w.bbox.x1; cur.y0 = Math.min(cur.y0, w.bbox.y0); cur.y1 = Math.max(cur.y1, w.bbox.y1); cur.conf.push(w.confidence); }
      else { if (cur) segments.push(cur); cur = { x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1, text: w.text, size: h, conf: [w.confidence] }; }
    }
    if (cur) segments.push(cur);
  }
  // convert back to original image coordinates
  for (const s of segments) { s.x0 /= scale; s.x1 /= scale; s.y0 /= scale; s.y1 /= scale; s.size /= scale; s.ocrConfidence = Math.round(s.conf.reduce((a, b) => a + b, 0) / s.conf.length); delete s.conf; }
  const confidence = words.length ? Math.round(words.reduce((a, w) => a + w.confidence, 0) / words.length) : 0;
  return { width: meta.width, height: meta.height, segments, text: data.text || '', confidence };
}

// Whiten long horizontal / vertical dark runs (table borders) so they don't confuse the recogniser.
function removeGridLines(buf, w, h, thr = 140, binarize = true) {
  const out = Buffer.from(buf);
  // rows that are mostly dark are filled header/section bands with light text: invert them first
  if (binarize) for (let y = 0; y < h; y++) {
    let dark = 0;
    for (let x = 0; x < w; x++) if (buf[y * w + x] < thr) dark++;
    if (dark > w * 0.5) for (let x = 0; x < w; x++) out[y * w + x] = 255 - buf[y * w + x];
  }
  if (binarize) for (let i = 0; i < out.length; i++) out[i] = out[i] < 150 ? 0 : 255; // binarise (grey bands → white)
  buf = Buffer.from(out);
  const runH = Math.round(w * 0.06), runV = binarize ? Math.max(40, Math.round(h * 0.02)) : Math.round(h * 0.04);
  for (let y = 0; y < h; y++) {
    let s = -1;
    for (let x = 0; x <= w; x++) {
      const d = x < w && buf[y * w + x] < thr;
      if (d && s < 0) s = x;
      if (!d && s >= 0) { if (x - s >= runH) out.fill(255, y * w + s, y * w + x); s = -1; }
    }
  }
  for (let x = 0; x < w; x++) {
    let s = -1;
    for (let y = 0; y <= h; y++) {
      const d = y < h && buf[y * w + x] < thr;
      if (d && s < 0) s = y;
      if (!d && s >= 0) { if (y - s >= runV) for (let k = s; k < y; k++) out[k * w + x] = 255; s = -1; }
    }
  }
  return out;
}

module.exports = { ocrImage, terminate, removeGridLines };
