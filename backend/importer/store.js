// JSON-file data access for the importer (same files as the existing server) with atomic writes and backups.
const fs = require('fs');
const path = require('path');
const { DB_DIR, BACKUP_DIR, JOBS_DIR } = require('./paths');
const { DEFAULT_PRICING } = require('./pricing');

// Atomic replace. On Windows rename fails with EPERM/EBUSY while another request is reading the
// target, so retry briefly and finally fall back to an in-place write.
function replaceFile(tmp, p) {
  for (let i = 0; i < 20; i++) {
    try { fs.renameSync(tmp, p); return; } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      const until = Date.now() + 25; while (Date.now() < until) { /* short wait */ }
    }
  }
  fs.copyFileSync(tmp, p); fs.unlinkSync(tmp);
}

function readJSON(file, fallback) {
  const p = path.join(DB_DIR, file);
  if (!fs.existsSync(p)) return fallback;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

function writeJSON(file, data) {
  const p = path.join(DB_DIR, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  replaceFile(tmp, p);
}

const products = { read: () => readJSON('products.json', []), write: d => writeJSON('products.json', d) };
const offers = { read: () => readJSON('supplier_offers.json', []), write: d => writeJSON('supplier_offers.json', d) };
const history = { read: () => readJSON('import_history.json', []), write: d => writeJSON('import_history.json', d) };

const DEFAULT_SETTINGS = {
  pricing: DEFAULT_PRICING,
  includeHiddenSheets: false,
  autoSelectFlagged: true,       // pre-select flagged items in the preview (they are imported as drafts anyway)
  supplierAliases: [
    { match: 'it gallery', name: 'IT Gallery Computers (Pvt) Ltd' },
    { match: 'darsko', name: 'Darsko (Pvt) Ltd' },
    { match: 'beyond computer', name: 'Beyond Computer Systems' },
    { match: 'v s one', name: 'V S One (Pvt) Ltd' },
    { match: 'singer', name: 'Singer Sri Lanka PLC' },
    { match: 'debug', name: 'Debug Computer Peripherals' },
  ],
  categoryRules: [],             // [{ pattern, cat, sub }] tried before the built-in rules
  imageSearch: { provider: 'none', apiKey: '', cx: '', officialDomains: {} },
  maxImagesPerProduct: 3,
};

const settings = {
  read() {
    const s = readJSON('import_settings.json', null);
    if (!s) return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    return { ...DEFAULT_SETTINGS, ...s, pricing: { ...DEFAULT_PRICING, ...(s.pricing || {}) }, imageSearch: { ...DEFAULT_SETTINGS.imageSearch, ...(s.imageSearch || {}) } };
  },
  write(s) { writeJSON('import_settings.json', s); },
};

// Copy the catalogue files before any change; returns the backup folder.
function backup(label) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(BACKUP_DIR, `${stamp}-${String(label).replace(/[^a-z0-9-]/gi, '_')}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['products.json', 'supplier_offers.json', 'import_history.json']) {
    const p = path.join(DB_DIR, f);
    if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dir, f));
  }
  return dir;
}

// Jobs: a summary in import_history.json + full data in storage/import-jobs/<id>/job.json
function jobDir(id) { if (!/^[a-z0-9-]+$/i.test(id)) throw new Error('Bad job id'); return path.join(JOBS_DIR, id); }
function readJob(id) {
  const p = path.join(jobDir(id), 'job.json');
  for (let i = 0; ; i++) {
    if (!fs.existsSync(p)) return null;
    try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { if (i >= 10) throw e; const until = Date.now() + 30; while (Date.now() < until) { /* file being replaced */ } }
  }
}
function writeJob(job) {
  const dir = jobDir(job.id);
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, 'job.json');
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(job));
  replaceFile(tmp, p);
  const h = history.read();
  const summary = { id: job.id, status: job.status, createdAt: job.createdAt, updatedAt: new Date().toISOString(), createdBy: job.createdBy, source: job.source, files: (job.files || []).map(f => f.originalName), report: job.report || null, committedAt: job.committedAt || null, rolledBackAt: job.rolledBackAt || null, error: job.error || null };
  const i = h.findIndex(x => x.id === job.id);
  if (i >= 0) h[i] = summary; else h.unshift(summary);
  history.write(h.slice(0, 500));
}

module.exports = { readJSON, writeJSON, products, offers, history, settings, backup, readJob, writeJob, jobDir, DEFAULT_SETTINGS };
