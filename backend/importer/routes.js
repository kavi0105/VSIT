// Admin API for the Bulk Product Import feature. Mounted at /api/admin/import (admin JWT required).
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const jobs = require('./jobs');
const store = require('./store');
const { TAXONOMY, findCat } = require('./categories');
const { DEFAULT_PRICING } = require('./pricing');
const { SUPPLIER_FILES_DIR, PRICE_LISTS_DIR } = require('./paths');

const ALLOWED_EXT = ['.pdf', '.xlsx', '.xlsm', '.xls', '.csv', '.jpg', '.jpeg', '.png', '.webp'];
const MAX_FILE_MB = 60;
const MAX_FILES = 60;

function sniffOk(file, buf) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.pdf') return buf.slice(0, 4).toString() === '%PDF';
  if (ext === '.xlsx' || ext === '.xlsm') return buf[0] === 0x50 && buf[1] === 0x4b;
  if (ext === '.xls') return buf.length >= 4 && buf.readUInt32BE(0) === 0xd0cf11e0;
  if (ext === '.csv') return !buf.slice(0, 4096).includes(0); // text, no NUL bytes
  if (ext === '.jpg' || ext === '.jpeg') return buf[0] === 0xff && buf[1] === 0xd8;
  if (ext === '.png') return buf.slice(1, 4).toString() === 'PNG';
  if (ext === '.webp') return buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP';
  return false;
}

const safeName = n => path.basename(String(n)).replace(/[^\w.\- ()&]+/g, '_').slice(0, 150);

function listPriceLists() {
  const out = [];
  if (!fs.existsSync(PRICE_LISTS_DIR)) return out;
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (ALLOWED_EXT.includes(path.extname(e.name).toLowerCase())) {
        const st = fs.statSync(p);
        out.push({ name: path.relative(PRICE_LISTS_DIR, p).replace(/\\/g, '/'), size: st.size, modified: st.mtime.toISOString(), path: p });
      }
    }
  };
  walk(PRICE_LISTS_DIR);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function maskSettings(s) {
  const c = JSON.parse(JSON.stringify(s));
  if (c.imageSearch && c.imageSearch.apiKey) c.imageSearch.apiKey = '••••' + c.imageSearch.apiKey.slice(-4);
  return c;
}

function jobSummary(job) {
  const { items, logs, ...rest } = job;
  rest.itemCount = (items || []).length;
  rest.selectedCount = (items || []).filter(x => x.selected && x.action !== 'skip').length;
  rest.files = (rest.files || []).map(({ storedPath, ...f }) => f); // never expose server paths
  rest.suppliers = [...new Set((items || []).flatMap(x => x.offers.map(o => o.supplier)))].sort();
  rest.logs = (logs || []).slice(-200);
  return rest;
}

function filterItems(items, q) {
  let list = items;
  const f = q.filter || 'all';
  if (f === 'new') list = list.filter(x => x.action === 'new');
  else if (f === 'update') list = list.filter(x => x.action === 'update');
  else if (f === 'skip') list = list.filter(x => x.action === 'skip');
  else if (f === 'review') list = list.filter(x => x.needsReview);
  else if (f === 'conflicts') list = list.filter(x => x.flags.includes('conflicting-prices'));
  else if (f === 'duplicates') list = list.filter(x => x.flags.includes('possible-duplicate') || x.flags.includes('possible-existing-match') || x.flags.includes('possible-duplicate-row-different-price'));
  else if (f === 'noimage') list = list.filter(x => !x.images.length);
  else if (f === 'noprice') list = list.filter(x => !x.offers.some(o => Object.keys(o.prices).length));
  else if (f === 'pricechange') list = list.filter(x => (x.priceChanges || []).length);
  else if (f === 'multisupplier') list = list.filter(x => x.supplierCount > 1);
  else if (f === 'errors') list = list.filter(x => x.commitError);
  if (q.cat) list = list.filter(x => x.cat === q.cat);
  if (q.supplier) list = list.filter(x => x.offers.some(o => o.supplier === q.supplier));
  if (q.file) list = list.filter(x => x.sourceRefs.some(s => s.file === q.file));
  if (q.search) {
    const s = String(q.search).toLowerCase();
    list = list.filter(x => [x.title, x.brand, x.model, x.partNumber, x.sku, x.subcategory].filter(Boolean).join(' ').toLowerCase().includes(s));
  }
  return list;
}

