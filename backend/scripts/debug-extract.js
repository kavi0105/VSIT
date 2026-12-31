// Debug helper: node scripts/debug-extract.js <file> [maxRecords]
const path = require('path');
const os = require('os');
const { extractFile } = require('../importer/extract');
(async () => {
  const file = process.argv[2];
  const max = Number(process.argv[3] || 6);
  const res = await extractFile(file, path.join(os.tmpdir(), 'vsit-debug-images'), {}, m => console.log('log:', m));
  console.log('kind', res.kind, 'pages', res.pageCount, 'records', res.records.length, 'images', res.imagesExtracted, 'ocrPages', res.ocrPages);
  console.log('HEADERS:\n ' + [...new Set(res.headersSeen)].slice(0, 6).join('\n '));
  console.log('WARN:', res.warnings.slice(0, 5));
  console.log('TITLE:', res.titleText.slice(0, 300).replace(/\n+/g, ' / '));
  const pick = process.argv[4] === 'all' ? res.records : res.records.slice(0, max);
  for (const r of pick) console.log(JSON.stringify({ ...r, descLines: r.descLines.slice(0, 3).map(s => s.slice(0, 60)), dl: r.descLines.length }).slice(0, 600));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
