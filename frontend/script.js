// Global Script - runs on every page
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  updateCartCount();
  initScrollEffects();
  highlightActiveNav();
  initCounters();
  updateUserNav();
  initSlideshow();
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

// ── USER AUTH HELPERS ────────────────────────────────
// getUserToken / saveUserToken / clearUserToken live in data.js (loaded first)

function getUserInfo() {
  const token = getUserToken();
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    if (payload.exp && payload.exp * 1000 < Date.now()) { clearUserToken(); return null; }
    return payload;
  } catch(e) { clearUserToken(); return null; }
}

function isLoggedIn() { return getUserInfo() !== null; }

function logoutUser() {
  clearUserToken();
  updateUserNav();
  if (typeof showToast === 'function') showToast('Logged out. See you soon! 👋');
  setTimeout(() => { window.location = 'index.html'; }, 1000);
}

function updateUserNav() {
  const el = document.getElementById('userNavBtn');
  if (!el) return;
  const info = getUserInfo();
  if (info) {
    const initials = (info.name || 'U').split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
    el.innerHTML = `<div class="user-avatar-btn" onclick="window.location='profile.html'" title="${info.name} — My Profile">${initials}</div>`;
  } else {
    el.innerHTML = `<a href="login.html" class="nav-login-btn">👤 Login</a>`;
  }
}

// ── SLIDESHOW ─────────────────────────────────────────
let slideIndex = 1;
let slideTimer;

function initSlideshow() {
  const slides = document.getElementsByClassName("mySlides");
  if (slides.length > 0) {
    showSlides(slideIndex);
    startSlideTimer();
  }
}

function plusSlides(n) {
  clearTimeout(slideTimer);
  showSlides(slideIndex += n);
  startSlideTimer();
}

function currentSlide(n) {
  clearTimeout(slideTimer);
  showSlides(slideIndex = n);
  startSlideTimer();
}

function showSlides(n) {
  let i;
  let slides = document.getElementsByClassName("mySlides");
  let dots = document.getElementsByClassName("slide-dot");
  if (!slides || slides.length === 0) return;
  if (n > slides.length) {slideIndex = 1}    
  if (n < 1) {slideIndex = slides.length}
  for (i = 0; i < slides.length; i++) {
    slides[i].style.display = "none";  
  }
  if (dots && dots.length > 0) {
    for (i = 0; i < dots.length; i++) {
      dots[i].className = dots[i].className.replace(" active", "");
    }
  }
  slides[slideIndex-1].style.display = "block";  
  if (dots && dots.length > 0) dots[slideIndex-1].className += " active";
}

function startSlideTimer() {
  slideTimer = setTimeout(() => {
    plusSlides(1);
  }, 5000);
}

