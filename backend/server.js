const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const importRouter = require('./importer/routes');
const { TAXONOMY } = require('./importer/categories');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = 'vsit_jwt_secret_key_2024_secure';
const USER_JWT_SECRET = 'vsit_user_jwt_secret_2024';

// ─── Middleware ───────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Force no-cache on ALL /api/* routes so browser always gets fresh data
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});

app.use(express.static(path.join(__dirname, '../frontend')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ─── DB Helpers ──────────────────────────────────────
function readDB(file) {
  const dbPath = path.join(__dirname, 'db', file);
  if (!fs.existsSync(dbPath)) return [];
  try { return JSON.parse(fs.readFileSync(dbPath, 'utf8')); }
  catch { return []; }
}

function writeDB(file, data) {
  const dbPath = path.join(__dirname, 'db', file);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));
}

// ─── Catalogue visibility & public sanitising ─────────
// Products created by the bulk importer start as drafts; legacy products (no status) are live.
// Internal data (supplier prices, import metadata, suggested prices) never leaves the admin API.
function isPublished(p) { return !p.status || p.status === 'published'; }
const PUBLIC_FIELDS = ['id', 'slug', 'name', 'cat', 'subcategory', 'brand', 'model', 'partNumber', 'inStock', 'stockStatus', 'icon',
  'price', 'oldPrice', 'badge', 'desc', 'shortDescription', 'description', 'features', 'specs', 'variant', 'familyKey', 'warranty',
  'photo1', 'photo2', 'photo3', 'youtubeUrl', 'websiteUrl', 'seo', 'priceVatIncluded', 'createdAt', 'updatedAt'];
function publicProduct(p) {
  const out = {};
  for (const k of PUBLIC_FIELDS) if (p[k] !== undefined) out[k] = p[k];
  if (Array.isArray(p.images)) out.images = p.images.map(i => ({ src: i.src, thumb: i.thumb, medium: i.medium, large: i.large, srcset: i.srcset, alt: i.alt, width: i.width, height: i.height }));
  if (!(Number(p.price) > 0)) { out.price = null; out.contactForPrice = true; }
  return out;
}
function adminFromRequest(req) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith('Bearer ')) return null;
  try { return jwt.verify(h.split(' ')[1], JWT_SECRET); } catch { return null; }
}
const searchText = p => [p.name, p.brand, p.model, p.partNumber, p.subcategory, p.cat, ...((p.seo && p.seo.keywords) || [])].filter(Boolean).join(' ').toLowerCase();

// ─── Auto-create default admin on first run ──────────
function initAdmin() {
  const adminsPath = path.join(__dirname, 'db', 'admins.json');
  if (!fs.existsSync(adminsPath)) {
    const hash = bcrypt.hashSync('admin@123', 10);
    const defaultAdmin = [{ username: 'vsit_admin', password: hash, role: 'superadmin', createdAt: new Date().toISOString() }];
    writeDB('admins.json', defaultAdmin);
    console.log('✅ Default admin created → username: vsit_admin | password: admin@123');
  }
}

// ─── Admin Auth Middleware ────────────────────────────
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: No token provided' });
  }
  const token = authHeader.split(' ')[1];
  try {
    req.admin = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
  }
}

// ─── User Auth Middleware ──────────────────────────────
function requireUserAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const token = authHeader.split(' ')[1];
  try {
    req.user = jwt.verify(token, USER_JWT_SECRET);
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired token' });
  }
}

// ════════════════════════════════════════════════════
//  AUTH ROUTES
// ════════════════════════════════════════════════════
app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  const admins = readDB('admins.json');
  const admin = admins.find(a => a.username === username);
  if (!admin || !bcrypt.compareSync(password, admin.password)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const token = jwt.sign({ username: admin.username, role: admin.role }, JWT_SECRET, { expiresIn: '24h' });
  res.json({ success: true, token, username: admin.username, role: admin.role });
});

app.post('/api/auth/verify', requireAuth, (req, res) => {
  res.json({ valid: true, admin: req.admin });
});

