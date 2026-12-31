// VSIT Product Data
const products = [
  // LAPTOPS
  { id:1,  name:"HP Pavilion 15 Core i5",        cat:"laptops",    brand:"HP",        inStock:true,  icon:"💻", price:52999,  oldPrice:59999,  badge:"Hot Deal",     desc:"Intel Core i5-13th Gen, 8GB RAM, 512GB SSD, 15.6\" FHD Display, Windows 11" },
  { id:2,  name:"Dell Inspiron 14 Core i7",       cat:"laptops",    brand:"Dell",      inStock:true,  icon:"💻", price:74999,  oldPrice:84999,  badge:"Best Seller",  desc:"Intel Core i7-13th Gen, 16GB RAM, 1TB SSD, 14\" FHD Anti-glare, Win 11 Pro" },
  { id:3,  name:"Lenovo IdeaPad Slim 5",          cat:"laptops",    brand:"Lenovo",    inStock:true,  icon:"💻", price:48500,  oldPrice:55000,  badge:"New",          desc:"AMD Ryzen 5 7530U, 8GB RAM, 512GB SSD, 15.6\" FHD IPS, Backlit Keyboard" },
  { id:4,  name:"ASUS VivoBook 16X",              cat:"laptops",    brand:"ASUS",      inStock:false, icon:"💻", price:62000,  oldPrice:70000,  badge:"Sale",         desc:"Intel Core i5-12th Gen, 16GB RAM, 512GB SSD, 16\" WUXGA Display, Silver" },
  // CCTV
  { id:5,  name:"Hikvision 4CH HD DVR Kit",       cat:"cctv",       brand:"Hikvision", inStock:true,  icon:"📷", price:8999,   oldPrice:11999,  badge:"Hot Deal",     desc:"4-Channel DVR + 4 Dome Cameras, 2MP 1080p, Night Vision 20m, IP66 Rated" },
  { id:6,  name:"CP Plus 8CH CCTV System",        cat:"cctv",       brand:"CP Plus",   inStock:true,  icon:"📷", price:14999,  oldPrice:18999,  badge:"Best Seller",  desc:"8-Channel NVR, 8 IP Cameras 2MP, 1TB HDD included, Mobile Viewing App" },
  { id:7,  name:"Dahua 2MP IP Bullet Camera",     cat:"cctv",       brand:"Dahua",     inStock:true,  icon:"📷", price:3499,   oldPrice:4500,   badge:"New",          desc:"2MP Full HD, IR Night Vision 30m, IP67 Weatherproof, H.265+, PoE Support" },
  { id:8,  name:"Hikvision PTZ Speed Dome",       cat:"cctv",       brand:"Hikvision", inStock:false, icon:"📷", price:22999,  oldPrice:27000,  badge:"Premium",      desc:"4MP 25x Optical Zoom, Smart Tracking, IP66+IK10, 360° Continuous Rotation" },
  // PRINTERS
  { id:9,  name:"HP LaserJet MFP M236d",          cat:"printers",   brand:"HP",        inStock:true,  icon:"🖨️", price:12999,  oldPrice:15500,  badge:"Hot Deal",     desc:"Print/Scan/Copy, 30 PPM, Auto Duplex, USB, 1200 DPI, Compact Design" },
  { id:10, name:"Epson L3250 EcoTank",            cat:"printers",   brand:"Epson",     inStock:true,  icon:"🖨️", price:14500,  oldPrice:17000,  badge:"Best Seller",  desc:"Print/Scan/Copy, WiFi, 5760 DPI, Low Cost per Page, Mobile Printing" },
  { id:11, name:"Canon PIXMA G3770",              cat:"printers",   brand:"Canon",     inStock:true,  icon:"🖨️", price:11999,  oldPrice:13999,  badge:"New",          desc:"MegaTank Printer, WiFi, ADF, Auto Duplex Scan, 4800 DPI Color Output" },
  { id:12, name:"HP Color LaserJet Pro",          cat:"printers",   brand:"HP",        inStock:false, icon:"🖨️", price:29999,  oldPrice:35000,  badge:"Premium",      desc:"Color Laser MFP, 21 PPM Color, WiFi+NFC, Duplex Print/Scan/Copy, A4" },
  // DESKTOPS
  { id:13, name:"HP Desktop Pro 280 G9",          cat:"desktops",   brand:"HP",        inStock:true,  icon:"🖥️", price:34999,  oldPrice:42000,  badge:"Hot Deal",     desc:"Intel Core i5-12th Gen, 8GB DDR4, 512GB SSD, DVD-RW, Win 11 Pro" },
  { id:14, name:"Dell OptiPlex 7010 MT",          cat:"desktops",   brand:"Dell",      inStock:true,  icon:"🖥️", price:44999,  oldPrice:52000,  badge:"Best Seller",  desc:"Intel Core i7-12th Gen, 16GB RAM, 1TB HDD+256GB SSD, WiFi, Win 11 Pro" },
  { id:15, name:"VSIT Custom Gaming PC",          cat:"desktops",   brand:"VSIT",      inStock:true,  icon:"🖥️", price:55000,  oldPrice:65000,  badge:"Custom Build", desc:"Intel Core i5-13th Gen, RTX 3060, 16GB DDR5, 1TB NVMe, RGB Cabinet" },
  { id:16, name:"All-in-One PC 23.8\" FHD",      cat:"desktops",   brand:"HP",        inStock:true,  icon:"🖥️", price:39999,  oldPrice:46000,  badge:"New",          desc:"Intel Core i3-12th Gen, 8GB RAM, 256GB SSD, 23.8\" FHD Touch, Webcam" },
  // SECURITY
  { id:17, name:"ZKTeco Biometric Attendance",    cat:"security",   brand:"ZKTeco",    inStock:true,  icon:"🔐", price:5999,   oldPrice:7999,   badge:"Hot Deal",     desc:"Fingerprint + Password, 500 Users, USB/TCP-IP, Door Access Control" },
  { id:18, name:"Essl Face Recognition Terminal", cat:"security",   brand:"Essl",      inStock:true,  icon:"🔐", price:14999,  oldPrice:19000,  badge:"Best Seller",  desc:"Face+Fingerprint+Card, 1000 Faces, Temp Detection, WiFi, Access Control" },
  { id:19, name:"Magnetic Door Lock 600lbs",      cat:"security",   brand:"Generic",   inStock:true,  icon:"🔐", price:2499,   oldPrice:3200,   badge:"Sale",         desc:"600 lbs Holding Force, 12VDC, NO/NC Mode, LED Indicator, Fire Alarm Link" },
  { id:20, name:"Smart Video Door Bell",          cat:"security",   brand:"TP-Link",   inStock:false, icon:"🔐", price:3999,   oldPrice:5000,   badge:"New",          desc:"1080p HD Video, Night Vision, Two-Way Audio, Motion Alert, WiFi App Control" },
  // NETWORKING
  { id:21, name:"TP-Link WiFi 6 Router AX3000",  cat:"networking", brand:"TP-Link",   inStock:true,  icon:"🌐", price:5999,   oldPrice:7500,   badge:"Hot Deal",     desc:"WiFi 6, Dual Band 3000 Mbps, MU-MIMO, 4 LAN Ports, Parental Controls" },
  { id:22, name:"Cisco 24-Port Managed Switch",  cat:"networking", brand:"Cisco",     inStock:true,  icon:"🌐", price:18999,  oldPrice:24000,  badge:"Enterprise",   desc:"24-Port Gigabit, PoE+, VLAN, QoS, SNMP, Rack Mount, Fanless Design" },
  { id:23, name:"D-Link 8-Port PoE Switch",      cat:"networking", brand:"D-Link",    inStock:true,  icon:"🌐", price:4499,   oldPrice:5500,   badge:"New",          desc:"8-Port 10/100Mbps PoE, 65W Power Budget, Unmanaged, Plug & Play" },
  { id:24, name:"Ubiquiti UniFi AP AC Pro",      cat:"networking", brand:"Ubiquiti",  inStock:false, icon:"🌐", price:12999,  oldPrice:15000,  badge:"Premium",      desc:"Enterprise WiFi 5, 1750 Mbps, 3x3 MIMO, Dual Band, Ceiling Mount, PoE" },
];

