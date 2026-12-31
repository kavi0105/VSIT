// Product images: optimise to WebP (thumb / medium / large), perceptual-hash de-duplication,
// SEO file names + ALT text, and (optional, configurable) download from official manufacturer sources.
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const net = require('net');
const sharp = require('sharp');
const { PRODUCT_IMAGES_DIR } = require('./paths');
const { slugify } = require('./normalize');

const SIZES = { thumb: 200, medium: 600, large: 1200 };

// Official manufacturer domains (admins can extend these in the import settings)
const DEFAULT_OFFICIAL_DOMAINS = {
  Lenovo: ['lenovo.com'], Dell: ['dell.com'], HP: ['hp.com'], ASUS: ['asus.com'], Acer: ['acer.com'],
  Hikvision: ['hikvision.com'], HiLook: ['hilook.com', 'hikvision.com'], Dahua: ['dahuasecurity.com'], Imou: ['imoulife.com'],
  'TP-Link': ['tp-link.com'], Netis: ['netis-systems.com'], A4tech: ['a4tech.com'], Logitech: ['logitech.com', 'logitechg.com'],
  Pantum: ['pantum.com'], Epson: ['epson.com', 'epson.com.sg', 'epson.co.in', 'epson.eu'], Canon: ['canon.com'],
};

async function dHash(buffer) {
  const { data } = await sharp(buffer).flatten({ background: '#ffffff' }).grayscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  let bits = '';
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += data[y * 9 + x] > data[y * 9 + x + 1] ? '1' : '0';
  return BigInt('0b' + bits).toString(16).padStart(16, '0');
}
function hamming(a, b) { let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; }

// mean brightness of the outer border: high values mean a clean white background
async function borderBrightness(buffer) {
  const { data, info } = await sharp(buffer).flatten({ background: '#ffffff' }).grayscale().resize(64, 64, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  let sum = 0, n = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (x < 3 || y < 3 || x >= info.width - 3 || y >= info.height - 3) { sum += data[y * info.width + x]; n++; }
  return Math.round(sum / n);
}

/**
 * Save one image as optimised WebP variants.
 * @returns { src, thumb, medium, large, srcset, width, height, alt, hash, whiteBackground, lowResolution, source, sourceUrl }
 */
async function saveProductImage(buffer, { brand, model, title, index, source, sourceUrl, sourceFile }) {
  const img = sharp(buffer, { failOn: 'none' }).rotate();
  const meta = await img.metadata();
  if (!meta.width || !meta.height) throw new Error('Unreadable image');
  const brandDir = slugify(brand) || 'generic';
  const modelDir = slugify(model || title).slice(0, 60) || 'product';
  const dir = path.join(PRODUCT_IMAGES_DIR, brandDir, modelDir);
  fs.mkdirSync(dir, { recursive: true });
  // SEO name + short content hash: unique even when two products share a title
  const tag = require('crypto').createHash('sha1').update(buffer).digest('hex').slice(0, 6);
  const base = `${slugify(title).slice(0, 70)}-${index + 1}-${tag}`;
  const out = {};
  for (const [name, w] of Object.entries(SIZES)) {
    const file = `${base}-${name}.webp`;
    await sharp(buffer, { failOn: 'none' }).rotate().flatten({ background: '#ffffff' }).resize({ width: w, height: w, fit: 'inside', withoutEnlargement: true }).webp({ quality: name === 'thumb' ? 70 : 82 }).toFile(path.join(dir, file));
    out[name] = `/uploads/products/${brandDir}/${modelDir}/${file}`;
  }
  const hash = await dHash(buffer);
  const bright = await borderBrightness(buffer);
  return {
    src: out.large, thumb: out.thumb, medium: out.medium, large: out.large,
    srcset: `${out.thumb} 200w, ${out.medium} 600w, ${out.large} 1200w`,
    width: meta.width, height: meta.height,
    alt: `${title}${index ? ` – view ${index + 1}` : ''}`,
    hash, whiteBackground: bright >= 235, lowResolution: Math.max(meta.width, meta.height) < 300,
    source, sourceUrl: sourceUrl || null, sourceFile: sourceFile || null,
  };
}

// ── safe HTTP fetching (manufacturer images / pages) ─────────────────────
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const l = ip.toLowerCase();
  return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l === '::';
}

