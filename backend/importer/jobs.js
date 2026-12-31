// Import job orchestration: background extraction → preview (dry run) → commit (drafts) → rollback.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const store = require('./store');
const { detectMeta } = require('./meta');
const { buildCandidate, seoFor, slugify } = require('./normalize');
const { mergeCandidates, buildExistingIndex, matchExisting, resolveOffers } = require('./dedupe');
const { computeSellingPrice } = require('./pricing');
const { saveProductImage, hamming, findOfficialImageUrls, downloadImage } = require('./images');
const { TAXONOMY, findCat } = require('./categories');
const { normalizeKey } = require('./ids');

const PLACEHOLDER = '/images/placeholder-product.svg';
const REVIEW_FLAGS = new Set(['model-missing', 'brand-unknown', 'category-uncertain', 'conflicting-prices', 'possible-duplicate', 'possible-duplicate-row-different-price', 'possible-existing-match', 'ocr-extracted-verify', 'no-price-in-source', 'suspicious-price', 'model-may-be-truncated', 'supplier-unknown', 'missing-image', 'web-image-verify-rights', 'low-resolution-image', 'model-derived-from-name', 'same-model-different-part-number', 'price-list-date-unknown', 'currency-not-lkr', 'supplier-inferred-from-related-file']);
const EDITABLE = ['title', 'brand', 'model', 'partNumber', 'sku', 'cat', 'subcategory', 'shortDescription', 'description', 'warranty', 'stockStatus', 'inStock', 'manualPrice', 'action', 'selected', 'officialPageUrl', 'specs', 'preferredSupplier', 'notes'];

