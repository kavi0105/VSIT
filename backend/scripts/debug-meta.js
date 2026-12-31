// Debug helper: show detected metadata for every price list
const fs = require('fs'), path = require('path'), os = require('os');
const { extractFile } = require('../importer/extract');
const { detectMeta } = require('../importer/meta');
(async () => {
  const dir = path.join(__dirname, '../../price-lists');
  for (const f of fs.readdirSync(dir).filter(f => !/WhatsApp/.test(f) || process.argv[2] === 'all')) {
    const r = await extractFile(path.join(dir, f), path.join(os.tmpdir(), 'vsit-debug-images'), {});
    const m = detectMeta(f, r.titleText, {});
    console.log(`${f.slice(0, 48).padEnd(48)} | ${String(m.supplier).padEnd(34)} ${String(m.supplierSource).padEnd(9)} | ${String(m.priceListDate).padEnd(10)} ${String(m.priceListDateConfidence || '').padEnd(14)} | ${m.currency}/${m.currencySource} | ${m.brandContext} ${m.flags.join(',')}`);
  }
  process.exit(0);
})();
