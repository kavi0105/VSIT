// Delete optimised product images in uploads/products that no product references (e.g. after a rollback).
//   node scripts/clean-orphan-images.js          → list only
//   node scripts/clean-orphan-images.js --delete → delete
const fs = require('fs');
const path = require('path');
const { PRODUCT_IMAGES_DIR, UPLOADS_DIR } = require('../importer/paths');
const products = require('../importer/store').products.read();
const used = new Set();
for (const p of products) {
  for (const k of ['photo1', 'photo2', 'photo3']) if (p[k]) used.add(p[k]);
  for (const im of p.images || []) for (const u of [im.thumb, im.medium, im.large]) if (u) used.add(u);
}
const orphans = [];
const walk = d => { if (!fs.existsSync(d)) return; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { const u = '/uploads/' + path.relative(UPLOADS_DIR, f).replace(/\\/g, '/'); if (!used.has(u)) orphans.push(f); } } };
walk(PRODUCT_IMAGES_DIR);
console.log(`${orphans.length} unreferenced image files`);
if (process.argv.includes('--delete')) { orphans.forEach(f => fs.rmSync(f)); console.log('deleted'); }
