const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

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
  let products = readDB('products.json');
  const { cat, search, inStock } = req.query;
  if (cat && cat !== 'all') products = products.filter(p => p.cat === cat);
  if (search) products = products.filter(p =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    p.brand.toLowerCase().includes(search.toLowerCase())
  );
  if (inStock !== undefined) products = products.filter(p => p.inStock === (inStock === 'true'));
  res.json(products);
});

// GET single product (public)
app.get('/api/products/:id', (req, res) => {
  const products = readDB('products.json');
  const product = products.find(p => p.id === parseInt(req.params.id));
  if (!product) return res.status(404).json({ error: 'Product not found' });
  res.json(product);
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
  if (!name || !cat || !brand || !price) {
    return res.status(400).json({ error: 'name, cat, brand, price are required' });
  }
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
    price: Number(price),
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
  
  const updatedData = { ...req.body };
  if (updatedData.photo1) updatedData.photo1 = saveBase64Image(updatedData.photo1);
  if (updatedData.photo2) updatedData.photo2 = saveBase64Image(updatedData.photo2);
  if (updatedData.photo3) updatedData.photo3 = saveBase64Image(updatedData.photo3);
  
  products[idx] = {
    ...products[idx],
    ...updatedData,
    id: products[idx].id,
    price: req.body.price ? Number(req.body.price) : products[idx].price,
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
//  ORDER ROUTES
// ════════════════════════════════════════════════════
// POST — Place new order (public, optionally attaches userId)
app.post('/api/orders', (req, res) => {
  const orders = readDB('orders.json');
  const { customer, cart, total, paymentMethod } = req.body;
  if (!customer || !cart || !Array.isArray(cart) || cart.length === 0) {
    return res.status(400).json({ error: 'customer and cart items are required' });
  }
  const newOrder = {
    orderId: '#VSIT-' + Date.now().toString().slice(-6),
    customer,
    cart,
    subtotal: req.body.subtotal || 0,
    gst: req.body.gst || 0,
    total: total || 0,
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
