// Debug helper: summarise extraction for every file in ../price-lists
const fs = require('fs'), path = require('path'), os = require('os');
const { extractFile } = require('../importer/extract');
(async () => {
  const dir = path.join(__dirname, '../../price-lists');
  const only = process.argv[2];
  for (const f of fs.readdirSync(dir).filter(f => !only || f.includes(only))) {
    try {
      const t = Date.now();
      const r = await extractFile(path.join(dir, f), path.join(os.tmpdir(), 'vsit-debug-images'), {});
      const recs = r.records;
      const withId = recs.filter(x => x.ids.model || x.ids.part || x.ids.sku).length;
      const withPrice = recs.filter(x => x.prices.length).length;
      const withImg = recs.filter(x => x.images.length).length;
      console.log(`${String(recs.length).padStart(4)} rec ${String(withId).padStart(4)} id ${String(withPrice).padStart(4)} price ${String(withImg).padStart(4)} img ${String(r.warnings.length).padStart(3)} warn ${((Date.now() - t) / 1000).toFixed(1)}s | ${f}`);
    } catch (e) { console.log('ERROR', f, e.message); }
  }
  process.exit(0);
})();