async function assertPublicUrl(u) {
  const url = new URL(u);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http(s) URLs are allowed');
  const addrs = await dns.lookup(url.hostname, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('URL resolves to a private address');
  return url;
}

async function safeFetch(u, { maxBytes = 15 * 1024 * 1024, accept = '*/*', timeoutMs = 20000 } = {}) {
  let url = await assertPublicUrl(u);
  for (let hop = 0; hop < 4; hop++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try { res = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': 'VSIT-Catalogue-Importer/1.0', Accept: accept } }); }
    finally { clearTimeout(t); }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = await assertPublicUrl(new URL(res.headers.get('location'), url).toString()); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const len = Number(res.headers.get('content-length') || 0);
    if (len > maxBytes) throw new Error('File too large');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('File too large');
    return { buffer: buf, contentType: res.headers.get('content-type') || '', finalUrl: url.toString() };
  }
  throw new Error('Too many redirects');
}

function domainAllowed(u, domains) {
  try { const h = new URL(u).hostname.toLowerCase(); return domains.some(d => h === d || h.endsWith('.' + d)); } catch { return false; }
}

const modelInText = (text, model) => {
  if (!model) return false;
  const k = String(model).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return k.length >= 4 && String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '').includes(k);
};

/**
 * Find candidate image URLs for a product from official sources.
 * Providers: "google-cse" (needs apiKey + cx), "product-page" (an official product page URL given by the admin).
 * Returns { urls:[{url, via}], errors:[] }
 */
async function findOfficialImageUrls(product, settings = {}) {
  const cfg = settings.imageSearch || {};
  const domains = [...new Set([...(DEFAULT_OFFICIAL_DOMAINS[product.brand] || []), ...((cfg.officialDomains || {})[product.brand] || [])])];
  const ident = product.model || product.partNumber;
  const urls = [], errors = [];
  if (product.officialPageUrl) {
    try {
      if (!domainAllowed(product.officialPageUrl, domains)) throw new Error(`Page is not on an official ${product.brand} domain (${domains.join(', ') || 'none configured'})`);
      const { buffer, finalUrl } = await safeFetch(product.officialPageUrl, { accept: 'text/html', maxBytes: 5 * 1024 * 1024 });
      const html = buffer.toString('utf8');
      const found = new Set();
      for (const m of html.matchAll(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi)) found.add(new URL(m[1], finalUrl).toString());
      for (const m of html.matchAll(/<img[^>]+(?:src|data-src)=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["'][^>]*>/gi)) {
        const tag = m[0];
        if (modelInText(tag, ident) || /product|gallery|main/i.test(tag)) found.add(new URL(m[1], finalUrl).toString());
      }
      for (const u of [...found].slice(0, 8)) urls.push({ url: u, via: `official page ${finalUrl}` });
    } catch (e) { errors.push(`Official page: ${e.message}`); }
  }
  if (cfg.provider === 'google-cse') {
    if (!cfg.apiKey || !cfg.cx) errors.push('Image search is set to Google Programmable Search but no API key / search engine ID is configured');
    else if (!ident) errors.push('No model or part number to search for');
    else if (!domains.length) errors.push(`No official domain configured for brand ${product.brand}`);
    else {
      for (const d of domains.slice(0, 2)) {
        try {
          const q = `"${ident}" ${product.brand}`;
          const api = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(cfg.apiKey)}&cx=${encodeURIComponent(cfg.cx)}&searchType=image&num=10&imgSize=large&siteSearch=${encodeURIComponent(d)}&q=${encodeURIComponent(q)}`;
          const { buffer } = await safeFetch(api, { accept: 'application/json', maxBytes: 2 * 1024 * 1024 });
          const j = JSON.parse(buffer.toString('utf8'));
          for (const it of j.items || []) {
            const ctx = `${it.link} ${it.title} ${it.snippet} ${(it.image || {}).contextLink || ''}`;
            if (!domainAllowed(it.link, domains) && !domainAllowed((it.image || {}).contextLink, domains)) continue;
            if (!modelInText(ctx, ident)) continue; // exact model must appear
            if (/watermark/i.test(ctx)) continue;
            urls.push({ url: it.link, via: `google-cse ${d}` });
          }
        } catch (e) { errors.push(`Image search (${d}): ${e.message}`); }
      }
    }
  }
  return { urls, errors };
}

async function downloadImage(u) {
  const { buffer, contentType } = await safeFetch(u, { accept: 'image/*' });
  if (!/^image\//i.test(contentType) && !/\.(jpe?g|png|webp)(\?|$)/i.test(u)) throw new Error(`Not an image (${contentType})`);
  const meta = await sharp(buffer).metadata();
  if (!meta.width || Math.max(meta.width, meta.height) < 300) throw new Error('Image too small (< 300px)');
  return buffer;
}

module.exports = { saveProductImage, dHash, hamming, findOfficialImageUrls, downloadImage, safeFetch, DEFAULT_OFFICIAL_DOMAINS, SIZES };