// ════════════════════════════════════════════════════
//  PRODUCT ROUTES
// ════════════════════════════════════════════════════
// GET all products (public) — supports ?cat=laptops&search=hp&inStock=true
app.get('/api/products', (req, res) => {
  let products = readDB('products.json').filter(isPublished);
  const { cat, sub, brand, search, inStock } = req.query;
  if (cat && cat !== 'all') products = products.filter(p => p.cat === cat);
  if (sub) products = products.filter(p => p.subcategory === sub);
  if (brand) products = products.filter(p => String(p.brand).toLowerCase() === String(brand).toLowerCase());
  if (search) {
    const words = String(search).toLowerCase().split(/\s+/).filter(Boolean);
    products = products.filter(p => { const t = searchText(p); return words.every(w => t.includes(w)); });
  }
  if (inStock !== undefined) products = products.filter(p => p.inStock === (inStock === 'true'));
  res.json(products.map(publicProduct));
});

// GET single product (public)
app.get('/api/products/:id', (req, res) => {
  const products = readDB('products.json');
  const key = req.params.id;
  const product = /^\d+$/.test(key) ? products.find(p => p.id === parseInt(key)) : products.find(p => p.slug === key);
  // drafts are visible only to a signed-in admin (preview)
  if (!product || (!isPublished(product) && !adminFromRequest(req))) return res.status(404).json({ error: 'Product not found' });
  res.json({ ...publicProduct(product), status: product.status || 'published' });
});

// GET categories (public) — the store's category tree with live product counts
app.get('/api/categories', (req, res) => {
  const live = readDB('products.json').filter(isPublished);
  const cats = TAXONOMY.map(c => ({ slug: c.slug, name: c.name, icon: c.icon,
    count: live.filter(p => p.cat === c.slug).length,
    subs: c.subs.map(s => ({ name: s, count: live.filter(p => p.cat === c.slug && p.subcategory === s).length })).filter(s => s.count) }));
  // categories used by existing products but not in the taxonomy are kept too
  for (const slug of [...new Set(live.map(p => p.cat))]) if (!cats.find(c => c.slug === slug)) cats.push({ slug, name: slug.charAt(0).toUpperCase() + slug.slice(1), icon: '📦', count: live.filter(p => p.cat === slug).length, subs: [] });
  res.json(cats);
});

// ─── Image Processing Helper ──────────────────────────
function saveBase64Image(dataStr) {
  if (!dataStr || !dataStr.startsWith('data:image')) return dataStr;
  const matches = dataStr.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
  if (!matches || matches.length !== 3) return dataStr;
  const ext = matches[1];
  const buffer = Buffer.from(matches[2], 'base64');
  const filename = `img_${Date.now()}_${Math.floor(Math.random()*1000)}.${ext}`;
  const dir = path.join(__dirname, 'uploads');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);
  return `/uploads/${filename}`;
}