function itemView(x, jobId, token) {
  const img = im => `/api/admin/import/jobs/${jobId}/images/${encodeURIComponent(im.ref)}?token=${encodeURIComponent(token)}`;
  return { ...x, images: x.images.map(im => ({ ...im, url: img(im) })) };
}

module.exports = function importRouter({ requireAuth, jwtVerify }) {
  const router = express.Router();

  // images are loaded by <img> tags, which cannot send an Authorization header → allow ?token=
  router.get('/jobs/:id/images/:ref', (req, res) => {
    try { jwtVerify(req.query.token || String(req.headers.authorization || '').replace(/^Bearer /, '')); }
    catch { return res.status(401).end(); }
    const ref = path.basename(req.params.ref);
    if (!/^[a-f0-9]{8,64}\.(png|jpe?g|gif|bmp|webp)$/i.test(ref)) return res.status(400).end();
    let p;
    try { p = path.join(store.jobDir(req.params.id), 'images', ref); } catch { return res.status(400).end(); }
    if (!fs.existsSync(p)) return res.status(404).end();
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(p);
  });

  router.use(requireAuth);

  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        const dir = path.join(SUPPLIER_FILES_DIR, new Date().toISOString().slice(0, 10));
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      },
      filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName(file.originalname)}`),
    }),
    limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: MAX_FILES },
    fileFilter: (req, file, cb) => {
      const ok = ALLOWED_EXT.includes(path.extname(file.originalname).toLowerCase());
      cb(ok ? null : Object.assign(new Error(`File type not allowed: ${file.originalname}`), { status: 400 }), ok);
    },
  });

  // ── reference data
  router.get('/categories', (req, res) => res.json(TAXONOMY));
  router.get('/settings', (req, res) => res.json({ settings: maskSettings(store.settings.read()), defaults: { pricing: DEFAULT_PRICING } }));
  router.put('/settings', (req, res) => {
    const cur = store.settings.read();
    const b = req.body || {};
    const next = { ...cur };
    if (b.pricing) {
      const p = { ...cur.pricing };
      if (['none', 'mrp', 'markup', 'margin'].includes(b.pricing.mode)) p.mode = b.pricing.mode;
      if (['dealer', 'wholesale', 'mrp', 'list'].includes(b.pricing.basis)) p.basis = b.pricing.basis;
      if (['excl', 'incl', 'unstated'].includes(b.pricing.basisVat)) p.basisVat = b.pricing.basisVat;
      if (['excl', 'incl', 'unstated'].includes(b.pricing.mrpVat)) p.mrpVat = b.pricing.mrpVat;
      for (const k of ['markupPercent', 'marginPercent', 'vatPercent', 'rounding']) if (b.pricing[k] !== undefined) { const v = Number(b.pricing[k]); if (Number.isFinite(v) && v >= 0 && v < 1000) p[k] = v; }
      if (b.pricing.addVatWhenExcluded !== undefined) p.addVatWhenExcluded = !!b.pricing.addVatWhenExcluded;
      if (b.pricing.preferredSupplier !== undefined) p.preferredSupplier = String(b.pricing.preferredSupplier || '').slice(0, 120);
      next.pricing = p;
    }
    if (b.includeHiddenSheets !== undefined) next.includeHiddenSheets = !!b.includeHiddenSheets;
    if (b.autoSelectFlagged !== undefined) next.autoSelectFlagged = !!b.autoSelectFlagged;
    if (b.maxImagesPerProduct !== undefined) next.maxImagesPerProduct = Math.min(6, Math.max(1, Number(b.maxImagesPerProduct) || 3));
    if (Array.isArray(b.supplierAliases)) next.supplierAliases = b.supplierAliases.filter(a => a && a.match && a.name).map(a => ({ match: String(a.match).toLowerCase().slice(0, 80), name: String(a.name).slice(0, 120) }));
    if (Array.isArray(b.categoryRules)) {
      next.categoryRules = [];
      for (const r of b.categoryRules) {
        if (!r || !r.pattern || !findCat(r.cat)) continue;
        try { new RegExp(r.pattern, 'i'); } catch { return res.status(400).json({ error: `Invalid pattern: ${r.pattern}` }); }
        next.categoryRules.push({ pattern: String(r.pattern).slice(0, 200), cat: r.cat, sub: findCat(r.cat).subs.includes(r.sub) ? r.sub : findCat(r.cat).subs[0] });
      }
    }
    if (b.imageSearch) {
      const s = { ...cur.imageSearch };
      if (['none', 'google-cse'].includes(b.imageSearch.provider)) s.provider = b.imageSearch.provider;
      if (typeof b.imageSearch.apiKey === 'string' && !b.imageSearch.apiKey.startsWith('••••')) s.apiKey = b.imageSearch.apiKey.trim();
      if (typeof b.imageSearch.cx === 'string') s.cx = b.imageSearch.cx.trim();
      if (b.imageSearch.officialDomains && typeof b.imageSearch.officialDomains === 'object') {
        s.officialDomains = {};
        for (const [brand, list] of Object.entries(b.imageSearch.officialDomains)) {
          s.officialDomains[String(brand).slice(0, 40)] = (Array.isArray(list) ? list : String(list).split(/[,\s]+/)).map(d => String(d).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(d => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)).slice(0, 10);
        }
      }
      next.imageSearch = s;
    }
    store.settings.write(next);
    res.json({ settings: maskSettings(next) });
  });

  // ── supplier price lists already in the project's /price-lists folder
  router.get('/price-lists', (req, res) => res.json(listPriceLists().map(({ path: p, ...f }) => f)));

  // ── create jobs
  router.post('/jobs/scan', (req, res) => {
    const all = listPriceLists();
    const wanted = Array.isArray(req.body.files) && req.body.files.length ? new Set(req.body.files) : null;
    const files = all.filter(f => !wanted || wanted.has(f.name)).map(f => ({ originalName: f.name, storedPath: f.path, size: f.size, fileDate: f.modified.slice(0, 10) }));
    if (!files.length) return res.status(400).json({ error: 'No price list files found' });
    const job = jobs.createJob({ files, source: 'price-lists-folder', createdBy: req.admin.username, supplierOverrides: req.body.supplierOverrides || {} });
    res.status(202).json(jobSummary(job));
  });

  router.post('/jobs/upload', (req, res) => {
    upload.array('files', MAX_FILES)(req, res, err => {
      const cleanup = () => (req.files || []).forEach(f => fs.unlink(f.path, () => {}));
      if (err) { cleanup(); return res.status(err.status || 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `A file is larger than ${MAX_FILE_MB} MB` : err.message }); }
      if (!req.files || !req.files.length) return res.status(400).json({ error: 'No files uploaded' });
      for (const f of req.files) {
        const fd = fs.openSync(f.path, 'r'); const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0); fs.closeSync(fd);
        if (!sniffOk(f.originalname, head)) { cleanup(); return res.status(400).json({ error: `"${f.originalname}" does not look like a valid ${path.extname(f.originalname)} file` }); }
      }
      let overrides = {};
      try { overrides = req.body.supplierOverrides ? JSON.parse(req.body.supplierOverrides) : {}; } catch { /* ignore */ }
      const files = req.files.map(f => ({ originalName: safeName(f.originalname), storedPath: f.path, size: f.size, fileDate: new Date().toISOString().slice(0, 10) }));
      const job = jobs.createJob({ files, source: 'upload', createdBy: req.admin.username, supplierOverrides: overrides });
      res.status(202).json(jobSummary(job));
    });
  });

  // ── jobs
  router.get('/jobs', (req, res) => res.json(store.history.read()));
  router.get('/jobs/:id', (req, res) => {
    const job = store.readJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(jobSummary(job));
  });
  router.get('/jobs/:id/items', (req, res) => {
    const job = store.readJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    const list = filterItems(job.items || [], req.query);
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    res.json({ total: list.length, offset, limit, items: list.slice(offset, offset + limit).map(x => itemView(x, job.id, token)) });
  });
  router.patch('/jobs/:id/items', (req, res, next) => {
    try {
      const patches = Array.isArray(req.body.patches) ? req.body.patches : [req.body];
      const job = jobs.updateItems(req.params.id, patches);
      const ids = new Set(patches.map(p => p.itemId));
      const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
      res.json({ ok: true, selectedCount: job.items.filter(x => x.selected && x.action !== 'skip').length, items: ids.has('*') ? [] : job.items.filter(x => ids.has(x.id)).map(x => itemView(x, job.id, token)) });
    } catch (e) { next(e); }
  });
  // select / deselect every item matching the current filter
  router.post('/jobs/:id/select', (req, res, next) => {
    try {
      const job = store.readJob(req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found' });
      const ids = filterItems(job.items, req.body || {}).map(x => x.id);
      const updated = jobs.updateItems(req.params.id, ids.map(itemId => ({ itemId, selected: !!req.body.selected })));
      res.json({ ok: true, changed: ids.length, selectedCount: updated.items.filter(x => x.selected && x.action !== 'skip').length });
    } catch (e) { next(e); }
  });
  router.post('/jobs/:id/recalc', (req, res, next) => { try { const j = jobs.recalcPrices(req.params.id); res.json(jobSummary(j)); } catch (e) { next(e); } });
  router.post('/jobs/:id/commit', (req, res, next) => { try { const j = jobs.commitJob(req.params.id, { itemIds: req.body.itemIds }, req.admin.username); res.status(202).json(jobSummary(j)); } catch (e) { next(e); } });
  router.post('/jobs/:id/rollback', (req, res, next) => { try { res.json(jobSummary(jobs.rollbackJob(req.params.id))); } catch (e) { next(e); } });
  router.post('/jobs/:id/retry-images', (req, res, next) => { try { res.status(202).json(jobSummary(jobs.retryImages(req.params.id))); } catch (e) { next(e); } });
  router.get('/jobs/:id/export', (req, res, next) => {
    try {
      const out = jobs.exportJob(req.params.id, req.query.format === 'csv' ? 'csv' : 'xlsx');
      res.set('Content-Type', out.type);
      res.set('Content-Disposition', `attachment; filename="import-${req.params.id}.${out.ext}"`);
      res.send(out.buffer);
    } catch (e) { next(e); }
  });
  router.delete('/jobs/:id', (req, res, next) => {
    try {
      const job = store.readJob(req.params.id);
      if (!job) return res.status(404).json({ error: 'Job not found' });
      if (['extracting', 'committing', 'queued'].includes(job.status)) return res.status(409).json({ error: 'Job is still running' });
      if (job.status === 'committed') return res.status(409).json({ error: 'Committed imports are kept for rollback; roll back first to discard' });
      fs.rmSync(store.jobDir(job.id), { recursive: true, force: true });
      store.history.write(store.history.read().filter(h => h.id !== job.id));
      res.json({ ok: true }); // uploaded supplier files are kept (never deleted)
    } catch (e) { next(e); }
  });

  router.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    res.status(err.status || 500).json({ error: err.message || 'Import error' });
  });
  return router;
};