// ── Cart helpers ─────────────────────────────────────
function getCart() { return JSON.parse(localStorage.getItem('vsit_cart') || '[]'); }
function saveCart(c) { localStorage.setItem('vsit_cart', JSON.stringify(c)); }

// ── User token helpers (must be in data.js so login.html / profile.html can use before script.js) ─
function getUserToken() { return localStorage.getItem('vsit_user_token'); }
function saveUserToken(t) { localStorage.setItem('vsit_user_token', t); }
function clearUserToken() { localStorage.removeItem('vsit_user_token'); }

// ── Wishlist helpers ──────────────────────────────────
function getLocalWishlist() { return JSON.parse(localStorage.getItem('vsit_wishlist') || '[]'); }
function saveLocalWishlist(ids) { localStorage.setItem('vsit_wishlist', JSON.stringify(ids)); }
function isWishlisted(id) { return getLocalWishlist().includes(id); }

async function toggleWishlist(id, heartEl) {
  const wishlisted = isWishlisted(id);
  const list = getLocalWishlist();
  if (wishlisted) {
    saveLocalWishlist(list.filter(i => i !== id));
    if (heartEl) heartEl.textContent = '🤍';
    showToast('Removed from wishlist');
  } else {
    saveLocalWishlist([...list, id]);
    if (heartEl) heartEl.textContent = '❤️';
    showToast('❤️ Added to wishlist!');
  }
  const token = getUserToken();
  if (token) {
    try {
      await fetch(`http://localhost:3000/api/users/me/wishlist/${id}`, {
        method: wishlisted ? 'DELETE' : 'POST',
        headers: { 'Authorization': 'Bearer ' + token }
      });
    } catch(e) { /* server offline — local only */ }
  }
}