// POST — Add new product (admin only)
app.post('/api/products', requireAuth, (req, res) => {
  const products = readDB('products.json');
  let { name, cat, brand, price, inStock, icon, desc, photo1, photo2, photo3 } = req.body;
  if (!name || !cat || !brand) {
    return res.status(400).json({ error: 'name, cat, brand are required' });
  }
  const hasPrice = price !== undefined && price !== null && price !== '' && Number(price) > 0;
  const newProduct = {
    id: products.length > 0 ? Math.max(...products.map(p => p.id)) + 1 : 1,
    name,
    cat,
    brand,
    inStock: inStock !== undefined ? Boolean(inStock) : true,
    icon: icon || '📦',
    photo1: saveBase64Image(photo1) || '',
    photo2: saveBase64Image(photo2) || '',
    photo3: saveBase64Image(photo3) || '',
    price: hasPrice ? Number(price) : null,              // null = "Contact for Price"
    priceStatus: hasPrice ? 'approved' : 'pending',
    priceLocked: hasPrice,
    status: ['draft', 'published'].includes(req.body.status) ? req.body.status : 'published',
    subcategory: req.body.subcategory || '',
    oldPrice: req.body.oldPrice ? Number(req.body.oldPrice) : null,
    badge: req.body.badge || '',
    desc: desc || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  products.push(newProduct);
  writeDB('products.json', products);
  res.status(201).json(newProduct);
});

// PUT — Update product (admin only)
app.put('/api/products/:id', requireAuth, (req, res) => {
  const products = readDB('products.json');
  const idx = products.findIndex(p => p.id === parseInt(req.params.id));
  if (idx === -1) return res.status(404).json({ error: 'Product not found' });
  
  const { id: _id, importMeta, priceStatus: _ps, priceLocked: _pl, ...updatedData } = req.body; // import metadata is managed by the importer
  if (updatedData.status !== undefined && !['draft', 'published'].includes(updatedData.status)) delete updatedData.status;
  if (updatedData.photo1) updatedData.photo1 = saveBase64Image(updatedData.photo1);
  if (updatedData.photo2) updatedData.photo2 = saveBase64Image(updatedData.photo2);
  if (updatedData.photo3) updatedData.photo3 = saveBase64Image(updatedData.photo3);
  
  products[idx] = {
    ...products[idx],
    ...updatedData,
    id: products[idx].id,
    // an admin-entered price is a confirmed selling price: the importer never overwrites it
    ...('price' in req.body ? (Number(req.body.price) > 0
      ? { price: Number(req.body.price), priceStatus: 'approved', priceLocked: true, priceSource: 'manual', suggestedPrice: undefined }
      : (req.body.price === null || req.body.price === '' ? { price: null, priceStatus: 'pending', priceLocked: false } : { price: products[idx].price })) : { price: products[idx].price }),
    oldPrice: req.body.oldPrice ? Number(req.body.oldPrice) : products[idx].oldPrice,
    inStock: req.body.inStock !== undefined ? Boolean(req.body.inStock) : products[idx].inStock,
    updatedAt: new Date().toISOString()
  };
  writeDB('products.json', products);
  res.json(products[idx]);
});

// DELETE — Remove product (admin only)
app.delete('/api/products/:id', requireAuth, (req, res) => {
  const products = readDB('products.json');
  const filtered = products.filter(p => p.id !== parseInt(req.params.id));
  if (filtered.length === products.length) return res.status(404).json({ error: 'Product not found' });
  writeDB('products.json', filtered);
  const offers = readDB('supplier_offers.json');
  const keep = offers.filter(o => o.productId !== parseInt(req.params.id));
  if (keep.length !== offers.length) writeDB('supplier_offers.json', keep);
  res.json({ success: true, message: 'Product deleted successfully' });
});

// PATCH — Toggle stock status (admin only)
app.patch('/api/products/:id/stock', requireAuth, (req, res) => {
  const products = readDB('products.json');
  const product = products.find(p => p.id === parseInt(req.params.id));
  if (!product) return res.status(404).json({ error: 'Product not found' });
  product.inStock = !product.inStock;
  product.updatedAt = new Date().toISOString();
  writeDB('products.json', products);
  res.json(product);
});

// ════════════════════════════════════════════════════
//  ADMIN CATALOGUE ROUTES (drafts, review, publishing, supplier prices)
// ════════════════════════════════════════════════════
// GET all products incl. drafts, with review flags (admin only)
app.get('/api/admin/products', requireAuth, (req, res) => {
  const products = readDB('products.json');
  const offers = readDB('supplier_offers.json');
  const byProduct = new Map();
  for (const o of offers) if (o.status === 'active') { if (!byProduct.has(o.productId)) byProduct.set(o.productId, []); byProduct.get(o.productId).push(o); }
  res.json(products.map(p => ({
    ...p,
    status: p.status || 'published',
    activeOffers: (byProduct.get(p.id) || []).map(o => ({ supplier: o.supplier, priceListDate: o.priceListDate, prices: o.prices, sourceFile: o.sourceFile })),
  })));
});

// GET supplier price history of one product (admin only)
app.get('/api/admin/products/:id/offers', requireAuth, (req, res) => {
  const offers = readDB('supplier_offers.json').filter(o => o.productId === parseInt(req.params.id));
  res.json(offers.sort((a, b) => String(b.priceListDate || '').localeCompare(String(a.priceListDate || ''))));
});

// POST publish / unpublish products (admin approval). Body: { ids:[...], status:'published'|'draft' }
app.post('/api/admin/products/status', requireAuth, (req, res) => {
  const { ids, status } = req.body || {};
  if (!Array.isArray(ids) || !ids.length || !['published', 'draft'].includes(status)) return res.status(400).json({ error: 'ids[] and status (published|draft) required' });
  const products = readDB('products.json');
  const set = new Set(ids.map(Number));
  const now = new Date().toISOString();
  let changed = 0, withoutPrice = 0;
  for (const p of products) {
    if (!set.has(p.id)) continue;
    p.status = status;
    if (status === 'published') {
      p.publishedAt = now; p.publishedBy = req.admin.username;
      if (Number(p.price) > 0) { p.priceStatus = 'approved'; } else withoutPrice++;
      if (p.importMeta) p.importMeta.reviewedBy = req.admin.username;
    }
    p.updatedAt = now; changed++;
  }
  writeDB('products.json', products);
  res.json({ success: true, changed, publishedWithoutPrice: status === 'published' ? withoutPrice : 0 });
});

// Bulk Product Import (admin only — see backend/importer)
app.use('/api/admin/import', importRouter({ requireAuth, jwtVerify: t => jwt.verify(t, JWT_SECRET) }));

// ════════════════════════════════════════════════════
//  ORDER ROUTES
// ════════════════════════════════════════════════════
// POST — Place new order (public, optionally attaches userId)
app.post('/api/orders', (req, res) => {
  const orders = readDB('orders.json');
  const { customer, cart, paymentMethod } = req.body;
  if (!customer || !cart || !Array.isArray(cart) || cart.length === 0) {
    return res.status(400).json({ error: 'customer and cart items are required' });
  }
  // Only live products with an approved price can be ordered; prices come from the catalogue, not the browser.
  const catalogue = readDB('products.json');
  const lines = [];
  for (const item of cart) {
    const p = catalogue.find(x => x.id === parseInt(item.id));
    const qty = Math.max(1, Math.min(999, parseInt(item.qty) || 1));
    if (!p || !isPublished(p)) return res.status(400).json({ error: `"${item.name || item.id}" is no longer available` });
    if (!(Number(p.price) > 0)) return res.status(400).json({ error: `"${p.name}" has no online price yet — please contact us for a quote` });
    lines.push({ id: p.id, name: p.name, price: Number(p.price), qty, icon: p.icon });
  }
  const subtotal = lines.reduce((s, i) => s + i.price * i.qty, 0);
  const gst = Math.round(subtotal * 0.18);                       // same calculation as checkout.html
  const delivery = subtotal > 999 ? 0 : 200;
  const newOrder = {
    orderId: '#VSIT-' + Date.now().toString().slice(-6),
    customer,
    cart: lines,
    subtotal,
    gst,
    total: subtotal + gst + delivery,
    paymentMethod: paymentMethod || 'cod',
    status: 'pending',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  // Attach userId if a valid user token was sent
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const decoded = jwt.verify(authHeader.split(' ')[1], USER_JWT_SECRET);
      newOrder.userId = decoded.userId;
    } catch (e) { /* guest order */ }
  }
  orders.push(newOrder);
  writeDB('orders.json', orders);
  res.status(201).json({ success: true, orderId: newOrder.orderId, order: newOrder });
});

