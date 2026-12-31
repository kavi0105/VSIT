// Filesystem locations used by the importer. Everything under STORAGE_DIR is private (never served statically).
const path = require('path');

const BACKEND_DIR = path.join(__dirname, '..');
const DB_DIR = path.join(BACKEND_DIR, 'db');
const STORAGE_DIR = path.join(BACKEND_DIR, 'storage');
const SUPPLIER_FILES_DIR = path.join(STORAGE_DIR, 'supplier-files');   // admin uploads (private)
const JOBS_DIR = path.join(STORAGE_DIR, 'import-jobs');                 // per-job extraction output (private)
const CACHE_DIR = path.join(STORAGE_DIR, 'cache');
const BACKUP_DIR = path.join(BACKEND_DIR, 'backups');
const UPLOADS_DIR = path.join(BACKEND_DIR, 'uploads');                  // public product images
const PRODUCT_IMAGES_DIR = path.join(UPLOADS_DIR, 'products');
const PRICE_LISTS_DIR = path.join(BACKEND_DIR, '..', 'price-lists');    // project folder of supplier price lists (private)

module.exports = { BACKEND_DIR, DB_DIR, STORAGE_DIR, SUPPLIER_FILES_DIR, JOBS_DIR, CACHE_DIR, BACKUP_DIR, UPLOADS_DIR, PRODUCT_IMAGES_DIR, PRICE_LISTS_DIR };
