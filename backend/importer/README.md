# Bulk Product Import

Imports products from supplier price lists into the VSIT store. You can upload PDF, scanned PDF/JPG/PNG (read with OCR), XLSX/XLS and CSV files. You can also pick files from the project's `/price-lists` folder. Every import is a dry run first. Nothing goes live until an admin publishes it.

## Using it (admin panel → 📥 Bulk Product Import)

1. **New import**
   - Drag and drop files, or tick files in the `/price-lists` list.
   - Optionally type a supplier name for files whose supplier isn't detected.
   - Click **Upload & analyse** or **Analyse selected**. Extraction runs in the background and a progress bar is shown.
2. **Preview & import**
   - The report shows files, products found, duplicates merged, new and existing products, images, conflicts and review counts.
   - Filter by *Needs review*, *Conflicting prices*, *Possible duplicates*, *No image*, *Price changes* and other states.
   - You can filter by category or supplier, or search.
   - Per item you can:
     - tick or untick it;
     - change its category;
     - enter a manual (approved) selling price;
     - choose *New*, *Update* or *Skip*;
     - use ✏️ to edit the title, IDs, specs and description, pick a preferred supplier, or give an official product-page URL for images.
   - **Select / deselect all (filtered)** applies to everything matching the current filter.
   - **Export CSV / Excel** downloads the full comparison, including internal prices.
   - **Import N selected as drafts** first backs up `db/` to `backend/backups/<time>-before-<job>`.
3. **Products** section
   - Filter by *Draft – needs review*, check the items, then **Publish**. Publishing is the admin approval step.
   - A published product without a price shows **Contact for Price**.
   - 👁 previews a draft. You must be logged in as admin.
4. **History**
   - Every import is listed here with its report.
   - Open one to export it, **Roll back** (restores products and supplier prices and deletes created images) or **Retry images**.
5. **Settings**
   - Pricing rule:
     - `none` is the default: no automatic price.
     - `mrp` uses the supplier MRP.
     - `markup` and `margin` work on the dealer, wholesale or list price.
     - You can also set VAT %, choose whether to add VAT when the source says "excl. VAT", set rounding, and pick a preferred supplier.
   - Supplier aliases, custom category rules, and whether to read hidden Excel sheets.
   - Optional Google Programmable Search key and ID for manufacturer images.

New price lists from any supplier need no code changes. Upload them and the column headers are recognised automatically: model, part no., description, dealer/DPP, wholesale/reseller, MRP/end-user, VAT columns, warranty, stock, image.

## Rules enforced

- **Internal prices stay internal.**
  - Supplier offers are stored in `db/supplier_offers.json`.
  - Public APIs (`/api/products`, `/api/products/:id`, `/product/:slug`) return a whitelist of fields only.
  - Drafts return 404 to visitors.
- **Price handling.**
  - Imports never overwrite a confirmed selling price: one that is manual, published, or on a pre-existing product. A rule-calculated price is stored as `suggestedPrice` instead.
  - VAT is recorded only as stated in the source: `incl`, `excl`, or `unstated`. Margins are applied only if configured.
  - Orders are priced on the server. Draft and unpriced products cannot be ordered.
- **Re-importing is idempotent.** Products are matched on part number, brand + model, SKU or name. Repeated rows and the PDF/XLSX copies of one list are merged.
- **Supplier price history.** For each supplier, the latest price list is active and older ones are kept as `superseded`.
- **Never auto-merged, only flagged.**
  - Variants (lens, RAM, storage, colour…) stay separate products.
  - Near-identical models are flagged for review.
- **Images.**
  - Images are saved as WebP in three sizes (200/600/1200 px, never enlarged) under `uploads/products/<brand>/<model>/`, with SEO names and ALT text.
  - Duplicates are removed by perceptual hash.
  - Images repeated across unrelated products (logos, banners) are dropped.
  - Products without an image get `/images/placeholder-product.svg` and are flagged.
- **Supplier files stay private.** They live in `backend/storage/` (not served) and are never deleted by the importer.

## Command line

```
npm run import:price-lists            # dry run over /price-lists, prints the report
npm run import:price-lists:commit     # same, then imports the selected items as drafts
npm run clean:images -- --delete      # remove image files no product references
node scripts/debug-extract.js <file>  # show what the extractor reads from one file
```

## Code map

| File | Purpose |
|---|---|
| `extract.js`, `extract-worker.js` | file-type sniffing; PDF text/images (mupdf); OCR fallback; Excel/CSV (SheetJS + exceljs pictures); runs in a worker thread |
| `layout.js`, `grid.js`, `headers.js`, `ids.js` | table reconstruction from positioned text or sheet cells; header roles; model/part detection |
| `ocr.js` | tesseract.js with grid-line removal |
| `meta.js` | supplier, price-list date, currency, brand context |
| `normalize.js`, `categories.js` | product candidates, titles, specs, variants, SEO, categories |
| `dedupe.js`, `pricing.js` | merging, offer resolution, conflicts, existing-product matching; selling-price rules |
| `images.js` | WebP output, hashing, safe downloads from official domains |
| `jobs.js`, `store.js`, `routes.js` | job queue, preview edits, commit, rollback, export; JSON storage + backups; admin API (`/api/admin/import/*`) |