// GET — All orders (admin only)
app.get('/api/orders', requireAuth, (req, res) => {
  const orders = readDB('orders.json');
  const { status } = req.query;
  let result = [...orders].reverse();
  if (status) result = result.filter(o => o.status === status);
  res.json(result);
});

// PATCH — Update order status (admin only)
app.patch('/api/orders/:orderId/status', requireAuth, (req, res) => {
  const orders = readDB('orders.json');
  const order = orders.find(o => o.orderId === req.params.orderId);
  if (!order) return res.status(404).json({ error: 'Order not found' });
  const validStatuses = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'];
  if (!validStatuses.includes(req.body.status)) {
    return res.status(400).json({ error: 'Invalid status. Valid: ' + validStatuses.join(', ') });
  }
  order.status = req.body.status;
  order.updatedAt = new Date().toISOString();
  writeDB('orders.json', orders);
  res.json(order);
});

// DELETE — Delete order (admin only)
app.delete('/api/orders/:orderId', requireAuth, (req, res) => {
  const orders = readDB('orders.json');
  const filtered = orders.filter(o => o.orderId !== req.params.orderId);
  if (filtered.length === orders.length) return res.status(404).json({ error: 'Order not found' });
  writeDB('orders.json', filtered);
  res.json({ success: true, message: 'Order deleted' });
});

// ════════════════════════════════════════════════════
//  USER ROUTES
// ════════════════════════════════════════════════════

// POST — Register new user
app.post('/api/users/register', (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) return res.status(400).json({ error: 'name, email, password required' });
  if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  const users = readDB('users.json');
  if (users.find(u => u.email.toLowerCase() === email.toLowerCase())) {
    return res.status(409).json({ error: 'Email already registered. Please login.' });
  }
  const hash = bcrypt.hashSync(password, 10);
  const newUser = {
    userId: 'usr_' + Date.now(),
    name: name.trim(),
    email: email.toLowerCase().trim(),
    password: hash,
    phone: '',
    addresses: [],
    wishlist: [],
    createdAt: new Date().toISOString()
  };
  users.push(newUser);
  writeDB('users.json', users);
  const token = jwt.sign({ userId: newUser.userId, name: newUser.name, email: newUser.email }, USER_JWT_SECRET, { expiresIn: '30d' });
  res.status(201).json({ success: true, token, name: newUser.name, email: newUser.email, userId: newUser.userId });
});

