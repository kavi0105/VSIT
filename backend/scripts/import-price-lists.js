// Run the bulk importer on every file in /price-lists (dry run by default).
//   node scripts/import-price-lists.js            → extract + preview report (no catalogue changes)
//   node scripts/import-price-lists.js --commit   → also import the selected items as DRAFT products
//   node scripts/import-price-lists.js --job <id> --commit  → commit an existing preview job
const fs = require('fs');
const path = require('path');
const jobs = require('../importer/jobs');
const store = require('../importer/store');
const { PRICE_LISTS_DIR } = require('../importer/paths');

const args = process.argv.slice(2);
const commit = args.includes('--commit');
const jobArg = args.includes('--job') ? args[args.indexOf('--job') + 1] : null;

function listFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p));
    else if (/\.(pdf|xlsx|xlsm|xls|csv|jpe?g|png|webp)$/i.test(e.name)) out.push(p);
  }
  return out;
}

(async () => {
  let id = jobArg;
  if (!id) {
    const files = listFiles(PRICE_LISTS_DIR).map(p => { const st = fs.statSync(p); return { originalName: path.relative(PRICE_LISTS_DIR, p).replace(/\\/g, '/'), storedPath: p, size: st.size, fileDate: st.mtime.toISOString().slice(0, 10) }; });
    console.log(`Found ${files.length} files in ${PRICE_LISTS_DIR}`);
    const job = jobs.createJob({ files, source: 'price-lists-folder', createdBy: 'cli' });
    id = job.id;
    let last = '';
    const t = setInterval(() => { const j = store.readJob(id); const m = j && j.progress ? `${j.progress.stage} ${j.progress.done}/${j.progress.total} ${j.progress.message}` : ''; if (m !== last) { console.log(m); last = m; } }, 1000);
    await jobs.idle();
    clearInterval(t);
  }
  let job = store.readJob(id);
  console.log(`Job ${id}: ${job.status}`);
  for (const f of job.files) console.log(`  ${f.status.padEnd(6)} ${f.originalName}  records=${f.stats ? f.stats.records : '-'}  supplier=${f.meta ? f.meta.supplier : '-'}  date=${f.meta ? (f.meta.priceListDate || f.meta.priceListDateText || '?') : '-'}${f.error ? '  ERROR ' + f.error : ''}`);
  console.log('Preview report:', JSON.stringify(job.report, null, 2));
  if (commit) {
    jobs.commitJob(id, {}, 'cli');
    await jobs.idle();
    job = store.readJob(id);
    console.log(`Commit: ${job.status}`, JSON.stringify(job.report, null, 2));
  }
})().catch(e => { console.error(e); process.exit(1); });
