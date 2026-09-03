// Global Script - runs on every page
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  updateCartCount();
  initScrollEffects();
  highlightActiveNav();
  initCounters();
});

// ── THEME TOGGLE ───────────────────────────────────────
function initTheme() {
  const saved = localStorage.getItem('vsit-theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
  updateToggleLabel(saved);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('vsit-theme', next);
  updateToggleLabel(next);
}

function updateToggleLabel(theme) {
  const icon = document.getElementById('toggle-icon');
  if (icon) icon.textContent = theme === 'dark' ? '🌙' : '☀️';
}

function toggleNav() {
  document.getElementById('navLinks').classList.toggle('open');
}

function highlightActiveNav() {
  const page = window.location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.nav-links a').forEach(a => {
    a.classList.remove('active');
    if (a.getAttribute('href') === page) a.classList.add('active');
  });
}

function initCounters() {
  const stats = document.querySelectorAll('.stat h3');
  if (!stats.length) return;

  const easeOut = t => 1 - Math.pow(1 - t, 4); // easeOutQuart

  function animateCounter(el) {
    const raw = el.textContent.trim();          // e.g. "500+" or "24/7"
    const match = raw.match(/^(\d+)(.*)/);      // split number from suffix
    if (!match) return;                          // "24/7" — no match, skip

    const target = parseInt(match[1]);
    const suffix = match[2] || '';
    const duration = 1800;
    const start = performance.now();

    function step(now) {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      const value = Math.round(easeOut(progress) * target);
      el.textContent = value + suffix;
      if (progress < 1) requestAnimationFrame(step);
      else el.textContent = target + suffix; // ensure exact end value
    }
    requestAnimationFrame(step);
  }

  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        animateCounter(entry.target);
        observer.unobserve(entry.target); // fire only once
      }
    });
  }, { threshold: 0.4 });

  stats.forEach(el => observer.observe(el));
}

function initScrollEffects() {
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (e.isIntersecting) { e.target.style.opacity='1'; e.target.style.transform='translateY(0)'; }
    });
  }, { threshold:0.1 });

  document.querySelectorAll('.feature-card,.cat-card,.product-card,.team-card,.about-point,.contact-card,.stat').forEach(el => {
    el.style.transition = 'opacity .6s ease, transform .6s ease';
    el.style.opacity = '0';
    el.style.transform = 'translateY(20px)';
    obs.observe(el);
  });
}

// Navbar scroll effect — deepen glass on scroll
window.addEventListener('scroll', () => {
  const nav = document.getElementById('navbar');
  if (nav) {
    nav.classList.toggle('scrolled', window.scrollY > 40);
  }
});

// ── CUSTOM CURSOR ──────────────────────────────────────
(function () {
  // Inject elements
  const dot  = document.createElement('div'); dot.id  = 'cursor-dot';
  const ring = document.createElement('div'); ring.id = 'cursor-ring';
  document.body.appendChild(dot);
  document.body.appendChild(ring);

  let mx = -100, my = -100; // raw mouse position
  let rx = -100, ry = -100; // ring position (smoothed)

  // Move dot instantly
  document.addEventListener('mousemove', e => {
    mx = e.clientX; my = e.clientY;
    dot.style.left  = mx + 'px';
    dot.style.top   = my + 'px';
  });

  // Smooth ring via lerp
  function lerp(a, b, t) { return a + (b - a) * t; }
  (function animRing() {
    rx = lerp(rx, mx, 0.12);
    ry = lerp(ry, my, 0.12);
    ring.style.left = rx + 'px';
    ring.style.top  = ry + 'px';
    requestAnimationFrame(animRing);
  })();

  // Hover state on interactive elements
  const hoverEls = 'a, button, [onclick], .cat-card, .product-card, .filter-btn, .pay-method, .nav-cart, select, input, textarea';
  document.addEventListener('mouseover', e => {
    if (e.target.closest(hoverEls)) document.body.classList.add('cursor-hover');
  });
  document.addEventListener('mouseout', e => {
    if (e.target.closest(hoverEls)) document.body.classList.remove('cursor-hover');
  });

  // Spark particles on click
  const sparkColors = ['#e63946','#4361ee','#7b2fff','#fff','#4ade80'];
  document.addEventListener('click', e => {
    document.body.classList.add('cursor-click');
    setTimeout(() => document.body.classList.remove('cursor-click'), 150);

    // Spawn 6 sparks
    for (let i = 0; i < 6; i++) {
      const s = document.createElement('div');
      s.className = 'cursor-spark';
      const angle = (i / 6) * 360;
      const dist  = 28 + Math.random() * 20;
      const tx = Math.cos(angle * Math.PI / 180) * dist + 'px';
      const ty = Math.sin(angle * Math.PI / 180) * dist + 'px';
      s.style.cssText = `left:${e.clientX}px;top:${e.clientY}px;background:${sparkColors[i%sparkColors.length]};--tx:${tx};--ty:${ty}`;
      document.body.appendChild(s);
      setTimeout(() => s.remove(), 520);
    }
  });

  // Hide when leaving window
  document.addEventListener('mouseleave', () => { dot.style.opacity='0'; ring.style.opacity='0'; });
  document.addEventListener('mouseenter', () => { dot.style.opacity='1'; ring.style.opacity='1'; });
})();