function addToCart(id) {
  const cart = getCart();
  const prod = products.find(p => p.id === id);
  const existing = cart.find(i => i.id === id);
  if (existing) existing.qty++;
  else cart.push({ ...prod, qty:1 });
  saveCart(cart);
  updateCartCount();
  showToast(`"${prod.name}" added to cart!`);
}

function updateCartCount() {
  const cart = getCart();
  const total = cart.reduce((s,i) => s+i.qty, 0);
  document.querySelectorAll('#cartCount').forEach(el => el.textContent = total);
}

function showToast(msg) {
  const t = document.getElementById('toast');
  document.getElementById('toastMsg').textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3000);
}

function productCard(p) {
  const wishlisted = isWishlisted(p.id);
  return `
  <div class="product-card" id="prod-${p.id}">
    <div class="product-img" style="cursor:pointer;" onclick="window.location='product-detail.html?id=${p.id}'">
      ${p.badge ? `<div class="product-badge">${p.badge}</div>` : ''}
      ${p.photo1 ? `<img src="${p.photo1}" alt="${String(p.name).replace(/"/g, '&quot;')}" style="width:100%;height:100%;object-fit:cover;border-radius:16px;"/>` : `<span>${p.icon}</span>`}
    </div>
    <div class="product-info">
      <h4>${p.name}</h4>
      <p class="desc">${p.desc || ''}</p>
      <div>
        ${p.price > 0 ? `<span class="product-price">Rs ${p.price.toLocaleString('en-LK')}</span>
        ${p.oldPrice ? `<span class="product-old">Rs ${p.oldPrice.toLocaleString('en-LK')}</span>` : ''}` : '<span class="product-price" style="font-size:1rem;">Contact for Price</span>'}
      </div>
      <div class="product-actions">
        <button class="btn-cart" onclick="addToCart(${p.id})" ${!p.inStock || !(p.price > 0) ? 'disabled style="opacity:.5"' : ''}>${!(p.price > 0) ? '📞 Contact Us' : p.inStock ? '🛒 Add to Cart' : '⏳ Out of Stock'}</button>
        <button class="btn-wish" id="wish-${p.id}" onclick="toggleWishlist(${p.id}, this)">${wishlisted ? '❤️' : '🤍'}</button>
      </div>
    </div>
  </div>`;
}