// POST — User login
app.post('/api/users/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });
  const users = readDB('users.json');
  const user = users.find(u => u.email.toLowerCase() === email.toLowerCase());
  if (!user || !bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  const token = jwt.sign({ userId: user.userId, name: user.name, email: user.email }, USER_JWT_SECRET, { expiresIn: '30d' });
  res.json({ success: true, token, name: user.name, email: user.email, userId: user.userId });
});

// POST — Verify user token
app.post('/api/users/verify', requireUserAuth, (req, res) => {
  res.json({ valid: true, user: req.user });
});

// GET — Get my profile
app.get('/api/users/me', requireUserAuth, (req, res) => {
  const users = readDB('users.json');
  const user = users.find(u => u.userId === req.user.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const { password, ...safeUser } = user;
  res.json(safeUser);
});

// PUT — Update my profile
app.put('/api/users/me', requireUserAuth, (req, res) => {
  const users = readDB('users.json');
  const idx = users.findIndex(u => u.userId === req.user.userId);
  if (idx === -1) return res.status(404).json({ error: 'User not found' });
  const { name, phone, addresses } = req.body;
  if (name) users[idx].name = name.trim();
  if (phone !== undefined) users[idx].phone = phone;
  if (addresses) users[idx].addresses = addresses;
  users[idx].updatedAt = new Date().toISOString();
  writeDB('users.json', users);
  const { password, ...safeUser } = users[idx];
  res.json(safeUser);
});

// GET — My wishlist
app.get('/api/users/me/wishlist', requireUserAuth, (req, res) => {
  const users = readDB('users.json');
  const user = users.find(u => u.userId === req.user.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json(user.wishlist || []);
});

// POST — Add to wishlist
app.post('/api/users/me/wishlist/:productId', requireUserAuth, (req, res) => {
  const users = readDB('users.json');
  const idx = users.findIndex(u => u.userId === req.user.userId);
  if (idx === -1) return res.status(404).json({ error: 'User not found' });
  const productId = parseInt(req.params.productId);
  if (!users[idx].wishlist) users[idx].wishlist = [];
  if (!users[idx].wishlist.includes(productId)) {
    users[idx].wishlist.push(productId);
    writeDB('users.json', users);
  }
  res.json({ success: true, wishlist: users[idx].wishlist });
});

// DELETE — Remove from wishlist
app.delete('/api/users/me/wishlist/:productId', requireUserAuth, (req, res) => {
  const users = readDB('users.json');
  const idx = users.findIndex(u => u.userId === req.user.userId);
  if (idx === -1) return res.status(404).json({ error: 'User not found' });
  const productId = parseInt(req.params.productId);
  users[idx].wishlist = (users[idx].wishlist || []).filter(id => id !== productId);
  writeDB('users.json', users);
  res.json({ success: true, wishlist: users[idx].wishlist });
});

// GET — My order history
app.get('/api/users/me/orders', requireUserAuth, (req, res) => {
  const orders = readDB('orders.json');
  const userOrders = [...orders].reverse().filter(o => o.userId === req.user.userId);
  res.json(userOrders);
});

// ════════════════════════════════════════════════════
//  MEMBERS ROUTES (admin only)
// ════════════════════════════════════════════════════

// GET — All registered members with order counts
app.get('/api/users', requireAuth, (req, res) => {
  const users = readDB('users.json');
  const orders = readDB('orders.json');
  const members = users.map(({ password, ...u }) => {
    const userOrders = orders.filter(o => o.userId === u.userId);
    return {
      ...u,
      totalOrders: userOrders.length,
      totalSpent: userOrders
        .filter(o => o.status !== 'cancelled')
        .reduce((sum, o) => sum + (o.total || 0), 0)
    };
  });
  // newest first
  res.json(members.reverse());
});

// DELETE — Remove a member (admin only)
app.delete('/api/users/:userId', requireAuth, (req, res) => {
  const users = readDB('users.json');
  const filtered = users.filter(u => u.userId !== req.params.userId);
  if (filtered.length === users.length) return res.status(404).json({ error: 'User not found' });
  writeDB('users.json', filtered);
  res.json({ success: true, message: 'Member deleted' });
});

// ════════════════════════════════════════════════════
//  DASHBOARD STATS (admin only)
// ════════════════════════════════════════════════════
app.get('/api/stats', requireAuth, (req, res) => {
  const products = readDB('products.json');
  const orders = readDB('orders.json');
  const users = readDB('users.json');

  const totalRevenue = orders
    .filter(o => o.status !== 'cancelled')
    .reduce((sum, o) => sum + (o.total || 0), 0);

  const catBreakdown = {};
  products.forEach(p => {
    catBreakdown[p.cat] = (catBreakdown[p.cat] || 0) + 1;
  });

  const ordersByStatus = {};
  orders.forEach(o => {
    ordersByStatus[o.status] = (ordersByStatus[o.status] || 0) + 1;
  });

  res.json({
    products: {
      total: products.length,
      published: products.filter(isPublished).length,
      drafts: products.filter(p => !isPublished(p)).length,
      inStock: products.filter(p => p.inStock).length,
      outOfStock: products.filter(p => !p.inStock).length,
      byCategory: catBreakdown
    },
    orders: {
      total: orders.length,
      byStatus: ordersByStatus,
      recent: [...orders].reverse().slice(0, 5)
    },
    revenue: {
      total: totalRevenue,
      formatted: 'Rs ' + totalRevenue.toLocaleString('en-LK')
    },
    members: {
      total: users.length
    }
  });
});

// ════════════════════════════════════════════════════
//  SEO PRODUCT URLS  /product/<slug>
// ════════════════════════════════════════════════════
const escHtml = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
app.get('/product/:slug', (req, res) => {
  const products = readDB('products.json');
  const p = products.find(x => x.slug === req.params.slug || String(x.id) === req.params.slug);
  let html = fs.readFileSync(path.join(__dirname, '../frontend/product-detail.html'), 'utf8');
  const visible = p && (isPublished(p) || adminFromRequest(req));
  const head = ['<base href="/">'];
  if (p && isPublished(p)) {
    const seo = p.seo || {};
    const title = seo.metaTitle || `${p.name} | VSIT`;
    const desc = seo.metaDescription || p.shortDescription || p.desc || '';
    const img = (p.images && p.images[0] && p.images[0].large) || p.photo1 || '';
    html = html.replace(/<title>[^<]*<\/title>/, `<title>${escHtml(title)}</title>`)
      .replace(/<meta name="description" content="[^"]*"\/?>/, `<meta name="description" content="${escHtml(desc)}"/>`);
    head.push(`<link rel="canonical" href="/product/${escHtml(p.slug || p.id)}">`);
    if (seo.keywords && seo.keywords.length) head.push(`<meta name="keywords" content="${escHtml(seo.keywords.join(', '))}">`);
    head.push(`<meta property="og:title" content="${escHtml(title)}">`, `<meta property="og:description" content="${escHtml(desc)}">`);
    if (img) head.push(`<meta property="og:image" content="${escHtml(img)}">`);
    const ld = { '@context': 'https://schema.org', '@type': 'Product', name: p.name, brand: { '@type': 'Brand', name: p.brand }, sku: p.partNumber || p.model || undefined, mpn: p.partNumber || undefined, description: desc, image: img || undefined };
    if (Number(p.price) > 0) ld.offers = { '@type': 'Offer', priceCurrency: 'LKR', price: p.price, availability: p.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' };
    head.push(`<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`);
  }
  head.push(`<script>window.__PRODUCT_ID__ = ${visible ? Number(p.id) : 0};</script>`);
  html = html.replace('<head>', '<head>\n' + head.join('\n'));
  res.status(visible ? 200 : 404).type('html').send(html);
});

// ─── Start server ─────────────────────────────────────
initAdmin();
app.listen(PORT, () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════╗');
  console.log('║      VSIT Store Backend — Running! 🚀         ║');
  console.log('╠══════════════════════════════════════════════╣');
  console.log(`║  🌐 Store:   http://localhost:${PORT}/            ║`);
  console.log(`║  🔧 Admin:   http://localhost:${PORT}/admin.html   ║`);
  console.log(`║  📡 API:     http://localhost:${PORT}/api/          ║`);
  console.log('╠══════════════════════════════════════════════╣');
  console.log('║  👤 Admin Login:                              ║');
  console.log('║     Username: vsit_admin                      ║');
  console.log('║     Password: admin@123                       ║');
  console.log('╚══════════════════════════════════════════════╝');
  console.log('');
});
