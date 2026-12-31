// Debug helper: compact one-line-per-record view. node scripts/debug-compact.js <file-substring> [max]
const fs = require('fs'), path = require('path'), os = require('os');
const { extractFile } = require('../importer/extract');
(async () => {
  const dir = path.join(__dirname, '../../price-lists');
  const f = fs.readdirSync(dir).find(x => x.includes(process.argv[2]));
  const r = await extractFile(path.join(dir, f), path.join(os.tmpdir(), 'vsit-debug-images'), {});
  console.log('##', f, r.records.length);
  for (const x of r.records.slice(0, Number(process.argv[3] || 15))) {
    const p = x.prices.map(p => `${p.tier[0]}${p.vat === 'incl' ? '+' : p.vat === 'excl' ? '-' : '?'}${p.value}`).join(' ');
    console.log(`${(x.ids.model || '').padEnd(22).slice(0, 22)} ${(x.ids.part || x.ids.sku || '').padEnd(14).slice(0, 14)} | ${(x.name || '').slice(0, 30).padEnd(30)} | ${(x.descLines[0] || '').slice(0, 40).padEnd(40)} | ${String(x.descLines.length).padStart(2)}d ${Object.keys(x.specs).length}s ${x.images.length}i | ${p} | ${x.warranty || ''} | ${(x.stock || '').slice(0, 10)} | ${(x.section || '').slice(0, 25)} ${x.altIds.length ? 'ALT:' + x.altIds.map(a => a.value).join(',') : ''}`);
  }
  process.exit(0);
})();