let queue = Promise.resolve();
const enqueue = fn => { const p = queue.then(fn, fn); queue = p.catch(e => console.error('[import] background task failed:', e)); return p; };
const newId = () => `imp-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
const clone = o => JSON.parse(JSON.stringify(o));

function runWorker(filePath, imagesDir, opts, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'extract-worker.js'), { workerData: { filePath, imagesDir, opts } });
    const t = setTimeout(() => { w.terminate(); reject(new Error('Extraction timed out')); }, timeoutMs);
    w.once('message', m => { clearTimeout(t); w.terminate(); m.ok ? resolve(m) : reject(Object.assign(new Error(m.error), { logs: m.logs })); });
    w.once('error', e => { clearTimeout(t); reject(e); });
  });
}

function setProgress(job, stage, done, total, message) { job.progress = { stage, done, total, message, at: new Date().toISOString() }; store.writeJob(job); }

// ── create & extract ─────────────────────────────────────────────────────
function createJob({ files, source, createdBy, supplierOverrides = {} }) {
  const job = {
    id: newId(), status: 'queued', createdAt: new Date().toISOString(), createdBy, source,
    files: files.map((f, i) => ({ id: `f${i + 1}`, originalName: f.originalName, storedPath: f.storedPath, size: f.size, fileDate: f.fileDate || null, supplierOverride: supplierOverrides[f.originalName] || null, status: 'pending' })),
    progress: { stage: 'queued', done: 0, total: files.length, message: 'Waiting to start' }, items: [], errors: [], logs: [],
  };
  store.writeJob(job);
  enqueue(() => runExtraction(job.id));
  return job;
}

async function runExtraction(id) {
  const job = store.readJob(id);
  if (!job) return;
  const settings = store.settings.read();
  const imagesDir = path.join(store.jobDir(id), 'images');
  job.status = 'extracting';
  const results = [];
  try {
    for (let i = 0; i < job.files.length; i++) {
      const f = job.files[i];
      setProgress(job, 'extracting', i, job.files.length, `Reading ${f.originalName}`);
      try {
        const m = await runWorker(f.storedPath, imagesDir, { includeHiddenSheets: settings.includeHiddenSheets });
        const r = m.result;
        const meta = detectMeta(f.originalName, r.titleText || '', settings);
        if (f.supplierOverride) { meta.supplier = f.supplierOverride; meta.supplierSource = 'admin'; meta.flags = meta.flags.filter(x => !x.startsWith('supplier-')); }
        // majority model prefix (used to spot truncated model numbers)
        const prefixes = r.records.map(x => String(x.ids.model || '').match(/^[A-Z]{2,4}-/i)).filter(Boolean).map(x => x[0].toUpperCase());
        const top = Object.entries(prefixes.reduce((a, p) => (a[p] = (a[p] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1])[0];
        if (top && top[1] >= r.records.length * 0.6) meta.modelPrefixMajority = top[0];
        f.status = 'done';
        f.kind = r.kind;
        f.stats = { records: r.records.length, pages: r.pageCount, ocrPages: r.ocrPages, ocrConfidence: r.ocrConfidence || null, imagesExtracted: r.imagesExtracted, warnings: r.warnings.slice(0, 50), headers: [...new Set(r.headersSeen)].slice(0, 12), sheets: r.sheets || null };
        f.meta = meta;
        job.logs.push(...(m.logs || []).map(l => `${f.originalName}: ${l}`));
        results.push({ file: f, records: r.records, productPhoto: r.productPhoto || null });
      } catch (e) {
        f.status = 'failed'; f.error = e.message;
        job.errors.push({ file: f.originalName, error: e.message });
      }
    }
    // supplier inference from related files (same name stem + same date), flagged for review
    for (const r of results) {
      const m = r.file.meta;
      if (m.supplier !== 'Unknown supplier') continue;
      const stem = r.file.originalName.toLowerCase().split(/\s+/).slice(0, 2).join(' ');
      const rel = results.find(x => x !== r && x.file.meta.supplier !== 'Unknown supplier' && x.file.originalName.toLowerCase().startsWith(stem) && x.file.meta.priceListDate === m.priceListDate);
      if (rel) { m.supplier = rel.file.meta.supplier; m.supplierSource = 'related-file'; m.flags = m.flags.filter(x => x !== 'supplier-unknown'); m.flags.push('supplier-inferred-from-related-file'); }
    }
    setProgress(job, 'analysing', job.files.length, job.files.length, 'Detecting duplicates and matching existing products');
    buildPreview(job, results, settings);
    job.status = 'preview';
    setProgress(job, 'preview', job.files.length, job.files.length, 'Preview ready');
  } catch (e) {
    job.status = 'failed'; job.error = e.message; store.writeJob(job);
  }
}

function buildPreview(job, results, settings) {
  const cands = [];
  let rawRecords = 0;
  const photos = [];
  for (const r of results) {
    if (r.productPhoto) photos.push(r.productPhoto);
    for (const rec of r.records) {
      rawRecords++;
      const c = buildCandidate(rec, { name: r.file.originalName, meta: r.file.meta, kind: r.file.kind, sheet: rec.source.sheet }, settings);
      if (!c) continue;
      for (const o of c.offers) o.fileDate = r.file.fileDate;
      c.flags.push(...r.file.meta.flags.filter(f => REVIEW_FLAGS.has(f)));
      if (r.file.stats && r.file.stats.ocrPages && !c.flags.includes('ocr-extracted-verify')) c.flags.push('ocr-extracted-verify');
      cands.push(c);
    }
  }
  const { merged, duplicatesMerged } = mergeCandidates(cands);

  // product photos supplied as separate image files: match by model / part number in the file name
  for (const ph of photos) {
    const key = normalizeKey(ph.nameHint);
    const hit = merged.find(m => [m.model, m.partNumber].filter(Boolean).some(id => normalizeKey(id).length >= 4 && key.includes(normalizeKey(id))));
    if (hit) hit.images.unshift({ ref: ph.ref, source: 'supplied-photo', sourceFile: ph.nameHint });
  }
  // generic pictures (same picture on many unrelated products) are not product images
  const use = new Map();
  for (const m of merged) for (const im of m.images) { if (!use.has(im.ref)) use.set(im.ref, new Set()); use.get(im.ref).add(m.familyKey); }
  for (const m of merged) {
    const before = m.images.length;
    m.images = m.images.filter(im => use.get(im.ref).size <= 3);
    if (m.images.length < before) m.flags.push('generic-image-removed');
  }

  const existing = store.products.read();
  const idx = buildExistingIndex(existing);
  const offersDb = store.offers.read();
  const items = [];
  merged.forEach((m, i) => {
    const item = { id: `it${i + 1}`, ...m, selected: true, action: 'new', existingProductId: null };
    const match = matchExisting(m, idx, existing);
    if (match && !match.uncertain) {
      item.action = 'update'; item.existingProductId = match.product.id; item.existingName = match.product.name; item.matchedBy = match.how;
      // price changes against the stored active offers of the same supplier
      const old = offersDb.filter(o => o.productId === match.product.id && o.status === 'active');
      item.priceChanges = [];
      for (const o of m.offers.filter(x => x.status === 'active')) {
        const prev = old.find(x => x.supplier === o.supplier);
        if (!prev) continue;
        for (const [tier, vals] of Object.entries(o.prices)) for (const [vat, v] of Object.entries(vals)) {
          const pv = prev.prices[tier] && prev.prices[tier][vat];
          if (pv !== undefined && pv !== v) item.priceChanges.push({ supplier: o.supplier, tier, vat, old: pv, new: v });
        }
      }
      if (item.priceChanges.length) item.flags.push('price-changed');
      const ex = match.product;
      item.existingPriceConfirmed = ex.price > 0 && (ex.priceLocked || ex.priceStatus === 'approved' || ex.priceStatus === undefined);
    } else if (match && match.uncertain) {
      item.flags.push('possible-existing-match');
      item.possibleExisting = { id: match.product.id, name: match.product.name, score: match.score };
    }
    item.computedPrice = computeSellingPrice(m.offers, settings.pricing);
    item.seo = seoFor(m);
    item.slug = slugify(m.title);
    item.flags = [...new Set(item.flags)];
    item.needsReview = item.flags.some(f => REVIEW_FLAGS.has(f));
    if (!settings.autoSelectFlagged && item.needsReview) item.selected = false;
    items.push(item);
  });
  job.items = items;
  job.report = previewReport(job, rawRecords, duplicatesMerged);
}

function previewReport(job, rawRecords, duplicatesMerged) {
  const it = job.items;
  const cnt = f => it.filter(f).length;
  return {
    totalFiles: job.files.length,
    filesProcessed: job.files.filter(f => f.status === 'done').length,
    filesFailed: job.files.filter(f => f.status === 'failed').length,
    ocrFiles: job.files.filter(f => f.stats && f.stats.ocrPages).length,
    productsIdentified: rawRecords,
    uniqueProducts: it.length,
    newProducts: cnt(x => x.action === 'new'),
    existingProducts: cnt(x => x.action === 'update'),
    duplicatesMerged,
    productsWithPriceChanges: cnt(x => (x.priceChanges || []).length),
    imagesExtracted: job.files.reduce((a, f) => a + ((f.stats && f.stats.imagesExtracted) || 0), 0),
    productsWithEmbeddedImages: cnt(x => x.images.length),
    missingImages: cnt(x => !x.images.length),
    missingSpecifications: cnt(x => x.flags.includes('missing-specifications')),
    conflictingPrices: cnt(x => x.flags.includes('conflicting-prices')),
    possibleDuplicates: cnt(x => x.flags.includes('possible-duplicate') || x.flags.includes('possible-existing-match')),
    noPrice: cnt(x => !x.offers.some(o => Object.keys(o.prices).length)),
    needsReview: cnt(x => x.needsReview),
    multiSupplier: cnt(x => x.supplierCount > 1),
    imagesDownloaded: 0, placeholders: 0, failedImports: 0,
  };
}

// ── preview editing ──────────────────────────────────────────────────────
function updateItems(id, patches) {
  const job = store.readJob(id);
  if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });
  if (job.status !== 'preview') throw Object.assign(new Error(`Job is ${job.status}; only previews can be edited`), { status: 409 });
  const settings = store.settings.read();
  for (const { itemId, ...patch } of patches) {
    const items = itemId === '*' ? job.items : job.items.filter(x => x.id === itemId);
    for (const item of items) {
      for (const [k, v] of Object.entries(patch)) {
        if (!EDITABLE.includes(k)) continue;
        if (k === 'cat' && !findCat(v)) continue;
        if (k === 'manualPrice') { item.manualPrice = v === '' || v === null ? null : Math.max(0, Number(v)) || null; continue; }
        if (k === 'action' && !['new', 'update', 'skip'].includes(v)) continue;
        if (k === 'action' && v === 'update' && !item.existingProductId) continue;
        if (k === 'specs' && !Array.isArray(v)) continue;
        if (k === 'officialPageUrl' && v && !/^https?:\/\//i.test(v)) continue;
        item[k] = typeof v === 'string' ? v.slice(0, 5000) : v;
      }
      if (patch.cat && !patch.subcategory) item.subcategory = findCat(item.cat).subs[0];
      if (patch.title) { item.slug = slugify(item.title); item.seo = seoFor(item); }
      if (patch.preferredSupplier !== undefined) item.computedPrice = computeSellingPrice(item.offers, { ...settings.pricing, preferredSupplier: item.preferredSupplier || settings.pricing.preferredSupplier });
    }
  }
  store.writeJob(job);
  return job;
}

function recalcPrices(id) {
  const job = store.readJob(id);
  const settings = store.settings.read();
  for (const item of job.items) item.computedPrice = computeSellingPrice(item.offers, { ...settings.pricing, preferredSupplier: item.preferredSupplier || settings.pricing.preferredSupplier });
  store.writeJob(job);
  return job;
}

// ── commit ───────────────────────────────────────────────────────────────
function commitJob(id, { itemIds } = {}, user) {
  const job = store.readJob(id);
  if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });
  if (job.status !== 'preview') throw Object.assign(new Error(`Job is ${job.status}`), { status: 409 });
  if (itemIds) { const set = new Set(itemIds); job.items.forEach(x => { x.selected = set.has(x.id); }); }
  job.status = 'committing';
  job.committedBy = user;
  store.writeJob(job);
  enqueue(() => runCommit(id));
  return job;
}

const uniqueSlug = (slug, taken) => { let s = slug || 'product', n = 2; while (taken.has(s)) s = `${slug}-${n++}`; taken.add(s); return s; };

async function processImagesFor(item, product, job, settings) {
  const imgs = [], errors = [];
  const max = settings.maxImagesPerProduct || 3;
  const title = product.name;
  const add = async (buffer, src) => {
    const saved = await saveProductImage(buffer, { brand: product.brand, model: product.model || product.partNumber, title, index: imgs.length, ...src });
    if (imgs.some(x => hamming(x.hash, saved.hash) <= 5)) { // duplicate picture: remove the files just written
      for (const u of [saved.thumb, saved.medium, saved.large]) fs.rmSync(path.join(require('./paths').UPLOADS_DIR, u.replace(/^\/uploads\//, '')), { force: true });
      return false;
    }
    imgs.push(saved); return true;
  };
  for (const im of item.images) {
    if (imgs.length >= max) break;
    try { await add(fs.readFileSync(path.join(store.jobDir(job.id), 'images', im.ref)), { source: im.source, sourceFile: im.sourceFile }); }
    catch (e) { errors.push(`Embedded image: ${e.message}`); }
  }
  let downloaded = 0;
  const wantWeb = !imgs.length || imgs.every(x => x.lowResolution);
  if (wantWeb && (item.officialPageUrl || (settings.imageSearch && settings.imageSearch.provider !== 'none'))) {
    const found = await findOfficialImageUrls({ brand: product.brand, model: product.model, partNumber: product.partNumber, officialPageUrl: item.officialPageUrl }, settings);
    errors.push(...found.errors);
    for (const u of found.urls) {
      if (imgs.length >= max) break;
      try { if (await add(await downloadImage(u.url), { source: 'manufacturer', sourceUrl: u.url })) downloaded++; }
      catch (e) { errors.push(`${u.url}: ${e.message}`); }
    }
  }
  // prefer clean white-background, high-resolution pictures first
  imgs.sort((a, b) => (b.whiteBackground - a.whiteBackground) || (a.lowResolution - b.lowResolution));
  imgs.forEach((x, i) => { x.alt = `${title}${i ? ` – view ${i + 1}` : ''}`; });
  return { imgs, errors, downloaded };
}

function productFromItem(item, base, settings) {
  const cat = findCat(item.cat) || findCat('accessories');
  const p = base ? clone(base) : {};
  const fill = (k, v) => { if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length) && (p[k] === undefined || p[k] === null || p[k] === '' || (Array.isArray(p[k]) && !p[k].length))) p[k] = v; };
  if (!base) {
    p.name = item.title; p.cat = item.cat; p.subcategory = item.subcategory; p.brand = item.brand;
    p.icon = cat.icon; p.badge = ''; p.oldPrice = null; p.status = 'draft';
  }
  fill('model', item.model); fill('partNumber', item.partNumber); fill('sku', item.sku);
  fill('subcategory', item.subcategory);
  fill('desc', item.shortDescription); fill('shortDescription', item.shortDescription);
  fill('description', item.description); fill('features', item.features); fill('specs', item.specs);
  fill('variant', item.variant); fill('familyKey', item.familyKey); fill('seo', item.seo);
  if (item.warranty) p.warranty = item.warranty;
  if (item.stockStatus) p.stockStatus = item.stockStatus;
  if (item.inStock !== null && item.inStock !== undefined) p.inStock = item.inStock; else if (p.inStock === undefined) p.inStock = true;
  // price: never overwrite a confirmed selling price
  const confirmed = base && base.price > 0 && (base.priceLocked || base.priceStatus === 'approved' || base.priceStatus === undefined);
  if (item.manualPrice > 0) {
    if (!confirmed || base.price !== item.manualPrice) { p.price = item.manualPrice; p.priceStatus = 'approved'; p.priceLocked = true; p.priceSource = 'manual'; p.priceVatIncluded = null; }
  } else if (!confirmed) {
    const cp = item.computedPrice || {};
    if (cp.price > 0) { p.price = cp.price; p.priceStatus = 'rule'; p.priceSource = cp.rule; p.priceVatIncluded = cp.vatIncluded; }
    else if (!base) { p.price = null; p.priceStatus = 'pending'; }
  } else if (item.computedPrice && item.computedPrice.price > 0 && item.computedPrice.price !== base.price) {
    p.suggestedPrice = item.computedPrice.price; // shown to admins only
  }
  return p;
}

async function runCommit(id) {
  const job = store.readJob(id);
  const settings = store.settings.read();
  const selected = job.items.filter(x => x.selected && x.action !== 'skip');
  job.backupDir = store.backup(`before-${id}`);
  const built = [];
  let downloaded = 0, placeholders = 0, failed = 0;
  const existingNow = store.products.read();
  for (let i = 0; i < selected.length; i++) {
    const item = selected[i];
    if (i % 5 === 0) setProgress(job, 'committing', i, selected.length, `Importing ${item.title}`);
    try {
      const base = item.action === 'update' ? existingNow.find(p => p.id === item.existingProductId) : null;
      if (item.action === 'update' && !base) throw new Error('Existing product no longer exists');
      const p = productFromItem(item, base, settings);
      if (!base || !(base.images && base.images.length) && !base.photo1) {
        const r = await processImagesFor(item, p, job, settings);
        downloaded += r.downloaded;
        item.imageErrors = r.errors;
        p.images = r.imgs.map(({ hash, ...x }) => ({ ...x, hash }));
        if (r.imgs.length) { [p.photo1, p.photo2, p.photo3] = [0, 1, 2].map(k => (r.imgs[k] ? r.imgs[k].medium : '')); }
        else { p.photo1 = PLACEHOLDER; p.photo2 = ''; p.photo3 = ''; placeholders++; if (!item.flags.includes('missing-image')) item.flags.push('missing-image'); }
        if (r.imgs.length && r.imgs.every(x => x.lowResolution)) item.flags.push('low-resolution-image');
        if (r.downloaded) item.flags.push('web-image-verify-rights');
      }
      item.flags = [...new Set(item.flags)];
      built.push({ item, product: p, base });
    } catch (e) {
      failed++; item.commitError = e.message;
    }
  }
  // apply all changes synchronously against a fresh read (no interleaving with other writes)
  const products = store.products.read();
  const offersDb = store.offers.read();
  const taken = new Set(products.map(p => p.slug).filter(Boolean));
  let nextId = products.reduce((m, p) => Math.max(m, p.id || 0), 0) + 1;
  let nextOffer = offersDb.reduce((m, o) => Math.max(m, o.id || 0), 0) + 1;
  const log = { created: [], updated: [], offersAdded: [], offersSuperseded: [] };
  const now = new Date().toISOString();
  for (const { item, product, base } of built) {
    const flags = item.flags.filter(f => REVIEW_FLAGS.has(f) || f === 'missing-specifications' || f === 'price-changed');
    product.importMeta = { ...(product.importMeta || {}), source: 'bulk-import', importJobIds: [...new Set([...(((base || {}).importMeta || {}).importJobIds || []), job.id])], matchKeys: [...new Set([...(((base || {}).importMeta || {}).matchKeys || []), ...item.matchKeys])], flags, reviewRequired: flags.length > 0, sourceRefs: item.sourceRefs.slice(0, 20), specConflicts: item.specConflicts || [], possibleDuplicates: item.possibleDuplicates || [], possibleExisting: item.possibleExisting || null, imageErrors: (item.imageErrors || []).slice(0, 10) };
    product.updatedAt = now;
    let pid;
    if (base) {
      const idx = products.findIndex(p => p.id === base.id);
      if (idx < 0) { item.commitError = 'Product was deleted during import'; failed++; continue; }
      log.updated.push({ id: base.id, before: products[idx] });
      products[idx] = { ...product, id: base.id };
      pid = base.id;
    } else {
      pid = nextId++;
      product.id = pid; product.createdAt = now;
      product.slug = uniqueSlug(item.slug, taken);
      products.push(product);
      log.created.push(pid);
    }
    item.committedProductId = pid;
    for (const o of item.offers) {
      if (!Object.keys(o.prices || {}).length) continue;
      if (o.status === 'active') {
        for (const ex of offersDb.filter(x => x.productId === pid && x.supplier === o.supplier && x.status === 'active')) {
          if (String(ex.priceListDate || ex.fileDate || '') <= String(o.priceListDate || o.fileDate || '')) { log.offersSuperseded.push(ex.id); ex.status = 'superseded'; ex.supersededBy = job.id; }
        }
      }
      const rec = { id: nextOffer++, productId: pid, importJobId: job.id, importedAt: now, ...o };
      offersDb.push(rec);
      log.offersAdded.push(rec.id);
    }
  }
  store.products.write(products);
  store.offers.write(offersDb);
  job.changeLog = log;
  job.status = 'committed';
  job.committedAt = now;
  job.report = { ...job.report, committed: built.length - 0, created: log.created.length, updated: log.updated.length, imagesDownloaded: downloaded, placeholders, failedImports: failed, productImagesSaved: built.reduce((a, b) => a + ((b.product.images || []).length), 0) };
  setProgress(job, 'committed', selected.length, selected.length, `Imported ${log.created.length} new and updated ${log.updated.length} products as drafts`);
}

// ── rollback ─────────────────────────────────────────────────────────────
function rollbackJob(id) {
  const job = store.readJob(id);
  if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });
  if (job.status !== 'committed') throw Object.assign(new Error(`Only committed imports can be rolled back (status: ${job.status})`), { status: 409 });
  job.rollbackBackupDir = store.backup(`before-rollback-${id}`);
  const log = job.changeLog;
  let products = store.products.read();
  const created = new Set(log.created);
  // remove the optimised image files this import created
  const { UPLOADS_DIR } = require('./paths');
  for (const p of products.filter(x => created.has(x.id))) {
    for (const im of p.images || []) for (const u of [im.thumb, im.medium, im.large]) {
      if (!u || !u.startsWith('/uploads/products/')) continue;
      const f = path.join(UPLOADS_DIR, u.replace(/^\/uploads\//, ''));
      if (f.startsWith(path.join(UPLOADS_DIR, 'products'))) fs.rmSync(f, { force: true });
    }
  }
  products = products.filter(p => !created.has(p.id));
  for (const u of log.updated) { const i = products.findIndex(p => p.id === u.id); if (i >= 0) products[i] = u.before; }
  let offersDb = store.offers.read();
  const added = new Set(log.offersAdded);
  offersDb = offersDb.filter(o => !added.has(o.id));
  const sup = new Set(log.offersSuperseded);
  for (const o of offersDb) if (sup.has(o.id) && o.supersededBy === job.id) { o.status = 'active'; delete o.supersededBy; }
  store.products.write(products);
  store.offers.write(offersDb);
  job.status = 'rolled-back';
  job.rolledBackAt = new Date().toISOString();
  store.writeJob(job);
  return job;
}

// ── retry image downloads for committed products ─────────────────────────
function retryImages(id) {
  const job = store.readJob(id);
  if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });
  if (job.status !== 'committed') throw Object.assign(new Error('Only committed imports'), { status: 409 });
  job.imageRetry = { status: 'running', startedAt: new Date().toISOString() };
  store.writeJob(job);
  enqueue(async () => {
    const settings = store.settings.read();
    const fresh = store.readJob(id);
    const targets = fresh.items.filter(x => x.committedProductId && (x.flags.includes('missing-image') || x.flags.includes('low-resolution-image')));
    const results = new Map();
    for (const item of targets) {
      const prod = store.products.read().find(p => p.id === item.committedProductId);
      if (!prod) continue;
      const r = await processImagesFor({ ...item, images: [] }, prod, fresh, settings);
      item.imageErrors = r.errors;
      if (r.imgs.length) results.set(prod.id, r.imgs);
    }
    const products = store.products.read();
    for (const [pid, imgs] of results) {
      const p = products.find(x => x.id === pid);
      if (!p) continue;
      p.images = imgs; [p.photo1, p.photo2, p.photo3] = [0, 1, 2].map(k => (imgs[k] ? imgs[k].medium : ''));
      p.importMeta = p.importMeta || {}; p.importMeta.flags = [...new Set([...(p.importMeta.flags || []).filter(f => f !== 'missing-image'), 'web-image-verify-rights'])];
      const it = fresh.items.find(x => x.committedProductId === pid); if (it) it.flags = [...new Set([...it.flags.filter(f => f !== 'missing-image'), 'web-image-verify-rights'])];
    }
    store.products.write(products);
    fresh.imageRetry = { status: 'done', finishedAt: new Date().toISOString(), attempted: targets.length, fixed: results.size, note: (settings.imageSearch || {}).provider === 'none' ? 'Image search is not configured: only items with an official product page URL can be retried' : undefined };
    store.writeJob(fresh);
  });
  return job;
}

// ── export ───────────────────────────────────────────────────────────────
function exportRows(job) {
  const safe = v => { const s = v === null || v === undefined ? '' : String(v); return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; };
  return job.items.map(x => {
    const act = x.offers.filter(o => o.status === 'active');
    const pv = (tier, vat) => act.map(o => o.prices[tier] && o.prices[tier][vat]).filter(v => v !== undefined).join(' / ');
    return Object.fromEntries(Object.entries({
      'Item': x.id, 'Selected': x.selected ? 'yes' : 'no', 'Action': x.action, 'Existing product ID': x.existingProductId || '', 'Committed product ID': x.committedProductId || '',
      'Title': x.title, 'Brand': x.brand, 'Model': x.model || '', 'Part number': x.partNumber || '', 'SKU': x.sku || '',
      'Category': (findCat(x.cat) || {}).name || x.cat, 'Subcategory': x.subcategory, 'Suppliers': [...new Set(act.map(o => o.supplier))].join(' | '),
      'Price list dates': [...new Set(act.map(o => o.priceListDate || o.priceListDateText || ''))].join(' | '),
      'Dealer (excl VAT)': pv('dealer', 'excl'), 'Dealer (incl VAT)': pv('dealer', 'incl'), 'Dealer (VAT not stated)': pv('dealer', 'unstated'),
      'Wholesale (excl VAT)': pv('wholesale', 'excl'), 'Wholesale (incl VAT)': pv('wholesale', 'incl'), 'Wholesale (VAT not stated)': pv('wholesale', 'unstated'),
      'MRP (excl VAT)': pv('mrp', 'excl'), 'MRP (incl VAT)': pv('mrp', 'incl'), 'MRP (VAT not stated)': pv('mrp', 'unstated'),
      'List price': [pv('list', 'excl'), pv('list', 'incl'), pv('list', 'unstated')].filter(Boolean).join(' | '),
      'Selling price (calculated)': (x.computedPrice || {}).price || '', 'Selling price (manual)': x.manualPrice || '',
      'Warranty': x.warranty || '', 'Stock': x.stockStatus || '', 'Images': x.images.length, 'Flags': x.flags.join(', '),
      'Price changes': (x.priceChanges || []).map(c => `${c.supplier} ${c.tier}/${c.vat}: ${c.old}→${c.new}`).join('; '),
      'Conflicts': (x.priceConflicts || []).map(c => `${c.supplier} ${c.tier}/${c.vat}: ${c.values.join(' vs ')}`).join('; '),
      'Sources': x.sourceRefs.map(s => `${s.file}${s.sheet ? ' [' + s.sheet + ']' : ''}${s.page ? ' p' + s.page : ''}${s.row ? ' r' + s.row : ''}`).join('; '),
      'Error': x.commitError || '',
    }).map(([k, v]) => [k, safe(v)]));
  });
}

function exportJob(id, format) {
  const XLSX = require('xlsx');
  const job = store.readJob(id);
  if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRows(job)), 'Products');
  const rep = Object.entries(job.report || {}).map(([k, v]) => ({ Metric: k, Value: v }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rep), 'Report');
  const files = job.files.map(f => ({ File: f.originalName, Status: f.status, Supplier: f.meta ? f.meta.supplier : '', 'Price list date': f.meta ? (f.meta.priceListDate || f.meta.priceListDateText || '') : '', Records: f.stats ? f.stats.records : '', 'OCR pages': f.stats ? f.stats.ocrPages : '', 'Images extracted': f.stats ? f.stats.imagesExtracted : '', Flags: f.meta ? f.meta.flags.join(', ') : '', Error: f.error || '' }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(files), 'Files');
  if (format === 'csv') return { buffer: Buffer.from('\ufeff' + XLSX.utils.sheet_to_csv(wb.Sheets.Products)), type: 'text/csv', ext: 'csv' };
  return { buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
}

const idle = () => queue;

module.exports = { idle, createJob, runExtraction, updateItems, recalcPrices, commitJob, rollbackJob, retryImages, exportJob, exportRows, REVIEW_FLAGS, enqueue, TAXONOMY };
