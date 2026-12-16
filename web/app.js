import {icon} from './icons.js';
import {
  createMap, googleMapsDirectionsUrl, fetchRoadRoute, fetchRoadDistances,
  getGoogleMapsKey, setGoogleMapsKey, haversineMeters,
} from './map.js';
import {
  cleanupMotion, animateNavIndicator, animatePageEnter,
  animateHomeScroll, animateBuyerEnter, animateSellerScroll, animateSellerItems,
} from './motion.js';
import { initAiAssistant } from './chat.js';
import {
  initAmbient3D, mountNetworkRadar3D, mountSellerPrism3D, mountWelcomeShowcase3D, mountAreasShowcase3D,
} from './three-scenes.js';

const app = document.querySelector('#app');
const headerNav = document.querySelector('#header-nav');
const mobileTabbar = document.querySelector('#mobile-tabbar');
const header = document.querySelector('#header-actions');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');

let data, activeMap, toastTimer, placeholderTimer, orderCountdownTimer;
let ambient3D = null;
let activePage3D = null;
let areas3D = null;
let cleanupScroll3D = null;
let navigation = 0;
let cleanupFullscreen = null;
let routeRenderRevision = 0;

const buyer = {
  term: '',
  product: null,
  start: 0,
  radius: 2000,
  customOrigin: null,
  sortBy: 'distance', // 'distance' | 'price'
  inStockOnly: false,
  dockOpen: true,
};
const seller = {
  shop: null,
  lobbyQuery: '',
  lobbyArea: '',
  query: '',
  status: '',
  category: '',
  sortBy: 'name', // 'name' | 'low-stock' | 'price-desc'
  view: 'grid',   // 'grid' | 'table'
  data: null,
  orders: [],
  revision: 0,
};

function getMyShopIds() {
  try {
    const raw = JSON.parse(localStorage.getItem('nearstock-my-shops') || '[]');
    return Array.isArray(raw) ? raw.map(Number).filter(Number.isFinite) : [];
  } catch {
    return [];
  }
}

function rememberMyShop(id) {
  const clean = Number(id);
  if (!Number.isFinite(clean)) return;
  const list = [clean, ...getMyShopIds().filter(x => x !== clean)].slice(0, 10);
  try { localStorage.setItem('nearstock-my-shops', JSON.stringify(list)); } catch {}
}

function forgetMyShop(id) {
  const clean = Number(id);
  if (!Number.isFinite(clean)) return;
  const list = getMyShopIds().filter(x => x !== clean);
  try { localStorage.setItem('nearstock-my-shops', JSON.stringify(list)); } catch {}
}

const popular = [
  ['AA Batteries', 'BatteryMedium'],
  ['Milk', 'Milk'],
  ['Soap', 'Sparkles'],
  ['Onion', 'ShoppingBasket'],
  ['Potato', 'ShoppingBasket'],
  ['Bread', 'Sandwich'],
  ['First Aid Kit', 'BriefcaseMedical'],
];

const homeDepartments = [
  {id: 'all', label: 'All Departments'},
  {id: 'food', label: 'Food & Daily Groceries'},
  {id: 'home', label: 'Home & Cleaning'},
  {id: 'care', label: 'Personal & Health'},
  {id: 'utility', label: 'Tech, Hardware & More'},
];

const categoryShortcuts = [
  {dept: 'food', category: 'Fresh produce', sample: 'Onion', glyph: 'ShoppingBasket', image: '/images/departments/fresh-produce.webp', items: ['Onion', 'Potato', 'Tomato']},
  {dept: 'food', category: 'Dairy & eggs', sample: 'Milk', glyph: 'Milk', image: '/images/departments/dairy-eggs.webp', items: ['Milk', 'Bread', 'Eggs']},
  {dept: 'food', category: 'Groceries', sample: 'Rice', glyph: 'Package', image: '/images/departments/groceries.webp', items: ['Rice', 'Flour', 'Cooking Oil']},
  {dept: 'food', category: 'Meat & poultry', sample: 'Chicken', glyph: 'ShoppingBasket', image: '/images/departments/meat-poultry.webp', items: ['Chicken', 'Beef', 'Mutton']},
  {dept: 'home', category: 'Home cleaning', sample: 'Laundry Detergent', glyph: 'SlidersHorizontal', image: '/images/departments/home-cleaning.webp', items: ['Laundry Detergent', 'Dishwashing Liquid', 'Broom']},
  {dept: 'home', category: 'Household', sample: 'AA Batteries', glyph: 'BatteryMedium', image: '/images/departments/household.webp', items: ['AA Batteries', 'LED Bulb', 'Tissue Box']},
  {dept: 'home', category: 'Kitchen', sample: 'Aluminum Foil', glyph: 'Package', image: '/images/departments/kitchen.webp', items: ['Aluminum Foil', 'Food Containers', 'Water Bottle']},
  {dept: 'care', category: 'Personal care', sample: 'Soap', glyph: 'Sparkles', image: '/images/departments/personal-care.webp', items: ['Soap', 'Shampoo', 'Toothpaste']},
  {dept: 'care', category: 'First aid', sample: 'First Aid Kit', glyph: 'BriefcaseMedical', image: '/images/departments/first-aid.webp', items: ['First Aid Kit', 'Paracetamol', 'Bandages']},
  {dept: 'care', category: 'Baby care', sample: 'Baby Diapers', glyph: 'Sparkles', image: '/images/departments/baby-care.webp', items: ['Baby Diapers', 'Baby Wipes', 'Baby Soap']},
  {dept: 'utility', category: 'Electronics', sample: 'USB-C Cable', glyph: 'Compass', image: '/images/departments/electronics.webp', items: ['USB-C Cable', 'Phone Charger', 'Power Bank']},
  {dept: 'utility', category: 'Hardware', sample: 'Electrical Tape', glyph: 'Compass', image: '/images/departments/hardware.webp', items: ['Electrical Tape', 'Super Glue', 'Padlock']},
  {dept: 'utility', category: 'Stationery', sample: 'Notebook', glyph: 'Pencil', image: '/images/departments/stationery.webp', items: ['Notebook', 'Ballpoint Pen', 'A4 Paper']},
  {dept: 'utility', category: 'Pet supplies', sample: 'Cat Food', glyph: 'Tag', image: '/images/departments/pet-supplies.webp', items: ['Cat Food', 'Dog Food', 'Bird Seed']},
];

const featuredAreas = [
  'Gulberg III', 'Johar Town', 'Model Town', 'Garden Town',
  'DHA Phase 3', 'DHA Phase 5', 'DHA Phase 6', 'Lahore Cantt',
  'Faisal Town', 'WAPDA Town', 'Allama Iqbal Town', 'Bahria Town',
];
let activeHomeDept = 'all';

const safe = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[ch]);
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const locationNode = id => data.nodes.find(node => node.id === id);
const locationName = id => locationNode(id)?.name ?? '';
const locationLabel = id => {
  const node = locationNode(id);
  return node?.area ? `${node.name}, ${node.area}` : node?.name ?? '';
};
const tile = name => `<span class="icon-tile">${icon(name)}</span>`;
const meters = distance => distance < 1000 ? `${Math.round(distance)} m` : `${+(distance / 1000).toFixed(2)} km`;
const matchDistance = match => match?.roadDistance ?? match?.haversineDistance ?? match?.distance ?? 0;
const formatDuration = (seconds, exact = false) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const mins = Math.max(1, Math.round(seconds / 60));
  const prefix = exact ? '' : '~';
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem ? `${prefix}${hrs} hr ${rem} min drive` : `${prefix}${hrs} hr drive`;
  }
  return `${prefix}${mins} min drive`;
};
const money = paisa => 'Rs ' + new Intl.NumberFormat('en-PK', {
  minimumFractionDigits: paisa % 100 ? 2 : 0, maximumFractionDigits: 2,
}).format(paisa / 100);
const date = value => value ? new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value)) : 'No confirmed update';
const statusOf = quantity => quantity === null ? 'unknown' : quantity === 0 ? 'out' : quantity <= 2 ? 'low' : 'in';

function stockBadge(listing, short = false) {
  const kind = statusOf(listing.quantity);
  const label = {
    unknown: 'Stock unconfirmed',
    out: 'Out of stock',
    low: short ? 'Low stock' : `${listing.quantity} in stock`,
    in: short ? 'In stock' : `${listing.quantity} in stock`,
  }[kind];
  return `<span class="badge ${kind}">${icon(({unknown: 'CircleHelp', out: 'Minus', low: 'CircleAlert', in: 'Check'})[kind])}${label}</span>`;
}

async function api(path, options) {
  const response = await fetch('/api/' + path, options);
  const output = await response.json();
  if (!response.ok) throw new Error(output.error || 'The request failed. Please try again.');
  return output;
}

const unlockedShopPasswords = new Map();

function sellerAuthHeaders(shopId) {
  const pw = unlockedShopPasswords.get(Number(shopId));
  return pw ? {'X-Shop-Password': pw} : {};
}

const write = (path, value, method = 'POST') => {
  const shopId = Number(value?.shop ?? (path === 'shop' ? value?.id : null) ?? seller.shop);
  return api(path, {
    method,
    headers: {'Content-Type': 'application/json', ...sellerAuthHeaders(shopId)},
    body: JSON.stringify(value),
  });
};
const query = (path, variables) => path + '?' + new URLSearchParams(variables);

function notify(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3800);
}

function isDarkMode() {
  return document.documentElement.dataset.theme === 'dark';
}

function toggleTheme() {
  const nextDark = !isDarkMode();
  document.documentElement.dataset.theme = nextDark ? 'dark' : 'light';
  try { localStorage.setItem('nearstock-theme', nextDark ? 'dark' : 'light'); } catch {}
  const btn = document.querySelector('#theme-toggle');
  if (btn) {
    btn.innerHTML = icon(nextDark ? 'Sun' : 'Moon');
    btn.setAttribute('aria-label', nextDark ? 'Switch to light mode' : 'Switch to dark mode');
    btn.title = nextDark ? 'Switch to light mode' : 'Switch to dark mode';
  }
  const tc = document.querySelector('meta[name="theme-color"]');
  if (tc) tc.setAttribute('content', nextDark ? '#06110e' : '#f4f2ec');
  activeMap?.setTheme?.(nextDark);
  ambient3D?.setTheme?.(nextDark);
  activePage3D?.setTheme?.(nextDark);
  areas3D?.setTheme?.(nextDark);
}

function selectOptions(choices, value) {
  const groups = new Map();
  for (const [key, name, area = ''] of choices) {
    const option = `<option value="${safe(key)}" ${String(value) === String(key) ? 'selected' : ''}>${safe(name)}</option>`;
    groups.set(area, (groups.get(area) ?? '') + option);
  }
  return [...groups].sort(([left], [right]) => left.localeCompare(right)).map(([area, options]) =>
    area ? `<optgroup label="${safe(area)}">${options}</optgroup>` : options).join('');
}

function selectField({id, label = '', choices, value, glyph = '', required = false, ariaLabel = ''}) {
  return `<div class="field">
    ${label ? `<label for="${id}">${label}</label>` : ''}
    <div class="input-wrap">${glyph ? icon(glyph) : ''}
      <select id="${id}" name="${id}" ${ariaLabel ? `aria-label="${safe(ariaLabel)}"` : ''} ${required ? 'required' : ''}>
        ${selectOptions(choices, value)}
      </select><span class="select-chevron">${icon('ChevronDown')}</span>
    </div>
  </div>`;
}

const locations = () => data.nodes.filter(node => node.selectable).map(node => [node.id, node.name, node.area]);

function bindFullscreen(shell, button, mapController) {
  if (!shell || !button) return;
  let expanded = false;
  function setExpanded(next) {
    expanded = next;
    shell.classList.toggle('is-fullscreen', expanded);
    document.body.classList.toggle('map-fullscreen-open', expanded);
    button.classList.toggle('active', expanded);
    button.setAttribute('aria-pressed', String(expanded));
    button.innerHTML = expanded ? `${icon('Minimize2')} Exit` : `${icon('Maximize2')} Full screen`;
    mapController?.setFullscreen?.(expanded);
  }
  const onKey = event => {
    if (event.key === 'Escape' && expanded && !dialog.open) setExpanded(false);
  };
  button.addEventListener('click', () => setExpanded(!expanded));
  window.addEventListener('keydown', onKey);
  cleanupFullscreen = () => {
    window.removeEventListener('keydown', onKey);
    if (expanded) setExpanded(false);
  };
}

function currentOriginFor(startId) {
  return buyer.customOrigin || locationNode(startId);
}

function bindInteractive3DCards(cards, opts = {}) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const {
    innerSelector = null,
    imgSelector = null,
    glareSelector = '.cat-glare',
    maxX = 6.5,
    maxY = 8.0,
    liftPx = 4,
    onEnter = null,
    onLeave = null,
  } = opts;

  cards.forEach(card => {
    const inner = (innerSelector ? card.querySelector(innerSelector) : null) || card;
    const img = imgSelector ? card.querySelector(imgSelector) : null;
    const glare = glareSelector ? card.querySelector(glareSelector) : null;

    const applyTilt = (clientX, clientY, isTouch = false) => {
      const r = card.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = Math.max(-1, Math.min(1, ((clientX - r.left) / r.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((clientY - r.top) / r.height) * 2 - 1));
      const rx = (-ny * maxX).toFixed(2);
      const ry = (nx * maxY).toFixed(2);
      const scale = isTouch ? 1.02 : 1.0;
      card.classList.add('is-tilting');
      inner.style.transform = `perspective(950px) translateY(${-liftPx}px) rotateX(${rx}deg) rotateY(${ry}deg) scale(${scale})`;
      if (img) {
        img.style.transform = `scale(1.07) translate3d(${(-nx * 6).toFixed(1)}px, ${(-ny * 4.5).toFixed(1)}px, 0)`;
      }
      if (glare) {
        glare.style.setProperty('--gx', `${((nx + 1) * 50).toFixed(1)}%`);
        glare.style.setProperty('--gy', `${((ny + 1) * 50).toFixed(1)}%`);
        glare.style.opacity = '1';
      }
    };

    const resetTilt = () => {
      delete card.dataset.touching;
      card.classList.remove('is-tilting');
      inner.style.transform = '';
      if (img) img.style.transform = '';
      if (glare) glare.style.opacity = '0';
    };

    // Desktop mouse
    card.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch') return;
      applyTilt(e.clientX, e.clientY, false);
    }, { passive: true });
    card.addEventListener('pointerenter', e => {
      if (e.pointerType === 'touch') return;
      onEnter?.(card);
    }, { passive: true });
    card.addEventListener('pointerleave', () => {
      resetTilt();
      onLeave?.(card);
    }, { passive: true });

    // Mobile touch press & slide (passive so vertical page scrolling is NEVER blocked!)
    card.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) return;
      card.dataset.touching = '1';
      onEnter?.(card);
      applyTilt(e.touches[0].clientX, e.touches[0].clientY, true);
    }, { passive: true });
    card.addEventListener('touchmove', e => {
      if (e.touches.length !== 1) return;
      applyTilt(e.touches[0].clientX, e.touches[0].clientY, true);
    }, { passive: true });
    card.addEventListener('touchend', () => {
      setTimeout(() => { resetTilt(); }, 180);
    }, { passive: true });
    card.addEventListener('touchcancel', () => {
      resetTilt();
      onLeave?.(card);
    }, { passive: true });
  });
}

function attachMobileScroll3D(root, selectors) {
  cleanupScroll3D?.();
  cleanupScroll3D = null;
  if (!root || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const isTouchViewport = window.matchMedia?.('(hover: none)').matches || window.innerWidth <= 860;
  if (!isTouchViewport) return;

  let rafPending = false;
  const update = () => {
    rafPending = false;
    if (!root.isConnected) return;
    const vh = window.innerHeight || 740;
    const centerY = vh * 0.48;
    const span = vh * 0.46;
    const cards = root.querySelectorAll(selectors);
    cards.forEach(card => {
      if (card.dataset.touching === '1') return;
      const inner = card.querySelector('.cat-card-inner, .area-card-inner, .store-dir-inner');
      if (!inner) return;
      const img = card.querySelector('.cat-media img');
      const glare = card.querySelector('.cat-glare');
      const r = card.getBoundingClientRect();
      if (r.bottom < -40 || r.top > vh + 40) {
        inner.style.transform = '';
        card.classList.remove('is-mobile-focus');
        if (img) img.style.transform = '';
        if (glare) glare.style.opacity = '0';
        return;
      }
      const midY = r.top + r.height * 0.5;
      const norm = Math.max(-1, Math.min(1, (midY - centerY) / span));
      const focus = Math.max(0, 1 - Math.abs(norm) * 1.15);
      const rx = (norm * 5.2).toFixed(2);
      const ry = (Math.sin(norm * 1.5) * 2.4).toFixed(2);
      const scale = (0.988 + focus * 0.028).toFixed(4);
      const lift = (-focus * 3.5).toFixed(1);
      inner.style.transform = `perspective(900px) translateY(${lift}px) rotateX(${rx}deg) rotateY(${ry}deg) scale(${scale})`;
      card.classList.toggle('is-mobile-focus', focus > 0.55);
      if (img) {
        img.style.transform = `scale(${(1.01 + focus * 0.055).toFixed(4)}) translate3d(0, ${(norm * -6).toFixed(1)}px, 0)`;
      }
      if (glare) {
        glare.style.setProperty('--gx', `${(50 + norm * 24).toFixed(1)}%`);
        glare.style.setProperty('--gy', `${(48 - norm * 28).toFixed(1)}%`);
        glare.style.opacity = (focus * 0.72).toFixed(2);
      }
    });
  };

  const schedule = () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(update);
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  schedule();
  cleanupScroll3D = () => {
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', schedule);
  };
}

/* ======================== HOME / LANDING VIEW ======================== */

function renderHome(version) {
  const areaCount = new Set(data.nodes.map(n => n.area).filter(Boolean)).size || 1;
  const shopCount = data.shops.length;
  const productCount = data.products.length;
  const countsByCategory = new Map();
  for (const item of data.products) {
    countsByCategory.set(item.category, (countsByCategory.get(item.category) || 0) + 1);
  }

  const renderCategoryCards = dept => {
    const list = dept === 'all' ? categoryShortcuts : categoryShortcuts.filter(c => c.dept === dept);
    return list.map(cat => {
      const count = countsByCategory.get(cat.category) || 0;
      return `
      <article class="category-card">
        <div class="cat-card-inner">
          <div class="cat-media" data-home-pick="${safe(cat.sample)}" role="button" tabindex="0" aria-label="Browse ${safe(cat.category)}">
            <img src="${safe(cat.image)}" alt="${safe(cat.category)} essentials" loading="lazy" decoding="async" width="640" height="360">
            <span class="cat-glare" aria-hidden="true"></span>
            <span class="cat-media-badge">${icon(cat.glyph)} ${count} products</span>
          </div>
          <div class="cat-body">
            <div class="cat-card-head" data-home-pick="${safe(cat.sample)}" role="button" tabindex="0">
              <div>
                <strong>${safe(cat.category)}</strong>
                <small>${count} products in catalog</small>
              </div>
              <span class="cat-arrow">${icon('ArrowRight')}</span>
            </div>
            <div class="cat-items">
              ${cat.items.map(item => `<button type="button" class="cat-item-pill" data-home-pick="${safe(item)}">${safe(item)}</button>`).join('')}
            </div>
          </div>
        </div>
      </article>`;
    }).join('');
  };

  app.innerHTML = `<div class="container landing">
    <section class="hero">
      <div class="hero-copy">
        <p class="eyebrow"><span class="eyebrow-dot"></span> Live in ${safe(data.neighborhood)} · ${areaCount} neighborhoods</p>
        <h1>
          <span class="line-mask"><span class="line-inner">Find it nearby.</span></span>
          <span class="line-mask"><span class="line-inner">Shop local.</span></span>
        </h1>
        <p class="hero-lead">Check live shelf stock at shops within 500 m of your area, compare prices instantly, and follow accurate street-by-street directions.</p>
        <div class="hero-role-bar">
          <a class="primary" href="#buyer">${icon('ShoppingBasket')} Continue as Buyer</a>
          <a class="secondary" href="#seller">${icon('Store')} Continue as Seller</a>
        </div>
        <form class="home-search" id="home-search">
          ${icon('Search')}
          <input id="home-query" type="search" maxlength="100" autocomplete="off"
            role="combobox" aria-autocomplete="list" aria-controls="home-suggestions" aria-expanded="false"
            placeholder="Search milk, soap, onions, AA batteries…" aria-label="Search for a product">
          <button type="submit" class="primary">Find nearby ${icon('ArrowRight')}</button>
          <div class="suggest" id="home-suggestions" role="listbox" aria-label="Matching products" hidden></div>
        </form>
        <div class="home-picks">
          <span>Popular</span>
          ${popular.slice(0, 5).map(([name, glyph]) =>
            `<button type="button" class="chip" data-home-pick="${safe(name)}">${icon(glyph)} ${safe(name)}</button>`).join('')}
        </div>
      </div>
      <div class="map-shell hero-map" id="hero-map-shell">
        <div id="hero-map" class="map-viewport" role="region" aria-label="Interactive Lahore map showing a live route to a local shop"></div>
        <span class="map-note">${icon('Map')} <span id="hero-map-note">${safe(locationNode(data.defaultNode)?.area || 'Neighborhood')} · Live Map</span></span>
        <button type="button" class="map-chip hero-expand-btn" id="hero-fullscreen" aria-pressed="false">${icon('Maximize2')} Full screen</button>
        <div id="map-shop" class="map-shop" hidden></div>
      </div>
    </section>

    <section class="metrics-strip" aria-label="Network coverage">
      <div class="metric-card">
        <div class="metric-value" data-count="${areaCount}" data-suffix="+">${areaCount}<span>+</span></div>
        <p class="metric-label">Lahore areas mapped on real roads</p>
      </div>
      <div class="metric-card">
        <div class="metric-value" data-count="${shopCount}">${shopCount}</div>
        <p class="metric-label">Registered neighborhood shops</p>
      </div>
      <div class="metric-card">
        <div class="metric-value" data-count="${productCount}" data-suffix="+">${productCount}<span>+</span></div>
        <p class="metric-label">Everyday products in live catalog</p>
      </div>
      <div class="metric-card">
        <div class="metric-value" data-count="500" data-prefix="&lt; " data-suffix=" m">&lt; 500<span> m</span></div>
        <p class="metric-label">Verified road reach in every area</p>
      </div>
    </section>

    <section class="reveal-section" aria-labelledby="cat-heading">
      <div class="section-head">
        <div>
          <h2 id="cat-heading">Shop by department</h2>
          <p>Explore all ${categoryShortcuts.length} everyday categories or tap any item to see live nearby stock.</p>
        </div>
        <a class="text-button" href="#buyer">Open live map ${icon('ArrowRight')}</a>
      </div>
      <div class="dept-tabs" role="tablist" aria-label="Product departments">
        ${homeDepartments.map(d => {
          const cnt = d.id === 'all' ? categoryShortcuts.length : categoryShortcuts.filter(c => c.dept === d.id).length;
          return `<button type="button" role="tab" class="dept-tab ${activeHomeDept === d.id ? 'active' : ''}"
            aria-selected="${activeHomeDept === d.id}" data-dept="${d.id}">
            ${safe(d.label)} <span class="dept-tab-count">${cnt}</span>
          </button>`;
        }).join('')}
      </div>
      <div class="categories-grid" id="home-categories-grid">
        ${renderCategoryCards(activeHomeDept)}
      </div>
    </section>

    <section class="reveal-section" aria-labelledby="role-heading">
      <div class="section-head">
        <div>
          <h2 id="role-heading">Built for buyers &amp; local shopkeepers</h2>
          <p>Switch seamlessly between discovering nearby stock and managing your store shelf.</p>
        </div>
      </div>
      <div class="roles-grid">
        <a class="role-card" href="#buyer">
          ${tile('ShoppingBasket')}
          <div>
            <h3>Buyer Map</h3>
            <p>Find nearby stock, compare prices, and get real driving directions that match Google Maps.</p>
            <div class="role-tags">
              <span>Live Road Routing</span><span>Smart Search</span><span>500 m Radius</span>
            </div>
          </div>
          <span class="role-arrow">${icon('ArrowUpRight')}</span>
        </a>
        <a class="role-card" href="#seller">
          ${tile('Store')}
          <div>
            <h3>Seller Hub</h3>
            <p>Update quantities in one tap, add new items to the catalog, and stay visible to local buyers.</p>
            <div class="role-tags">
              <span>Instant Stock Stepper</span><span>Price Control</span><span>Live Sync</span>
            </div>
          </div>
          <span class="role-arrow">${icon('ArrowUpRight')}</span>
        </a>
      </div>
    </section>

    <section class="reveal-section" aria-labelledby="steps-heading">
      <div class="section-head">
        <div>
          <h2 id="steps-heading">How NearStock works</h2>
          <p>Engineered with a C++ AVL Tree, Linked List registry, Trie search, Dijkstra road graph, Merge Sort ranking, and live Google Maps street routing.</p>
        </div>
      </div>
      <div class="radar-3d-showcase">
        <div class="radar-3d-copy">
          <span class="eyebrow"><span class="eyebrow-dot"></span> Live 3D Spatial Engine</span>
          <h3>Real-time 500 m hyperlocal routing</h3>
          <p>Move your cursor over the 3D radar to see how NearStock snaps GPS coordinates via our C++ AVL Tree and traces shortest paths to stocked neighborhood stores.</p>
          <div class="role-tags">
            <span>AVL Spatial Tree</span><span>Merge Sort Ranking</span><span>Dijkstra Graph</span>
          </div>
        </div>
        <div class="radar-3d-stage" id="home-radar-3d" aria-hidden="true"></div>
      </div>
      <div class="steps-grid">
        <article class="step-card">
          <span class="step-num">01 / SEARCH</span>
          <h3>Find any daily essential fast</h3>
          <p>Type any everyday product or common local keyword — our C++ Trie finds matching items instantly.</p>
        </article>
        <article class="step-card">
          <span class="step-num">02 / COMPARE</span>
          <h3>Check live stock within 500 m</h3>
          <p>See exact quantities, prices in PKR, and automatic fallback shops if the closest store is sold out.</p>
        </article>
        <article class="step-card">
          <span class="step-num">03 / NAVIGATE</span>
          <h3>Follow accurate street routes</h3>
          <p>Every route follows real Lahore roads from your exact pin and matches Google Maps driving distances.</p>
        </article>
      </div>
    </section>
  </div>`;

  // Subtle cycling search placeholder on landing
  const homeInput = document.querySelector('#home-query');
  const hints = [
    'Search milk, soap, onions, or bread…',
    'Search potatoes, tomatoes, rice, or cooking oil…',
    'Search AA batteries, LED bulb, or paracetamol…',
    'Search shampoo, toothpaste, or dishwashing liquid…',
  ];
  let hintIdx = 0;
  clearInterval(placeholderTimer);
  placeholderTimer = setInterval(() => {
    if (!homeInput?.isConnected) { clearInterval(placeholderTimer); return; }
    hintIdx = (hintIdx + 1) % hints.length;
    homeInput.placeholder = hints[hintIdx];
  }, 3600);

  const homeForm = document.querySelector('#home-search');
  const homeOptions = document.querySelector('#home-suggestions');
  let homeSuggestions = [], homeHighlighted = -1, homeSuggestRev = 0, homeTimer;

  const launchBuyerWith = (termOrProduct) => {
    if (termOrProduct && typeof termOrProduct === 'object') {
      buyer.product = termOrProduct;
      buyer.term = termOrProduct.name;
    } else {
      buyer.term = String(termOrProduct || '');
      buyer.product = null;
    }
    location.hash = '#buyer';
  };

  function hideHomeSuggestions() {
    homeOptions.hidden = true;
    homeInput.setAttribute('aria-expanded', 'false');
    homeInput.removeAttribute('aria-activedescendant');
    homeHighlighted = -1;
    ++homeSuggestRev;
    clearTimeout(homeTimer);
  }

  function showHomeSuggestions(items) {
    homeSuggestions = items;
    homeHighlighted = -1;
    homeInput.removeAttribute('aria-activedescendant');
    const typed = normalize(homeInput.value);
    homeOptions.innerHTML = items.map((item, index) => {
      const alias = typed && !normalize(item.name).includes(typed)
        ? (item.keywords || []).find(kw => kw === typed || kw.startsWith(typed) || kw.includes(typed)) || ''
        : '';
      const meta = alias ? `${safe(item.category)} · matches “${safe(alias)}”` : safe(item.category);
      return `<button type="button" role="option" aria-selected="false"
        id="home-suggestion-${index}" data-home-option="${index}" tabindex="-1"><span>${safe(item.name)}</span><small>${meta}</small></button>`;
    }).join('') || '<p>No matching products.</p>';
    homeOptions.hidden = false;
    homeInput.setAttribute('aria-expanded', 'true');
  }

  homeForm.addEventListener('focusout', event => {
    if (!event.currentTarget.contains(event.relatedTarget)) hideHomeSuggestions();
  });

  homeInput.addEventListener('input', () => {
    hideHomeSuggestions();
    const q = homeInput.value.trim();
    if (!q) return;
    const rev = homeSuggestRev;
    homeTimer = setTimeout(async () => {
      try {
        const items = await api(query('suggestions', {q}));
        if (version === navigation && rev === homeSuggestRev) showHomeSuggestions(items);
      } catch {}
    }, 90);
  });

  homeInput.addEventListener('keydown', event => {
    if (event.key === 'Escape') { hideHomeSuggestions(); return; }
    if (homeOptions.hidden || !homeSuggestions.length) return;
    if (event.key === 'Enter' && homeHighlighted >= 0) {
      event.preventDefault();
      launchBuyerWith(homeSuggestions[homeHighlighted]);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    homeHighlighted = (homeHighlighted < 0 ? (event.key === 'ArrowDown' ? 0 : homeSuggestions.length - 1) :
      (homeHighlighted + (event.key === 'ArrowDown' ? 1 : -1) + homeSuggestions.length) % homeSuggestions.length);
    homeOptions.querySelectorAll('button').forEach((btn, idx) => {
      btn.classList.toggle('active', idx === homeHighlighted);
      btn.setAttribute('aria-selected', String(idx === homeHighlighted));
    });
    homeInput.setAttribute('aria-activedescendant', 'home-suggestion-' + homeHighlighted);
  });

  homeOptions.addEventListener('pointerdown', event => event.preventDefault());
  homeOptions.addEventListener('click', event => {
    const btn = event.target.closest('[data-home-option]');
    if (btn) launchBuyerWith(homeSuggestions[Number(btn.dataset.homeOption)]);
  });

  homeForm.addEventListener('submit', async event => {
    event.preventDefault();
    const val = homeInput.value.trim();
    if (!val) { location.hash = '#buyer'; return; }
    const key = normalize(val);
    let resolved = data.products.find(item => normalize(item.name) === key)
      ?? data.products.find(item => Array.isArray(item.keywords) && item.keywords.includes(key));
    if (!resolved) {
      try {
        const matches = await api(query('suggestions', {q: val}));
        if (version !== navigation) return;
        resolved = matches.find(item => normalize(item.name) === key)
          ?? matches.find(item => Array.isArray(item.keywords) && item.keywords.includes(key))
          ?? matches[0]
          ?? null;
      } catch {}
    }
    hideHomeSuggestions();
    launchBuyerWith(resolved || val);
  });

  const bindHomePicks = scope => {
    scope.querySelectorAll('[data-home-pick]').forEach(el => {
      el.addEventListener('click', event => {
        event.stopPropagation();
        launchBuyerWith(el.dataset.homePick);
      });
      if (el.getAttribute('role') === 'button') {
        el.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            launchBuyerWith(el.dataset.homePick);
          }
        });
      }
    });

    // Unified Desktop Mouse + Mobile Touch 3D Magnetic Tilt, Photo Parallax & Glass Glare
    // Outer card stays an untransformed hit-box so edge hovering NEVER shivers; passive touch keeps scrolling smooth!
    bindInteractive3DCards(scope.querySelectorAll('.category-card'), {
      innerSelector: '.cat-card-inner',
      imgSelector: '.cat-media img',
      glareSelector: '.cat-glare',
      maxX: 6.5,
      maxY: 8.0,
    });
  };
  bindHomePicks(app);

  const catGrid = document.querySelector('#home-categories-grid');
  app.querySelectorAll('[data-dept]').forEach(tab => tab.addEventListener('click', () => {
    activeHomeDept = tab.dataset.dept;
    app.querySelectorAll('[data-dept]').forEach(t => {
      const on = t.dataset.dept === activeHomeDept;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
    if (catGrid) {
      catGrid.innerHTML = renderCategoryCards(activeHomeDept);
      bindHomePicks(catGrid);
      attachMobileScroll3D(app, '.category-card, .area-card');
      if (window.gsap && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        window.gsap.from(catGrid.querySelectorAll('.category-card'), {
          y: 14, opacity: 0, duration: 0.34, stagger: 0.04, ease: 'power2.out', clearProps: 'transform,opacity',
        });
      }
    }
  }));

  attachMobileScroll3D(app, '.category-card');

  const viewport = document.querySelector('#hero-map');
  activeMap = createMap(viewport, data, {
    start: buyer.start,
    customOrigin: buyer.customOrigin,
    hero: true,
    onStatusChange(status) {
      const note = document.querySelector('#hero-map-note');
      if (!note) return;
      const area = buyer.customOrigin
        ? `${buyer.customOrigin.area || 'Your location'} · Your location`
        : (locationNode(buyer.start)?.area || 'Neighborhood');
      note.textContent = status.provider === 'google'
        ? `${area} · Google Maps`
        : status.provider === 'tomtom'
          ? `${area} · Live HD Map`
          : area;
    },
  });
  bindFullscreen(document.querySelector('#hero-map-shell'), document.querySelector('#hero-fullscreen'), activeMap);
  activePage3D?.dispose?.();
  activePage3D = mountNetworkRadar3D(document.querySelector('#home-radar-3d'));
  areas3D?.dispose?.();
  areas3D = null;
  animateHomeScroll(app);
}

/* ======================== BUYER MAP-FIRST WORKSPACE ======================== */

function renderDirectionsPanel(match, startId) {
  const directions = document.querySelector('#directions');
  if (!directions) return;
  directions.hidden = !match;
  if (!match) { directions.innerHTML = ''; return; }
  const origin = currentOriginFor(startId);
  const gmapsUrl = googleMapsDirectionsUrl(origin, locationNode(match.shop.node), match.shop.name);
  const shownDistance = matchDistance(match);
  const routeSrc = match.roadRoute?.source || match.roadSource || '';
  const isLiveTraffic = routeSrc === 'google' || routeSrc === 'tomtom';
  const durationLabel = formatDuration(match.roadDuration ?? match.roadRoute?.duration, isLiveTraffic);
  const roadSteps = match.roadRoute?.steps;
  const routeSource = routeSrc === 'google'
    ? 'Google Maps live traffic'
    : routeSrc === 'tomtom'
      ? 'Live traffic route'
      : (roadSteps?.length ? 'Live road route' : 'Road estimate');

  const originPrefix = buyer.customOrigin
    ? `<p class="route-origin-note">From ${safe(buyer.customOrigin.label)}${buyer.customOrigin.area ? ` (near ${safe(buyer.customOrigin.area)})` : ''}</p>`
    : '';

  const stepsHtml = roadSteps?.length
    ? `<ol>${roadSteps.map(step => `<li>${safe(step.text)} · <strong>${meters(step.meters)}</strong></li>`).join('')}</ol>`
    : match.steps.length
      ? `<ol>${match.steps.map(step => {
          const destination = locationName(step.to);
          const direction = step.road === destination ? step.road : `${step.road} to ${destination}`;
          return `<li>Follow ${safe(direction)} · <strong>${meters(step.meters)}</strong></li>`;
        }).join('')}</ol>`
      : '<p>The shop is right at your selected starting point.</p>';

  directions.innerHTML = `<summary>Directions (${routeSource}) · ${meters(shownDistance)}${durationLabel ? ` · ${durationLabel}` : ''}</summary>
    ${originPrefix}
    ${stepsHtml}
    ${gmapsUrl ? `<p class="gmaps-route-link"><a class="text-button" href="${safe(gmapsUrl)}" target="_blank" rel="noopener noreferrer">${icon('ExternalLink')} Open turn-by-turn in Google Maps</a></p>` : ''}`;
}

function resultCard(match, label, chosen, startId, index, loadingRoad = false) {
  const {shop, listing} = match;
  const distance = matchDistance(match);
  const src = match.roadRoute?.source || match.roadSource || '';
  const isLiveTraffic = src === 'google' || src === 'tomtom';
  const eta = formatDuration(match.roadDuration ?? match.roadRoute?.duration, isLiveTraffic);
  const tel = shop.phone.replace(/[^\d+]/g, '');
  const hasPhone = /[1-9]/.test(tel);
  const gmapsUrl = googleMapsDirectionsUrl(currentOriginFor(startId), locationNode(shop.node), shop.name);
  const inStock = (listing.quantity || 0) > 0;
  const qty = Number(listing.quantity) || 0;
  const stockPct = !inStock ? 0 : Math.max(12, Math.min(100, Math.round((qty / 24) * 100)));
  const stockTone = !inStock ? 'out' : qty <= 4 ? 'low' : 'ok';
  const isTopRank = index === 0 || /closest|best|same spot/i.test(label);
  return `<article class="result-card ${chosen ? 'selected' : ''}" data-shop-card="${shop.id}" data-node="${shop.node}" style="--i:${index}">
    <p class="result-label"><span class="result-rank-pill ${isTopRank ? 'is-gold' : ''}">${label}</span><span class="result-price">${money(listing.price)}</span></p>
    <div class="result-main">
      ${tile('Store')}
      <div class="result-title">
        <h3>${safe(shop.name)}</h3>
        <p>${safe(locationLabel(shop.node))}</p>
      </div>
      <div class="result-metric">
        <span class="result-distance ${loadingRoad && match.roadDistance == null ? 'is-loading' : ''}">${meters(distance)}</span>
        ${eta ? `<span class="result-eta">${eta}</span>` : ''}
      </div>
    </div>
    <div class="result-stock-track" aria-hidden="true"><span class="result-stock-fill ${stockTone}" style="width:${stockPct}%"></span></div>
    <div class="result-actions">
      ${stockBadge(listing)}
      <div class="card-links">
        ${inStock ? `<button type="button" class="buy-pill-btn" data-buy-shop="${shop.id}">${icon('ShoppingBasket')} Buy / Reserve</button>` : ''}
        ${hasPhone ? `<a class="text-button" href="tel:${safe(tel)}">${icon('Phone')} Call</a>` : ''}
        ${gmapsUrl ? `<a class="text-button" href="${safe(gmapsUrl)}" target="_blank" rel="noopener noreferrer">${icon('ExternalLink')} Maps</a>` : ''}
        <button type="button" class="text-button" data-route="${shop.id}" aria-pressed="${chosen}">${icon('Route')} Route</button>
      </div>
    </div>
    <p class="result-detail">${icon('Clock3')} ${listing.updated ? 'Updated ' + safe(date(listing.updated)) : 'Unconfirmed stock'}</p>
  </article>`;
}

function compareMatches(left, right) {
  const leftIn = (left.listing.quantity || 0) > 0 ? 0 : 1;
  const rightIn = (right.listing.quantity || 0) > 0 ? 0 : 1;
  const leftDist = Math.round(matchDistance(left));
  const rightDist = Math.round(matchDistance(right));
  const leftQty = left.listing.quantity ?? -1;
  const rightQty = right.listing.quantity ?? -1;
  const leftAccept = Number(left.shop.acceptMinutes) || 10;
  const rightAccept = Number(right.shop.acceptMinutes) || 10;
  const leftUpdated = left.listing.updated || '';
  const rightUpdated = right.listing.updated || '';

  if (buyer.sortBy === 'price') {
    return leftIn - rightIn
      || left.listing.price - right.listing.price
      || leftDist - rightDist
      || rightQty - leftQty
      || leftAccept - rightAccept
      || (leftUpdated === rightUpdated ? 0 : (leftUpdated > rightUpdated ? -1 : 1))
      || left.shop.id - right.shop.id;
  }
  return leftDist - rightDist
    || leftIn - rightIn
    || left.listing.price - right.listing.price
    || rightQty - leftQty
    || leftAccept - rightAccept
    || (leftUpdated === rightUpdated ? 0 : (leftUpdated > rightUpdated ? -1 : 1))
    || left.shop.id - right.shop.id;
}

// Stable O(n log n) Merge Sort mirroring the C++ backend ranking engine
function mergeSortMatches(items, compare) {
  if (items.length <= 1) return items.slice();
  const mid = items.length >> 1;
  const left = mergeSortMatches(items.slice(0, mid), compare);
  const right = mergeSortMatches(items.slice(mid), compare);
  const merged = [];
  let i = 0, j = 0;
  while (i < left.length && j < right.length) {
    if (compare(left[i], right[j]) <= 0) merged.push(left[i++]);
    else merged.push(right[j++]);
  }
  while (i < left.length) merged.push(left[i++]);
  while (j < right.length) merged.push(right[j++]);
  return merged;
}

function renderHud(match, start) {
  const hud = document.querySelector('#map-hud');
  if (!hud) return;
  if (!match) { hud.hidden = true; return; }
  const startText = buyer.customOrigin ? buyer.customOrigin.label : locationName(start);
  const src = match.roadRoute?.source || match.roadSource || '';
  const isLiveTraffic = src === 'google' || src === 'tomtom';
  const eta = formatDuration(match.roadDuration ?? match.roadRoute?.duration, isLiveTraffic);
  hud.innerHTML = `<span class="hud-dot"></span>
    <span>${safe(startText)}</span><span class="hud-sep">→</span><strong>${safe(match.shop.name)}</strong>
    <span class="hud-sep">·</span><span class="hud-dist">${meters(matchDistance(match))}</span>
    ${eta ? `<span class="hud-sep">·</span><span>${eta}</span>` : ''}`;
  hud.hidden = false;
}

let lastBuyerResult = null;
let lastBuyerStart = 0;

function showResults(result, start, selected = null, fetchLiveRoute = true, userPicked = false) {
  lastBuyerResult = result;
  lastBuyerStart = start;

  const origin = currentOriginFor(start);
  const radiusLimit = Number(buyer.radius) || 2000;
  const uniqueAll = [];
  const seenIds = new Set();
  for (const item of [result.nearest, ...(result.available || [])]) {
    if (item && !seenIds.has(item.shop.id)) {
      seenIds.add(item.shop.id);
      const shopNode = locationNode(item.shop.node);
      if (origin && Number.isFinite(origin.lat) && shopNode && Number.isFinite(shopNode.lat)) {
        item.haversineDistance = Math.round(haversineMeters(origin.lat, origin.lng, shopNode.lat, shopNode.lng));
      }
      uniqueAll.push(item);
    }
  }

  // Strictly enforce selected radius on BOTH straight-line Haversine and exact road distance
  const inRadiusAll = [];
  let closestExcludedInStock = null;
  let closestExcludedAny = null;
  const recordExcluded = (item, dist) => {
    const shopNode = locationNode(item.shop.node);
    const inStock = (item.listing.quantity || 0) > 0;
    const rec = {
      distance: Math.round(dist),
      shopName: item.shop.name,
      area: shopNode?.area || shopNode?.name || '',
      inStock,
      byRoad: Number.isFinite(item.roadDistance),
    };
    if (inStock && (!closestExcludedInStock || rec.distance < closestExcludedInStock.distance)) {
      closestExcludedInStock = rec;
    }
    if (!closestExcludedAny || rec.distance < closestExcludedAny.distance) {
      closestExcludedAny = rec;
    }
  };

  for (const item of uniqueAll) {
    const dist = matchDistance(item);
    const hav = item.haversineDistance;
    const effective = Number.isFinite(hav) ? Math.max(dist, hav) : dist;
    if (effective <= radiusLimit) {
      inRadiusAll.push(item);
    } else {
      recordExcluded(item, effective);
    }
  }

  const rawFiltered = buyer.inStockOnly
    ? inRadiusAll.filter(item => (item.listing.quantity || 0) > 0)
    : inRadiusAll;
  const filtered = mergeSortMatches(rawFiltered, compareMatches);

  const defaultSelected = filtered.find(item => (item.listing.quantity || 0) > 0)?.shop.id ?? filtered[0]?.shop.id;
  const activeSelected = selected && filtered.some(item => item.shop.id === selected) ? selected : defaultSelected;
  const match = filtered.find(item => item.shop.id === activeSelected) || null;

  const results = document.querySelector('#results');
  const titleEl = document.querySelector('#results-item');
  if (titleEl) {
    titleEl.innerHTML = `${safe(result.product.name)} <span>(${filtered.length} ${filtered.length === 1 ? 'shop' : 'shops'} within ${meters(radiusLimit)})</span>`;
  }

  const renderEmptyState = () => {
    const outsideCoverage = Boolean(buyer.customOrigin?.outsideCoverage || result.outsideCoverage);
    const nearestOut = closestExcludedInStock || result.closestOutsideRoad || result.closestOutside || closestExcludedAny;
    if (outsideCoverage) {
      const awayText = nearestOut ? `${meters(nearestOut.distance)} away` : (buyer.customOrigin?.snapMeters ? `${meters(buyer.customOrigin.snapMeters)} away` : 'outside Lahore');
      return `<div class="empty-state">${tile('MapPin')}<h3>Location outside Lahore coverage</h3>
        <p>Your pinned location is <strong>${safe(awayText)}</strong> from the nearest Lahore shop. NearStock tracks live stock across 34 Lahore neighborhoods.</p>
        <button type="button" class="primary" data-reset-lahore style="margin-top:10px">Reset to Lahore</button></div>`;
    }
    if (buyer.inStockOnly && inRadiusAll.length > 0) {
      return `<div class="empty-state">${tile('MapPin')}<h3>No in-stock shops within ${meters(radiusLimit)}</h3>
        <p>${inRadiusAll.length} ${inRadiusAll.length === 1 ? 'shop lists' : 'shops list'} ${safe(result.product.name)} within ${meters(radiusLimit)}, but none currently report stock.</p>
        <button type="button" class="secondary" data-show-out style="margin-top:10px">Show out-of-stock shops</button></div>`;
    }
    if (nearestOut) {
      const radiusChoices = [300, 500, 1000, 2000, 5000, 10000];
      const nextRadius = radiusChoices.find(r => r > radiusLimit && r >= nearestOut.distance)
        || radiusChoices.find(r => r > radiusLimit);
      const viaRoad = nearestOut.byRoad ? ' by road' : '';
      return `<div class="empty-state">${tile('MapPin')}<h3>No shops within ${meters(radiusLimit)}</h3>
        <p>Closest shop with ${safe(result.product.name)} is <strong>${safe(nearestOut.shopName)}</strong> (${meters(nearestOut.distance)}${viaRoad}${nearestOut.area ? ` · ${safe(nearestOut.area)}` : ''}), which is outside your ${meters(radiusLimit)} radius.</p>
        ${nextRadius ? `<button type="button" class="primary" data-expand-radius="${nextRadius}" style="margin-top:10px">Expand radius to ${meters(nextRadius)}</button>` : ''}</div>`;
    }
    return `<div class="empty-state">${tile('MapPin')}<h3>No shops within ${meters(radiusLimit)}</h3>
      <p>No shop within ${meters(radiusLimit)} currently lists ${safe(result.product.name)}. Try widening the radius or choosing another area.</p></div>`;
  };

  results.innerHTML = filtered.length ? filtered.map((item, idx) => {
    let label = 'More shops with stock';
    const tiedWithNext = idx === 0 && filtered.length > 1
      && (item.shop.node === filtered[1].shop.node || Math.round(matchDistance(item)) === Math.round(matchDistance(filtered[1])));
    if (idx === 0) {
      if (buyer.sortBy === 'price') label = 'Best price nearby';
      else if (tiedWithNext && (item.listing.quantity || 0) > 0) {
        const rival = filtered[1];
        if (!((rival.listing.quantity || 0) > 0)) label = 'Same spot · In stock';
        else if (item.listing.price < rival.listing.price) label = 'Same spot · Best price';
        else if ((item.listing.quantity || 0) > (rival.listing.quantity || 0)) label = 'Same spot · More stock';
        else if ((item.shop.acceptMinutes || 10) < (rival.shop.acceptMinutes || 10)) label = `Same spot · Faster accept (${item.shop.acceptMinutes}m)`;
        else label = 'Closest shop · Freshest stock';
      } else {
        label = 'Closest shop';
      }
    } else if (idx === 1 && !(filtered[0].listing.quantity > 0)) label = 'Closest alternative with stock';
    else if (!(item.listing.quantity > 0)) label = 'Out of stock';
    return resultCard(item, label, item.shop.id === activeSelected, start, idx, fetchLiveRoute);
  }).join('') : renderEmptyState();

  results.querySelector('[data-reset-lahore]')?.addEventListener('click', () => {
    buyer.customOrigin = null;
    buyer.start = data.defaultNode;
    const startSel = document.querySelector('#start');
    if (startSel) startSel.value = String(buyer.start);
    notify('Location reset to Lahore.');
    document.querySelector('#buyer-search')?.requestSubmit?.();
  });
  results.querySelector('[data-expand-radius]')?.addEventListener('click', event => {
    const nextR = Number(event.currentTarget.dataset.expandRadius);
    if (Number.isFinite(nextR)) {
      buyer.radius = nextR;
      const radSel = document.querySelector('#radius');
      if (radSel) radSel.value = String(nextR);
      document.querySelector('#buyer-search')?.requestSubmit?.();
    }
  });
  results.querySelector('[data-show-out]')?.addEventListener('click', () => {
    buyer.inStockOnly = false;
    const btn = document.querySelector('#toggle-instock');
    if (btn) {
      btn.classList.remove('active');
      btn.setAttribute('aria-pressed', 'false');
    }
    showResults(result, start, null, false, false);
  });

  // Never show an out-of-radius shop pin or route on the map
  activeMap.update({
    start,
    nearest: filtered[0] || null,
    match,
    roadRoute: match?.roadRoute || null,
    customOrigin: buyer.customOrigin,
    radius: radiusLimit,
  });
  renderDirectionsPanel(match, start);
  renderHud(match, start);

  // Bind card selection + Card <-> Map Pin hover spotlight
  results.querySelectorAll('[data-shop-card]').forEach(card => {
    const shopId = Number(card.dataset.shopCard);
    const nodeId = Number(card.dataset.node);
    card.addEventListener('pointerenter', () => activeMap?.highlightShop?.(nodeId));
    card.addEventListener('pointerleave', () => activeMap?.highlightShop?.(null));
    card.addEventListener('click', event => {
      if (event.target.closest('a')) return;
      const buyBtn = event.target.closest('[data-buy-shop]');
      if (buyBtn) {
        event.stopPropagation();
        const picked = filtered.find(item => item.shop.id === shopId);
        if (picked) openPurchaseModal(picked, result.product, start);
        return;
      }
      showResults(result, start, shopId, true, true);
      if (event.target.closest('[data-route]')) {
        document.querySelector('#directions').open = true;
      }
    });
  });

  if (fetchLiveRoute && inRadiusAll.length) {
    const version = navigation;
    const rev = ++routeRenderRevision;
    const destNodes = inRadiusAll.map(item => locationNode(item.shop.node)).filter(Boolean);
    const selectedDest = match ? locationNode(match.shop.node) : null;

    Promise.all([
      fetchRoadDistances(origin, destNodes),
      selectedDest ? fetchRoadRoute(origin, selectedDest) : Promise.resolve(null),
    ]).then(([distMap, selectedRoute]) => {
      if (version !== navigation || rev !== routeRenderRevision) return;
      let updated = false;
      for (const item of inRadiusAll) {
        const entry = distMap.get(item.shop.node);
        if (entry && Number.isFinite(entry.distance)) {
          if (item.roadDistance !== entry.distance || item.roadDuration !== entry.duration) updated = true;
          item.roadDistance = entry.distance;
          item.roadDuration = entry.duration;
          if (entry.source) item.roadSource = entry.source;
        }
      }
      if (match && selectedRoute) {
        match.roadDistance = selectedRoute.distance;
        match.roadDuration = selectedRoute.duration;
        match.roadRoute = selectedRoute;
        if (selectedRoute.source) match.roadSource = selectedRoute.source;
        updated = true;
      }
      if (!updated) {
        // Clear shimmer class even if distances matched cached values
        results.querySelectorAll('.result-distance.is-loading').forEach(el => el.classList.remove('is-loading'));
        return;
      }

      // Re-filter strictly on updated real road distances so nothing > radiusLimit survives
      const validAfterRoad = inRadiusAll.filter(item => matchDistance(item) <= radiusLimit);
      const nextList = mergeSortMatches(
        buyer.inStockOnly ? validAfterRoad.filter(i => (i.listing.quantity || 0) > 0) : validAfterRoad,
        compareMatches,
      );
      const nextSelected = userPicked && nextList.some(i => i.shop.id === activeSelected)
        ? activeSelected
        : (nextList.find(i => (i.listing.quantity || 0) > 0)?.shop.id ?? nextList[0]?.shop.id ?? null);
      const nextMatch = nextList.find(i => i.shop.id === nextSelected);
      if (nextMatch && !nextMatch.roadRoute) {
        fetchRoadRoute(origin, locationNode(nextMatch.shop.node)).then(route => {
          if (version !== navigation || rev !== routeRenderRevision) return;
          if (route) {
            nextMatch.roadDistance = route.distance;
            nextMatch.roadDuration = route.duration;
            nextMatch.roadRoute = route;
            if (route.source) nextMatch.roadSource = route.source;
          }
          showResults(result, start, nextSelected, false, userPicked);
        });
      } else {
        showResults(result, start, nextSelected, false, userPicked);
      }
    });
  }
}

function renderBuyer(version) {
  app.innerHTML = `<div class="buyer-workspace" id="buyer-workspace">
    <div class="buyer-map-canvas">
      <div id="buyer-map" class="map-viewport" role="region" aria-label="Interactive Lahore road map"></div>
      <div class="map-toolbar">
        <button type="button" class="map-chip" id="map-my-location" title="Pin my current GPS location">${icon('LocateFixed')} <span>My location</span></button>
        <button type="button" class="map-chip" id="toggle-traffic" aria-pressed="false" hidden>${icon('Route')} <span>Traffic</span></button>
        <button type="button" class="map-chip" id="toggle-satellite" aria-pressed="false">${icon('Map')} <span>Satellite</span></button>
        <button type="button" class="map-chip" id="map-all-lahore" title="View all 34 Lahore areas">${icon('Globe')} <span>Full Lahore</span></button>
        <button type="button" class="map-chip" id="buyer-fullscreen" aria-pressed="false">${icon('Maximize2')} <span>Full screen</span></button>
      </div>
      <div class="map-controls">
        <button type="button" class="icon-button" aria-label="Zoom in" data-zoom="0.25">${icon('Plus')}</button>
        <button type="button" class="icon-button" aria-label="Zoom out" data-zoom="-0.25">${icon('Minus')}</button>
      </div>
    </div>

    <button type="button" class="dock-reopen" id="dock-reopen" ${buyer.dockOpen ? 'hidden' : ''}>
      ${icon('PanelLeftOpen')} Search &amp; shops
    </button>

    <aside class="buyer-dock ${buyer.dockOpen ? '' : 'collapsed'}" id="buyer-dock" aria-label="Product search and nearby shops">
      <div class="dock-head">
        <div class="dock-title-row">
          <div>
            <h1>Find nearby stock</h1>
            <p class="dock-sub">Live road distances · Click anywhere on map to pin</p>
          </div>
          <button type="button" class="icon-button dock-collapse-btn" id="dock-collapse" title="Collapse panel" aria-label="Collapse search panel">
            ${icon('PanelLeftClose')}
          </button>
        </div>

        <form class="dock-form" id="buyer-search">
          <div class="dock-search-row">
            <div class="field" id="product-field">
              <div class="input-wrap">${icon('Search')}
                <input id="product" placeholder="Search milk, soap, onions, batteries…" value="${safe(buyer.term)}" maxlength="100"
                  autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="suggestions" aria-expanded="false" aria-label="Product" required>
              </div>
              <div class="suggest" id="suggestions" role="listbox" aria-label="Matching products" hidden></div>
            </div>
            <button class="primary" type="submit">Search</button>
          </div>

          <div class="dock-controls-row">
            ${selectField({id: 'start', value: buyer.start, choices: locations(), glyph: 'MapPin', ariaLabel: 'Starting point'})}
            ${selectField({id: 'radius', value: buyer.radius, ariaLabel: 'Search radius',
              choices: [[300, '300 m'], [500, '500 m'], [1000, '1 km'], [2000, '2 km'], [5000, '5 km'], [10000, '10 km']]})}
            <button type="button" class="dock-locate-btn" id="use-my-location" title="Use my live GPS location" aria-label="Use my current location">
              ${icon('LocateFixed')}
            </button>
          </div>

          <div class="dock-picks">
            ${popular.map(([name, glyph]) =>
              `<button type="button" class="chip" data-pick="${safe(name)}">${icon(glyph)} ${safe(name)}</button>`).join('')}
          </div>
          <p id="search-message" class="inline-message" role="status" hidden></p>
        </form>
      </div>

      <div class="results-bar">
        <div class="results-bar-title" id="results-item">Nearby shops</div>
        <div class="filter-pills">
          <button type="button" class="mini-pill ${buyer.sortBy === 'price' ? 'active' : ''}" id="toggle-sort" title="Toggle sort by closest or lowest price">
            ${icon('ArrowUpDown')} <span id="sort-label">${buyer.sortBy === 'price' ? 'Price' : 'Closest'}</span>
          </button>
          <button type="button" class="mini-pill ${buyer.inStockOnly ? 'active' : ''}" id="toggle-instock" aria-pressed="${buyer.inStockOnly}">
            ${icon('Check')} In stock
          </button>
        </div>
      </div>

      <div id="results" class="results-scroll" aria-live="polite">
        <div class="empty-state">${tile('Search')}<h3>Search for any item</h3><p>Enter a product name to see live stock at nearby shops.</p></div>
      </div>

      <details class="route-steps" id="directions" hidden></details>
    </aside>

    <div class="map-hud" id="map-hud" hidden></div>
  </div>`;

  const text = document.querySelector('#product');
  const form = document.querySelector('#buyer-search');
  const resultDiv = document.querySelector('#results');
  const options = document.querySelector('#suggestions');
  const problem = document.querySelector('#search-message');
  const start = document.querySelector('#start');
  const radius = document.querySelector('#radius');
  const satBtn = document.querySelector('#toggle-satellite');
  const trafficBtn = document.querySelector('#toggle-traffic');
  const allLahoreBtn = document.querySelector('#map-all-lahore');
  const gmapsBtn = document.querySelector('#gmaps-config');
  const gmapsLabel = document.querySelector('#gmaps-btn-label');
  const dock = document.querySelector('#buyer-dock');
  const reopenBtn = document.querySelector('#dock-reopen');
  const locateBtns = [document.querySelector('#use-my-location'), document.querySelector('#map-my-location')].filter(Boolean);

  function setDockOpen(open) {
    buyer.dockOpen = open;
    dock.classList.toggle('collapsed', !open);
    reopenBtn.hidden = open;
    activeMap?.setDockOpen?.(open);
  }
  document.querySelector('#dock-collapse').addEventListener('click', () => setDockOpen(false));
  reopenBtn.addEventListener('click', () => setDockOpen(true));

  document.querySelector('#toggle-sort').addEventListener('click', event => {
    buyer.sortBy = buyer.sortBy === 'distance' ? 'price' : 'distance';
    event.currentTarget.classList.toggle('active', buyer.sortBy === 'price');
    document.querySelector('#sort-label').textContent = buyer.sortBy === 'price' ? 'Price' : 'Closest';
    if (lastBuyerResult) showResults(lastBuyerResult, lastBuyerStart, null, false, false);
  });
  document.querySelector('#toggle-instock').addEventListener('click', event => {
    buyer.inStockOnly = !buyer.inStockOnly;
    event.currentTarget.classList.toggle('active', buyer.inStockOnly);
    event.currentTarget.setAttribute('aria-pressed', String(buyer.inStockOnly));
    if (lastBuyerResult) showResults(lastBuyerResult, lastBuyerStart, null, false, false);
  });

  async function setCustomStart(lat, lng, label) {
    try {
      const nearest = await api(query('nearest-node', {lat: lat.toFixed(6), lng: lng.toFixed(6)}));
      if (version !== navigation) return;
      const outsideCoverage = nearest.meters > 25000;
      buyer.start = nearest.node.id;
      start.value = String(nearest.node.id);
      buyer.customOrigin = {
        lat,
        lng,
        label,
        area: outsideCoverage ? '' : nearest.node.area,
        snapMeters: nearest.meters,
        outsideCoverage,
      };
      const away = outsideCoverage
        ? `is ${meters(nearest.meters)} outside Lahore — NearStock covers 34 Lahore areas`
        : `set near ${nearest.node.name}, ${nearest.node.area}`;
      notify(`${label} ${away}.`);
      if (text.value.trim()) search();
      else activeMap.update({start: buyer.start, customOrigin: buyer.customOrigin, match: null, nearest: null, roadRoute: null, radius: buyer.radius});
    } catch (error) {
      if (version === navigation) notify(error.message);
    }
  }

  function detectMyLocation() {
    if (!navigator.geolocation) {
      notify('Geolocation is not supported in this browser. Click anywhere on the map instead.');
      return;
    }
    locateBtns.forEach(btn => { btn.disabled = true; });
    notify('Locating you…');
    navigator.geolocation.getCurrentPosition(
      position => {
        locateBtns.forEach(btn => { btn.disabled = false; });
        if (version !== navigation) return;
        setCustomStart(position.coords.latitude, position.coords.longitude, 'Your location');
      },
      error => {
        locateBtns.forEach(btn => { btn.disabled = false; });
        if (version !== navigation) return;
        const msg = error.code === 1
          ? 'Location permission blocked. Allow GPS or click anywhere on the map.'
          : 'Could not get GPS fix. Click anywhere on the map to pin your spot.';
        notify(msg);
      },
      {enableHighAccuracy: true, timeout: 10000, maximumAge: 60000}
    );
  }

  activeMap = createMap(document.querySelector('#buyer-map'), data, {
    start: buyer.start,
    customOrigin: buyer.customOrigin,
    radius: buyer.radius,
    dockOpen: buyer.dockOpen,
    onMapPick({lat, lng}) {
      if (version !== navigation) return;
      setCustomStart(lat, lng, 'Pinned location');
    },
    onStatusChange(status) {
      const isReal = status.provider === 'osm' || status.provider === 'google' || status.provider === 'tomtom';
      if (satBtn) {
        satBtn.hidden = !isReal;
        satBtn.classList.toggle('active', Boolean(status.satellite));
        satBtn.setAttribute('aria-pressed', String(Boolean(status.satellite)));
      }
      if (trafficBtn) {
        trafficBtn.hidden = !status.hasTraffic;
        trafficBtn.classList.toggle('active', Boolean(status.traffic));
        trafficBtn.setAttribute('aria-pressed', String(Boolean(status.traffic)));
      }
      if (allLahoreBtn) allLahoreBtn.hidden = !isReal;
      if (gmapsBtn) {
        gmapsBtn.classList.toggle('active', status.provider === 'google');
      }
      if (gmapsLabel) {
        gmapsLabel.textContent = status.provider === 'google' ? 'Google Maps' : 'Use Google Maps';
      }
    },
  });
  bindFullscreen(document.querySelector('#buyer-workspace'), document.querySelector('#buyer-fullscreen'), activeMap);
  app.querySelectorAll('[data-zoom]').forEach(button =>
    button.addEventListener('click', () => activeMap.zoom(Number(button.dataset.zoom))));
  satBtn?.addEventListener('click', () => activeMap.toggleSatellite());
  trafficBtn?.addEventListener('click', () => activeMap.toggleTraffic());
  allLahoreBtn?.addEventListener('click', () => activeMap.fitAllLahore());
  locateBtns.forEach(btn => btn.addEventListener('click', detectMyLocation));
  gmapsBtn?.addEventListener('click', () => openGoogleMapsModal(() => {
    activeMap?.reloadProvider?.();
    if (lastBuyerResult) showResults(lastBuyerResult, lastBuyerStart, null, true, false);
  }));

  let suggestions = [], highlighted = -1, suggestRevision = 0, searchRevision = 0, timer;
  const current = () => version === navigation;

  function hideSuggestions() {
    options.hidden = true;
    text.setAttribute('aria-expanded', 'false');
    text.removeAttribute('aria-activedescendant');
    highlighted = -1;
    ++suggestRevision;
    clearTimeout(timer);
  }

  function matchedKeywordFor(item, queryText) {
    const q = normalize(queryText);
    if (!q || normalize(item.name).includes(q)) return '';
    return (item.keywords || []).find(kw => kw === q || kw.startsWith(q) || kw.includes(q)) || '';
  }

  function showSuggestions(items) {
    suggestions = items;
    highlighted = -1;
    text.removeAttribute('aria-activedescendant');
    const typed = text.value.trim();
    options.innerHTML = items.map((item, index) => {
      const alias = matchedKeywordFor(item, typed);
      const meta = alias ? `${safe(item.category)} · matches “${safe(alias)}”` : safe(item.category);
      return `<button type="button" role="option" aria-selected="false"
        id="suggestion-${index}" data-option="${index}" tabindex="-1"><span>${safe(item.name)}</span><small>${meta}</small></button>`;
    }).join('') || '<p>No matching products.</p>';
    options.hidden = false;
    text.setAttribute('aria-expanded', 'true');
  }

  async function search(product) {
    buyer.start = Number(start.value);
    buyer.radius = Number(radius.value);
    buyer.term = product?.name ?? text.value;
    const request = ++searchRevision;
    problem.hidden = true;
    if (!buyer.term.trim()) return;
    try {
      const key = normalize(buyer.term);
      product ??= [buyer.product, ...data.products].find(item => item && normalize(item.name) === key);
      product ??= data.products.find(item => Array.isArray(item.keywords) && item.keywords.includes(key));
      if (!product) {
        const matches = await api(query('suggestions', {q: buyer.term.trim()}));
        if (!current() || request !== searchRevision) return;
        product = matches.find(item => normalize(item.name) === key)
          ?? matches.find(item => Array.isArray(item.keywords) && item.keywords.includes(key))
          ?? (matches.length === 1 ? matches[0] : null);
        if (!product) {
          showSuggestions(matches);
          problem.textContent = matches.length ? 'Select the product you want from the matching list.' :
            'That product is not in the catalog. Try another name.';
          problem.hidden = false;
          text.focus();
          return;
        }
      }
      buyer.product = product;
      buyer.term = product.name;
      text.value = product.name;
      hideSuggestions();
      resultDiv.setAttribute('aria-busy', 'true');
      const origin = buyer.start;
      const params = {product: product.id, node: origin, radius: buyer.radius, limit: 20};
      if (buyer.customOrigin && Number.isFinite(buyer.customOrigin.lat) && Number.isFinite(buyer.customOrigin.lng)) {
        params.lat = buyer.customOrigin.lat.toFixed(6);
        params.lng = buyer.customOrigin.lng.toFixed(6);
      }
      const result = await api(query('search', params));
      if (!current() || request !== searchRevision) return;

      // Pre-resolve exact road distances BEFORE rendering so out-of-radius shops never flash on screen
      const originPoint = currentOriginFor(origin);
      const candidates = [];
      const seen = new Set();
      for (const item of [result.nearest, ...(result.available || [])]) {
        if (item && !seen.has(item.shop.id)) {
          seen.add(item.shop.id);
          candidates.push(item);
        }
      }
      if (candidates.length && originPoint && Number.isFinite(originPoint.lat)) {
        const destNodes = candidates.map(item => locationNode(item.shop.node)).filter(Boolean);
        const distMap = await fetchRoadDistances(originPoint, destNodes);
        if (!current() || request !== searchRevision) return;
        for (const item of candidates) {
          const entry = distMap.get(item.shop.node);
          if (entry && Number.isFinite(entry.distance)) {
            item.roadDistance = entry.distance;
            item.roadDuration = entry.duration;
            if (entry.source) item.roadSource = entry.source;
          }
        }
      }
      if (current() && request === searchRevision) showResults(result, origin);
    } catch (error) {
      if (current() && request === searchRevision) {
        problem.textContent = error.message;
        problem.hidden = false;
      }
    } finally {
      if (current() && request === searchRevision) resultDiv.removeAttribute('aria-busy');
    }
  }

  form.addEventListener('submit', event => { event.preventDefault(); hideSuggestions(); search(); });
  document.querySelector('#product-field').addEventListener('focusout', event => {
    if (!event.currentTarget.contains(event.relatedTarget)) hideSuggestions();
  });
  text.addEventListener('input', () => {
    ++searchRevision;
    resultDiv.removeAttribute('aria-busy');
    buyer.term = text.value;
    buyer.product = null;
    problem.hidden = true;
    hideSuggestions();
    const request = suggestRevision;
    if (!text.value.trim()) return;
    timer = setTimeout(async () => {
      try {
        const items = await api(query('suggestions', {q: text.value.trim()}));
        if (current() && request === suggestRevision) showSuggestions(items);
      } catch (error) {
        if (current() && request === suggestRevision) notify(error.message);
      }
    }, 100);
  });
  text.addEventListener('keydown', event => {
    if (event.key === 'Escape') { hideSuggestions(); return; }
    if (options.hidden || !suggestions.length) return;
    if (event.key === 'Enter' && highlighted >= 0) {
      event.preventDefault();
      search(suggestions[highlighted]);
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    highlighted = (highlighted < 0 ? (event.key === 'ArrowDown' ? 0 : suggestions.length - 1) :
      (highlighted + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length);
    options.querySelectorAll('button').forEach((button, index) => {
      button.classList.toggle('active', index === highlighted);
      button.setAttribute('aria-selected', String(index === highlighted));
    });
    text.setAttribute('aria-activedescendant', 'suggestion-' + highlighted);
  });
  options.addEventListener('pointerdown', event => event.preventDefault());
  options.addEventListener('click', event => {
    const button = event.target.closest('[data-option]');
    if (button) search(suggestions[Number(button.dataset.option)]);
  });
  app.querySelectorAll('[data-pick]').forEach(button => button.addEventListener('click', () => {
    const item = data.products.find(product => product.name === button.dataset.pick);
    if (item) search(item);
  }));
  start.addEventListener('change', () => {
    buyer.start = Number(start.value);
    buyer.customOrigin = null;
    if (text.value.trim()) search();
    else activeMap.update({start: buyer.start, customOrigin: null, match: null, nearest: null, roadRoute: null, radius: buyer.radius});
  });
  radius.addEventListener('change', () => {
    buyer.radius = Number(radius.value);
    if (text.value.trim()) search();
    else activeMap.update({start: buyer.start, customOrigin: buyer.customOrigin, match: null, nearest: null, roadRoute: null, radius: buyer.radius});
  });
  if (buyer.term) search(buyer.product);
  animateBuyerEnter(app);
}

/* ======================== SELLER COMMAND STUDIO ======================== */

function renderInventory() {
  const container = document.querySelector('#inventory-data');
  const inventory = seller.data;
  if (!inventory || !container) return;
  const search = normalize(seller.query);
  const rows = inventory.rows.filter(({product, listing}) => {
    const matchesQuery = !search || normalize(product.name + ' ' + product.category + ' ' + (product.keywords || []).join(' ')).includes(search);
    const st = statusOf(listing.quantity);
    const matchesStatus = !seller.status
      || (seller.status === 'alert' ? (st === 'out' || st === 'low') : st === seller.status);
    const matchesCategory = !seller.category || product.category === seller.category;
    return matchesQuery && matchesStatus && matchesCategory;
  });

  if (seller.sortBy === 'low-stock') {
    rows.sort((a, b) => (a.listing.quantity ?? -1) - (b.listing.quantity ?? -1) || a.product.name.localeCompare(b.product.name));
  } else if (seller.sortBy === 'price-desc') {
    rows.sort((a, b) => b.listing.price - a.listing.price || a.product.name.localeCompare(b.product.name));
  } else {
    rows.sort((a, b) => a.product.name.localeCompare(b.product.name));
  }

  const countLabel = document.querySelector('#inv-showing-count');
  if (countLabel) {
    countLabel.textContent = `Showing ${rows.length} of ${inventory.rows.length} items${seller.category ? ` in ${seller.category}` : ''}`;
  }

  if (!rows.length) {
    container.innerHTML = `<div class="empty-state">${tile('Package')}<h3>${inventory.rows.length ? 'No matching products' : 'No products listed yet'}</h3>
      <p>${inventory.rows.length ? 'Try clearing a filter or searching another product name.' : 'Add your first product to make it visible to nearby buyers.'}</p></div>`;
    return;
  }

  if (seller.view === 'grid') {
    container.innerHTML = `<div class="inv-grid">${rows.map(({product, listing}) => {
      const kind = statusOf(listing.quantity);
      const qty = listing.quantity;
      const pct = qty === null ? 0 : Math.min(100, Math.round((qty / 25) * 100));
      const needsRestock = kind === 'out' || kind === 'low';
      return `<article class="inv-card ${kind === 'out' ? 'is-out' : ''}">
        <div class="inv-card-top">
          <div class="inv-card-title">
            <strong>${safe(product.name)}</strong>
            <small>${safe(product.category)}</small>
          </div>
          <span class="inv-card-price">${money(listing.price)}</span>
        </div>
        <div class="inv-stock-bar"><div class="inv-stock-fill ${kind}" style="width:${pct}%"></div></div>
        <div class="inv-card-mid">
          ${stockBadge(listing, false)}
          <span class="qty-stepper">
            <button type="button" class="qty-btn" data-step="-1" data-pid="${product.id}" aria-label="Decrease ${safe(product.name)}">−</button>
            <span class="qty-val">${qty ?? '—'}</span>
            <button type="button" class="qty-btn" data-step="1" data-pid="${product.id}" aria-label="Increase ${safe(product.name)}">+</button>
          </span>
        </div>
        <div class="inv-card-foot">
          <span class="inv-card-time">${icon('Clock3')} ${listing.updated ? safe(date(listing.updated)) : 'Unconfirmed'}</span>
          <div class="inv-card-actions">
            ${needsRestock ? `<button type="button" class="restock-btn" data-edit="${product.id}">Restock</button>` : ''}
            <button type="button" class="secondary" style="min-height:30px;padding:4px 10px;font-size:11.5px" data-edit="${product.id}">${icon('Pencil')} Edit</button>
          </div>
        </div>
      </article>`;
    }).join('')}</div>`;
  } else {
    container.innerHTML = `<div class="table-wrap"><table class="seller-table" aria-label="Shop inventory" role="table">
      <thead role="rowgroup"><tr role="row"><th scope="col">Product</th><th scope="col">Quantity</th><th scope="col">Price</th>
        <th scope="col">Status</th><th scope="col">Last updated</th><th scope="col">Actions</th></tr></thead>
      <tbody role="rowgroup">${rows.map(({product, listing}) => {
        const kind = statusOf(listing.quantity);
        const needsRestock = kind === 'out' || kind === 'low';
        return `<tr role="row">
          <td role="cell"><strong>${safe(product.name)}</strong><small>${safe(product.category)}</small></td>
          <td role="cell" data-mobile-label="Qty">
            <span class="qty-stepper">
              <button type="button" class="qty-btn" data-step="-1" data-pid="${product.id}" aria-label="Decrease ${safe(product.name)}">−</button>
              <span class="qty-val">${listing.quantity ?? '—'}</span>
              <button type="button" class="qty-btn" data-step="1" data-pid="${product.id}" aria-label="Increase ${safe(product.name)}">+</button>
            </span>
          </td>
          <td role="cell" class="tabular">${money(listing.price)}</td>
          <td role="cell">${stockBadge(listing, true)}</td>
          <td role="cell" data-mobile-label="${listing.updated ? 'Updated' : ''}">${safe(date(listing.updated))}</td>
          <td role="cell">
            <div class="inv-card-actions" style="justify-content:flex-end">
              ${needsRestock ? `<button type="button" class="restock-btn" data-edit="${product.id}">Restock</button>` : ''}
              <button type="button" class="secondary" style="min-height:32px;padding:5px 10px;font-size:12px" data-edit="${product.id}">${icon('Pencil')} Edit</button>
            </div>
          </td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  }

  container.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => {
    const row = inventory.rows.find(item => item.product.id === Number(button.dataset.edit));
    if (row) openListing(row);
  }));

  container.querySelectorAll('[data-step]').forEach(button => button.addEventListener('click', async () => {
    const pid = Number(button.dataset.pid);
    const delta = Number(button.dataset.step);
    const row = inventory.rows.find(item => item.product.id === pid);
    if (!row) return;
    const nextQty = Math.max(0, (row.listing.quantity ?? 0) + delta);
    button.disabled = true;
    try {
      await write('inventory', {
        shop: seller.shop,
        product: pid,
        name: row.product.name,
        category: row.product.category,
        quantity: nextQty,
        price: row.listing.price,
      });
      await loadSeller(seller.shop, navigation, true);
      notify(`${row.product.name} stock updated to ${nextQty}.`);
    } catch (error) {
      notify(error.message);
      button.disabled = false;
    }
  }));

  animateSellerItems(container);
}

function renderSellerLobby() {
  const myIds = new Set(getMyShopIds());
  const allAreas = [...new Set(data.nodes.map(n => n.area).filter(Boolean))].sort();
  const q = normalize(seller.lobbyQuery);
  const filteredShops = data.shops.filter(shop => {
    const node = locationNode(shop.node);
    const matchesArea = !seller.lobbyArea || node?.area === seller.lobbyArea;
    const matchesQ = !q || normalize(`${shop.name} ${shop.category} ${node?.name || ''} ${node?.area || ''}`).includes(q);
    return matchesArea && matchesQ;
  });

  const myShops = data.shops.filter(s => myIds.has(s.id));
  const prioritizedShops = [
    ...filteredShops.filter(s => myIds.has(s.id)),
    ...filteredShops.filter(s => !myIds.has(s.id)).reverse(),
  ];
  const storeCardHtml = (shop, isMine = false) => {
    const node = locationNode(shop.node);
    return `<button type="button" class="store-dir-card ${isMine ? 'is-mine' : ''}" data-open-shop="${shop.id}" data-shop-name="${safe(shop.name)}" data-shop-area="${safe(node?.area || 'Lahore')}" data-shop-cat="${safe(shop.category)}">
      <div class="store-dir-inner">
        <span class="cat-glare" aria-hidden="true"></span>
        <div class="store-dir-top">
          ${tile('Store')}
          <span class="badge ${isMine ? 'in' : 'unknown'}">${isMine ? 'Your store' : safe(shop.category)}</span>
        </div>
        <div>
          <h3>${safe(shop.name)}</h3>
          <p class="store-dir-loc">${icon('MapPin')} ${safe(node ? `${node.name}, ${node.area}` : 'Lahore')}</p>
        </div>
        <div class="store-dir-foot">
          <span>${shop.hasPassword && !unlockedShopPasswords.has(shop.id) ? `${icon('Lock')} Unlock &amp; manage` : 'Manage inventory'}</span>
          ${icon('ArrowRight')}
        </div>
      </div>
    </button>`;
  };

  app.innerHTML = `<div class="container seller-studio">
    <section class="seller-lobby-hero">
      <div>
        <p class="eyebrow"><span class="eyebrow-dot"></span> Seller Hub · ${data.shops.length} registered stores</p>
        <h1>Manage your store or register a new shop</h1>
        <p>Publish live shelf stock, set your own prices, and let buyers within 500 m discover your store on the map.</p>
      </div>
      <div class="lobby-actions">
        <button type="button" class="primary" id="lobby-register-shop">${icon('Plus')} Register your shop</button>
        <a class="secondary" href="#buyer">${icon('Map')} Preview Buyer Map</a>
      </div>
    </section>

    ${myShops.length ? `<section aria-labelledby="my-shops-heading">
      <div class="section-head">
        <div>
          <h2 id="my-shops-heading">Your stores</h2>
          <p>Quickly jump back into stores you registered or recently managed.</p>
        </div>
      </div>
      <div class="store-dir-grid">
        ${myShops.map(s => storeCardHtml(s, true)).join('')}
      </div>
    </section>` : ''}

    <section aria-labelledby="dir-heading">
      <div class="section-head">
        <div>
          <h2 id="dir-heading">Browse local stores</h2>
          <p>Select any neighborhood store below to inspect or manage its live inventory.</p>
        </div>
      </div>

      <div class="lobby-toolbar">
        <div class="lobby-filters">
          <div class="input-wrap">${icon('Search')}
            <input id="lobby-search" type="search" placeholder="Search store name, area, or category…" value="${safe(seller.lobbyQuery)}" aria-label="Search stores">
          </div>
          <div class="input-wrap">${icon('MapPin')}
            <select id="lobby-area" aria-label="Filter stores by Lahore area">
              <option value="">All ${allAreas.length} Lahore areas</option>
              ${allAreas.map(area => `<option value="${safe(area)}" ${seller.lobbyArea === area ? 'selected' : ''}>${safe(area)}</option>`).join('')}
            </select>
            <span class="select-chevron">${icon('ChevronDown')}</span>
          </div>
        </div>
        <span class="lobby-count" id="lobby-count">Showing ${filteredShops.length} of ${data.shops.length} stores</span>
      </div>

      ${filteredShops.length ? `<div class="areas-3d-banner" style="margin-top:14px">
        <div class="areas-3d-stage" id="seller-stores-3d-stage" aria-hidden="true"></div>
        <div class="areas-3d-hud">
          <span class="areas-3d-pill"><span class="eyebrow-dot"></span> <span id="seller-stores-3d-label">Live 3D Store Network · Drag to orbit or hover any shop</span></span>
        </div>
      </div>` : ''}

      <div class="store-dir-grid" id="store-dir-grid" style="margin-top:14px">
        ${prioritizedShops.length
          ? prioritizedShops.slice(0, 36).map(s => storeCardHtml(s, myIds.has(s.id))).join('')
          : `<div class="empty-state" style="grid-column:1/-1">${tile('Store')}<h3>No matching stores</h3><p>Try another area or register your own shop above.</p></div>`}
      </div>
      ${filteredShops.length > 36 ? `<p style="text-align:center;margin-top:14px;font-size:12.5px;color:var(--muted)">Showing first 36 stores — filter by area or search above to find a specific store.</p>` : ''}
    </section>
  </div>`;

  const store3dLabel = document.querySelector('#seller-stores-3d-label');
  const defaultStore3dLabel = 'Live 3D Store Network · Drag to orbit or hover any shop';
  document.querySelector('#lobby-register-shop').addEventListener('click', () => openShop());
  const storeBtns = app.querySelectorAll('[data-open-shop]');
  storeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.openShop);
      enterSellerShop(id, navigation);
    });
  });
  bindInteractive3DCards(storeBtns, {
    innerSelector: '.store-dir-inner',
    glareSelector: '.cat-glare',
    maxX: 6.0,
    maxY: 7.5,
    liftPx: 3,
    onEnter(btn) {
      areas3D?.focusArea?.(btn.dataset.shopName);
      if (store3dLabel) store3dLabel.textContent = `${btn.dataset.shopName} · ${btn.dataset.shopArea} · ${btn.dataset.shopCat}`;
    },
    onLeave() {
      areas3D?.focusArea?.(null);
      if (store3dLabel) store3dLabel.textContent = defaultStore3dLabel;
    },
  });
  attachMobileScroll3D(app, '.store-dir-card');
  document.querySelector('#lobby-search').addEventListener('input', event => {
    seller.lobbyQuery = event.target.value;
    renderSellerLobby();
    const el = document.querySelector('#lobby-search');
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  });
  document.querySelector('#lobby-area').addEventListener('change', event => {
    seller.lobbyArea = event.target.value;
    renderSellerLobby();
  });
  activePage3D?.dispose?.();
  activePage3D = null;
  areas3D?.dispose?.();
  // Always prioritize user's registered & newest stores first so newly added shops appear immediately in gold!
  const max3d = window.innerWidth <= 640 ? 24 : 36;
  const store3dPts = prioritizedShops.slice(0, max3d).map(s => {
    const n = locationNode(s.node);
    const isMine = myIds.has(s.id);
    return n ? { area: s.name, lat: n.lat, lng: n.lng, count: isMine ? 7 : 3, featured: isMine } : null;
  }).filter(Boolean);
  areas3D = store3dPts.length
    ? mountAreasShowcase3D(document.querySelector('#seller-stores-3d-stage'), store3dPts)
    : null;
}

function renderSeller(skipHeroAnim = false) {
  areas3D?.dispose?.();
  areas3D = null;
  cleanupScroll3D?.();
  cleanupScroll3D = null;
  const inventory = seller.data;
  const rows = inventory?.rows ?? [];
  const shop = inventory?.shop;
  if (!shop) { renderSellerLobby(); return; }

  const totalCount = rows.length;
  const inStockCount = rows.filter(r => (r.listing.quantity || 0) > 0).length;
  const lowCount = rows.filter(r => statusOf(r.listing.quantity) === 'low').length;
  const outRows = rows.filter(r => r.listing.quantity === 0);
  const outCount = outRows.length;
  const unknownCount = rows.filter(r => r.listing.quantity === null).length;
  const alertCount = lowCount + outCount;
  const healthPct = totalCount ? Math.round((inStockCount / totalCount) * 100) : 0;
  const totalValuePKR = Math.round(rows.reduce((sum, r) => sum + ((r.listing.quantity || 0) * r.listing.price) / 100, 0));

  const listedProductIds = new Set(rows.map(r => r.product.id));
  const shopCat = (shop.category || '').toLowerCase();
  const allowedCats = shopCat.includes('hardware')
    ? ['Hardware', 'Electronics', 'Household']
    : shopCat.includes('electr')
      ? ['Electronics', 'Hardware', 'Household']
      : shopCat.includes('pharm') || shopCat.includes('med') || shopCat.includes('chemist')
        ? ['First aid', 'Personal care', 'Baby care']
        : shopCat.includes('fruit') || shopCat.includes('veg') || shopCat.includes('produce') || shopCat.includes('mandi')
          ? ['Fresh produce', 'Groceries']
          : shopCat.includes('meat') || shopCat.includes('poultry') || shopCat.includes('butcher')
            ? ['Meat & poultry']
            : shopCat.includes('bakery') || shopCat.includes('dairy')
              ? ['Dairy & eggs', 'Groceries']
              : shopCat.includes('station') || shopCat.includes('book')
                ? ['Stationery', 'Electronics']
                : shopCat.includes('pet')
                  ? ['Pet supplies']
                  : ['Groceries', 'Dairy & eggs', 'Fresh produce', 'Home cleaning', 'Household', 'Kitchen', 'Personal care', 'Baby care'];
  const allowedSet = new Set(allowedCats);
  const matchingCatalog = data.products.filter(p => allowedSet.has(p.category));
  const priorityNames = ['Milk', 'Bread', 'Eggs', 'Soap', 'Onion', 'Potato', 'Tomato', 'Rice', 'Cooking Oil', 'AA Batteries', 'LED Bulb', 'Electrical Tape', 'Super Glue', 'Padlock', 'USB-C Cable', 'Phone Charger', 'Power Bank', 'Paracetamol', 'Shampoo', 'Toothpaste', 'Sugar'];
  const missingSuggestions = [
    ...priorityNames.map(name => matchingCatalog.find(p => p.name === name)).filter(Boolean),
    ...matchingCatalog,
  ].filter((p, idx, arr) => !listedProductIds.has(p.id) && arr.findIndex(x => x.id === p.id) === idx).slice(0, 6);

  const catCounts = new Map();
  for (const r of rows) {
    catCounts.set(r.product.category, (catCounts.get(r.product.category) || 0) + 1);
  }
  const topCategories = [...catCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxCat = topCategories[0]?.[1] || 1;

  const ringRadius = 23;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc * (1 - healthPct / 100);

  app.innerHTML = `<div class="container seller-studio">
    <section class="seller-hero">
      <div class="seller-hero-main">
        <button type="button" class="secondary back-stores-btn" id="back-to-lobby">${icon('ArrowLeft')} All stores</button>
        <p class="eyebrow"><span class="eyebrow-dot"></span> Live on NearStock Map</p>
        <h1>${safe(shop.name)}</h1>
        <div class="seller-meta-row">
          <span class="meta-pill">${icon('MapPin')} ${safe(locationLabel(shop.node))}</span>
          <span class="meta-pill">${icon('Tag')} ${safe(shop.category)}</span>
          <span class="meta-pill is-gold">${icon('Clock3')} Accept timer: ${shop.acceptMinutes || 10} min</span>
          <span class="meta-pill">${icon('User')} ${safe(shop.owner)}</span>
          ${shop.phone && /[1-9]/.test(shop.phone) ? `<span class="meta-pill">${icon('Phone')} ${safe(shop.phone)}</span>` : ''}
        </div>
        <div class="seller-hero-actions">
          <button type="button" class="primary" id="hero-add-listing">${icon('Plus')} Add product</button>
          <button type="button" class="secondary" id="view-on-map">${icon('Map')} View on Buyer Map</button>
          <button type="button" class="secondary" id="edit-shop">${icon('Pencil')} Shop details</button>
          <button type="button" class="secondary" id="register-shop">${icon('Store')} Register new shop</button>
          ${shop.custom ? `<button type="button" class="secondary danger-btn" id="delete-shop">${icon('Trash2')} Delete shop</button>` : ''}
        </div>
      </div>

      <div class="seller-switcher-box">
        ${selectField({id: 'select-shop', label: 'Switch active store', value: seller.shop,
          choices: data.shops.length ? data.shops.map(item => [item.id, item.name, locationNode(item.node)?.area]) : [['', 'No shops registered']], glyph: 'Store'})}
        <p class="switcher-note">Manage any of the <strong>${data.shops.length}</strong> registered Lahore stores. Stock changes reflect live in buyer searches immediately.</p>
      </div>
    </section>

    ${outCount > 0 ? `<section class="restock-banner" aria-label="Out of stock alert">
      <div class="restock-banner-copy">
        ${tile('PackageX')}
        <div>
          <strong>${outCount} ${outCount === 1 ? 'item is' : 'items are'} currently out of stock</strong>
          <small>Buyers within 500 m are being routed to neighboring stores until restocked.</small>
        </div>
      </div>
      <div class="restock-banner-actions">
        <button type="button" class="primary" id="banner-show-out">${icon('RefreshCw')} Restock</button>
      </div>
    </section>` : ''}

    <section class="seller-kpis" aria-label="Store performance metrics">
      <button type="button" class="seller-kpi is-clickable" data-kpi-status="">
        <div>
          <p class="kpi-label">Listed Products</p>
          <div class="kpi-num" data-count="${totalCount}">${totalCount}</div>
          <p class="kpi-sub">${catCounts.size} active categories</p>
        </div>
        ${tile('Package')}
      </button>

      <button type="button" class="seller-kpi is-clickable" data-kpi-status="in">
        <div>
          <p class="kpi-label">Stock Health</p>
          <div class="kpi-num" data-count="${inStockCount}">${inStockCount}</div>
          <p class="kpi-sub">items ready for buyers</p>
        </div>
        <div class="health-ring" aria-label="${healthPct}% in stock">
          <svg viewBox="0 0 58 58">
            <circle class="health-ring-bg" cx="29" cy="29" r="${ringRadius}"/>
            <circle class="health-ring-fill" cx="29" cy="29" r="${ringRadius}"
              stroke-dasharray="${ringCirc.toFixed(1)}"
              stroke-dashoffset="${ringOffset.toFixed(1)}"
              data-total="${ringCirc.toFixed(1)}"
              data-offset="${ringOffset.toFixed(1)}"/>
          </svg>
          <span class="health-ring-pct">${healthPct}%</span>
        </div>
      </button>

      <button type="button" class="seller-kpi is-clickable ${alertCount ? 'is-alert' : ''}" data-kpi-status="alert">
        <div>
          <p class="kpi-label">Restock Alerts</p>
          <div class="kpi-num" data-count="${alertCount}">${alertCount}</div>
          <p class="kpi-sub ${alertCount ? 'kpi-alert-text' : ''}">${outCount} out · ${lowCount} low stock</p>
        </div>
        ${tile('PackageX')}
      </button>

      <div class="seller-kpi">
        <div>
          <p class="kpi-label">Shelf Value</p>
          <div class="kpi-num" data-count="${totalValuePKR}" data-prefix="Rs " data-format="currency">Rs ${new Intl.NumberFormat('en-PK').format(totalValuePKR)}</div>
          <p class="kpi-sub">Total stocked inventory value</p>
        </div>
        ${tile('TrendingUp')}
      </div>
    </section>

    ${topCategories.length ? `<section class="seller-breakdown" aria-label="Top categories">
      <div class="breakdown-head">
        <div>
          <h2>Category breakdown</h2>
          <p>Click any category to filter your shelf below${seller.category ? ` · Active: <strong>${safe(seller.category)}</strong>` : ''}</p>
        </div>
        ${seller.category ? `<button type="button" class="text-button" id="clear-category">Clear category filter</button>` : ''}
      </div>
      <div class="breakdown-grid">
        ${topCategories.map(([cat, count]) => `
          <button type="button" class="cat-bar-item ${seller.category === cat ? 'active' : ''}" data-cat-filter="${safe(cat)}">
            <div class="cat-bar-top"><span>${safe(cat)}</span><span>${count} items</span></div>
            <div class="cat-bar-track"><div class="cat-bar-fill" style="width:${Math.round((count / maxCat) * 100)}%"></div></div>
          </button>`).join('')}
      </div>
    </section>` : ''}

    ${missingSuggestions.length ? `<section class="suggested-panel" aria-label="Suggested products to add">
      <div class="breakdown-head" style="margin-bottom:0">
        <div>
          <h2>Suggested high-demand items to stock</h2>
          <p>Popular daily products missing from this store — add any item to your shelf in 1 click.</p>
        </div>
      </div>
      <div class="suggested-grid">
        ${missingSuggestions.map(p => `
          <div class="suggest-prod-card">
            <div>
              <strong>${safe(p.name)}</strong>
              <small>${safe(p.category)}</small>
            </div>
            <button type="button" class="restock-btn" data-quick-add="${p.id}">+ Add</button>
          </div>`).join('')}
      </div>
    </section>` : ''}

    ${shop && (seller.orders || []).length ? `<section class="orders-panel" aria-label="Live pickup orders queue">
      <div class="orders-panel-head">
        <div>
          <h2>${icon('ShoppingBasket')} Live Pickup Orders</h2>
          <p>Accept or complete reservations before the timer expires — unaccepted orders automatically restock this shop to pre-reservation levels.</p>
        </div>
        <span class="badge in">${(seller.orders || []).filter(o => o.status === 'reserved' || o.status === 'accepted').length} active</span>
      </div>
      <div class="orders-list">
        ${(seller.orders || []).slice(0, 10).map(order => {
          const isReserved = order.status === 'reserved';
          const isAccepted = order.status === 'accepted';
          const badgeClass = order.status === 'picked_up' || isAccepted ? 'in'
            : (order.status === 'cancelled' || order.status === 'expired') ? 'out' : 'low';
          const badgeHtml = isReserved
            ? `<span class="badge low" data-expires-at="${safe(order.expiresAt || '')}">${icon('Clock3')} <span class="order-timer">Pending…</span></span>`
            : isAccepted
              ? `<span class="badge in">${icon('Check')} Accepted · Ready for pickup</span>`
              : order.status === 'picked_up'
                ? `<span class="badge in">${icon('Check')} Completed · Picked up</span>`
                : order.status === 'expired'
                  ? `<span class="badge out">Expired · Auto-restocked (+${order.quantity})</span>`
                  : `<span class="badge out">Cancelled · Restocked (+${order.quantity})</span>`;
          return `
          <div class="order-row ${safe(order.status)}">
            <div class="order-code-wrap">
              <span class="order-code">${safe(order.code)}</span>
              ${badgeHtml}
            </div>
            <div class="order-meta">
              <strong>${safe(order.productName)} × ${order.quantity}</strong>
              <small>${safe(order.buyerName)} · ${money(order.totalPrice)} · ${safe(date(order.createdAt))}</small>
            </div>
            ${(isReserved || isAccepted) ? `<div class="order-actions">
              ${isReserved ? `<button type="button" class="accept-order-btn" data-order-code="${safe(order.code)}" data-order-status="accepted">${icon('Check')} Accept</button>` : ''}
              <button type="button" class="restock-btn" data-order-code="${safe(order.code)}" data-order-status="picked_up">${icon('Check')} Complete</button>
              <button type="button" class="secondary order-cancel-btn" data-order-code="${safe(order.code)}" data-order-status="cancelled">Cancel &amp; restock</button>
            </div>` : ''}
          </div>`;
        }).join('')}
      </div>
    </section>` : ''}

    <section class="inventory-studio" aria-label="Inventory management">
      <div class="studio-toolbar">
        <div class="studio-toolbar-top">
          <div>
            <h2>Live Inventory</h2>
            <p id="inv-showing-count">Showing ${rows.length} items · Use − / + or Restock to update shelf quantities</p>
          </div>
          ${shop ? `<div class="studio-controls">
            <div class="input-wrap">${icon('Search')}<input id="inventory-search" type="search" aria-label="Filter inventory"
              placeholder="Search inventory…" value="${safe(seller.query)}"></div>
            <div class="input-wrap">
              <select id="inventory-sort" aria-label="Sort inventory">
                <option value="name" ${seller.sortBy === 'name' ? 'selected' : ''}>Name (A–Z)</option>
                <option value="low-stock" ${seller.sortBy === 'low-stock' ? 'selected' : ''}>Lowest stock first</option>
                <option value="price-desc" ${seller.sortBy === 'price-desc' ? 'selected' : ''}>Highest price</option>
              </select><span class="select-chevron">${icon('ChevronDown')}</span>
            </div>
            <div class="view-toggle" role="group" aria-label="Inventory layout">
              <button type="button" class="${seller.view === 'grid' ? 'active' : ''}" data-view="grid" title="Card grid view" aria-label="Card grid view">${icon('LayoutGrid')}</button>
              <button type="button" class="${seller.view === 'table' ? 'active' : ''}" data-view="table" title="Compact table view" aria-label="Compact table view">${icon('List')}</button>
            </div>
            <button type="button" class="primary" id="add-listing">${icon('Plus')} Add item</button>
          </div>` : ''}
        </div>

        ${shop ? `<div class="status-pills-row" role="group" aria-label="Filter by stock status">
          ${[
            ['', 'All items', totalCount],
            ['in', 'In stock', inStockCount - lowCount],
            ['low', 'Low stock', lowCount],
            ['out', 'Out of stock', outCount],
            ['unknown', 'Unconfirmed', unknownCount],
          ].map(([val, label, count]) => `
            <button type="button" class="status-pill-btn ${seller.status === val ? 'active' : ''}" data-status-pill="${val}">
              ${label} <span class="status-pill-count">${count}</span>
            </button>`).join('')}
        </div>` : ''}
      </div>

      <div id="inventory-data" aria-live="polite">${shop ? '' :
        '<p class="empty-state">Select or register a shop to manage its inventory.</p>'}</div>
    </section>
  </div>`;

  document.querySelector('#register-shop').addEventListener('click', () => openShop());
  document.querySelector('#select-shop').addEventListener('change', event => {
    const selection = Number(event.target.value);
    if (!selection) return;
    enterSellerShop(selection, navigation, () => {
      const sel = document.querySelector('#select-shop');
      if (sel && seller.shop) sel.value = String(seller.shop);
    });
  });
  if (!shop) return;

  document.querySelector('#edit-shop').addEventListener('click', () => openShop(shop));
  document.querySelector('#delete-shop')?.addEventListener('click', () => confirmDeleteShop(shop));
  document.querySelector('#add-listing').addEventListener('click', () => openListing());
  document.querySelector('#hero-add-listing')?.addEventListener('click', () => openListing());
  document.querySelector('#view-on-map')?.addEventListener('click', () => {
    buyer.start = shop.node;
    buyer.customOrigin = null;
    location.hash = '#buyer';
  });
  document.querySelector('#inventory-search').addEventListener('input', event => {
    seller.query = event.target.value;
    renderInventory();
  });
  document.querySelector('#inventory-sort').addEventListener('change', event => {
    seller.sortBy = event.target.value;
    renderInventory();
  });
  app.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => {
    seller.view = btn.dataset.view;
    app.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === seller.view));
    renderInventory();
  }));
  const applyStatus = nextStatus => {
    seller.status = nextStatus;
    app.querySelectorAll('[data-status-pill]').forEach(b => b.classList.toggle('active', b.dataset.statusPill === seller.status));
    renderInventory();
    document.querySelector('.inventory-studio')?.scrollIntoView({behavior: 'smooth', block: 'start'});
  };
  app.querySelectorAll('[data-status-pill]').forEach(btn => btn.addEventListener('click', () => {
    seller.status = btn.dataset.statusPill;
    app.querySelectorAll('[data-status-pill]').forEach(b => b.classList.toggle('active', b.dataset.statusPill === seller.status));
    renderInventory();
  }));
  app.querySelectorAll('[data-kpi-status]').forEach(btn => btn.addEventListener('click', () => {
    applyStatus(btn.dataset.kpiStatus);
  }));
  app.querySelectorAll('[data-cat-filter]').forEach(btn => btn.addEventListener('click', () => {
    seller.category = seller.category === btn.dataset.catFilter ? '' : btn.dataset.catFilter;
    renderSeller(true);
  }));
  document.querySelector('#clear-category')?.addEventListener('click', () => {
    seller.category = '';
    renderSeller(true);
  });

  document.querySelector('#back-to-lobby')?.addEventListener('click', () => {
    seller.shop = null;
    seller.data = null;
    renderSellerLobby();
  });
  document.querySelector('#banner-show-out')?.addEventListener('click', () => {
    seller.query = '';
    seller.category = '';
    applyStatus('out');
    requestAnimationFrame(() => {
      document.querySelector('.inventory-studio')?.scrollIntoView({behavior: 'smooth', block: 'start'});
    });
  });
  app.querySelectorAll('[data-quick-add]').forEach(btn => btn.addEventListener('click', async () => {
    const pid = Number(btn.dataset.quickAdd);
    const prod = data.products.find(p => p.id === pid);
    if (!prod) return;
    btn.disabled = true;
    try {
      await write('inventory', {
        shop: seller.shop,
        product: prod.id,
        name: prod.name,
        category: prod.category,
        quantity: 12,
        price: 25000,
      });
      await loadSeller(seller.shop, navigation, true);
      notify(`${prod.name} added to your shelf (12 in stock · Rs 250). Click Edit anytime to adjust price.`);
    } catch (error) {
      notify(error.message);
      btn.disabled = false;
    }
  }));

  app.querySelectorAll('[data-order-code]').forEach(btn => btn.addEventListener('click', async () => {
    const code = btn.dataset.orderCode;
    const status = btn.dataset.orderStatus;
    btn.disabled = true;
    try {
      const res = await write('order-status', {code, status});
      await loadSeller(seller.shop, navigation, true);
      notify(status === 'cancelled'
        ? `Order ${code} cancelled — stock automatically restored (${res.remainingQuantity} in stock).`
        : status === 'accepted'
          ? `Order ${code} accepted — reservation locked for buyer pickup.`
          : `Order ${code} marked as completed.`);
    } catch (error) {
      notify(error.message);
      btn.disabled = false;
    }
  }));

  // Live 1-second countdown for pending reservations; auto-reloads & restores stock when timer hits 0
  clearInterval(orderCountdownTimer);
  const startOrderTimers = () => {
    const badges = [...app.querySelectorAll('[data-expires-at]')];
    if (!badges.length) return;
    let refreshing = false;
    const tick = () => {
      if (!app.querySelector('.orders-panel')) { clearInterval(orderCountdownTimer); return; }
      const now = Date.now();
      let anyExpired = false;
      for (const badge of badges) {
        const expMs = Date.parse(badge.dataset.expiresAt || '');
        const label = badge.querySelector('.order-timer');
        if (!label || !Number.isFinite(expMs)) continue;
        const leftSec = Math.ceil((expMs - now) / 1000);
        if (leftSec <= 0) {
          label.textContent = 'Expired — restocking…';
          anyExpired = true;
        } else {
          const mins = Math.floor(leftSec / 60);
          const secs = String(leftSec % 60).padStart(2, '0');
          label.textContent = `Accept in ${mins}m ${secs}s`;
        }
      }
      if (anyExpired && !refreshing && seller.shop) {
        refreshing = true;
        clearInterval(orderCountdownTimer);
        loadSeller(seller.shop, navigation, true).then(() => {
          notify('Unaccepted reservation expired — shelf stock automatically restored to pre-reservation count.');
        });
      }
    };
    tick();
    orderCountdownTimer = setInterval(tick, 1000);
  };
  startOrderTimers();

  renderInventory();
  if (!skipHeroAnim) animateSellerScroll(app);
}

function openShopUnlockModal(shop, version, onCancel = null) {
  let unlocked = false;
  modal(`Unlock ${safe(shop.name)}`, `<p>Enter the shop password set by the owner to manage inventory, prices, and pickup orders for <strong>${safe(shop.name)}</strong>.</p>
    ${fieldInput('unlock-shop-password', 'Shop password', '',
      'type="password" minlength="4" maxlength="64" required autocomplete="current-password" placeholder="Enter shop password"')}
    ${modalActions('Unlock store')}`, async values => {
    const pw = String(values.get('unlock-shop-password') || '');
    await api('shop-auth', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({shop: shop.id, password: pw}),
    });
    unlocked = true;
    unlockedShopPasswords.set(shop.id, pw);
    seller.query = '';
    seller.status = '';
    seller.category = '';
    return shop.id;
  }, `${shop.name} unlocked.`);

  const onClose = () => {
    dialog.removeEventListener('close', onClose);
    if (!unlocked) onCancel?.();
  };
  dialog.addEventListener('close', onClose);
}

function enterSellerShop(id, version, onCancel = null) {
  const shop = data.shops.find(s => s.id === Number(id));
  if (shop?.hasPassword && !unlockedShopPasswords.has(shop.id)) {
    openShopUnlockModal(shop, version, onCancel);
    return;
  }
  seller.query = '';
  seller.status = '';
  seller.category = '';
  loadSeller(Number(id), version);
}

async function loadSeller(id, version, silent = false) {
  const request = ++seller.revision;
  try {
    const headers = id ? sellerAuthHeaders(id) : {};
    const [details, ordersRes] = id
      ? await Promise.all([
          api(query('inventory', {shop: id}), {headers}),
          api(query('orders', {shop: id}), {headers}).catch(() => ({orders: []})),
        ])
      : [null, {orders: []}];
    if (version !== navigation || request !== seller.revision) return;
    seller.shop = id;
    seller.data = details;
    seller.orders = ordersRes?.orders || [];
    renderSeller(silent);
  } catch (error) {
    if (version !== navigation || request !== seller.revision) return;
    const targetShop = data.shops.find(s => s.id === Number(id));
    if (targetShop?.hasPassword && /password/i.test(error.message || '')) {
      unlockedShopPasswords.delete(targetShop.id);
      openShopUnlockModal(targetShop, version, () => {
        const sel = document.querySelector('#select-shop');
        if (sel && seller.shop) sel.value = String(seller.shop);
      });
      return;
    }
    if (!app.querySelector('.inventory-studio')) {
      app.innerHTML = `<div class="container"><p class="loading error">${safe(error.message)}</p></div>`;
    } else {
      document.querySelector('#select-shop').value = seller.shop;
      notify(error.message);
    }
  }
}

function getSavedPasses() {
  try {
    const list = JSON.parse(localStorage.getItem('nearstock-passes') || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function savePassLocally(order) {
  if (!order?.code) return;
  const list = [order, ...getSavedPasses().filter(o => o.code !== order.code)].slice(0, 12);
  try { localStorage.setItem('nearstock-passes', JSON.stringify(list)); } catch {}
  updateHeaderOrdersBadge();
}

function updateHeaderOrdersBadge() {
  const badge = document.querySelector('#header-orders-badge');
  if (!badge) return;
  const activeCount = getSavedPasses().filter(o => o.status === 'reserved' || o.status === 'accepted').length;
  badge.textContent = String(activeCount);
  badge.hidden = activeCount === 0;
}

function statusStepHtml(order) {
  const s = order.status;
  const isTerminalFail = s === 'cancelled' || s === 'expired';
  const step2Done = s === 'accepted' || s === 'picked_up';
  const step3Done = s === 'picked_up';
  const leftSec = s === 'reserved' && order.expiresAt
    ? Math.max(0, Math.ceil((Date.parse(order.expiresAt) - Date.now()) / 1000))
    : 0;
  const timerStr = `${Math.floor(leftSec / 60)}m ${String(leftSec % 60).padStart(2, '0')}s`;

  const bannerClass = s === 'accepted' || s === 'picked_up' ? 'ok' : isTerminalFail ? 'fail' : 'wait';
  const bannerTitle = s === 'accepted'
    ? 'Accepted by seller — Ready for pickup!'
    : s === 'picked_up'
      ? 'Completed — Order picked up'
      : s === 'cancelled'
        ? 'Cancelled by seller'
        : s === 'expired'
          ? 'Expired — Not accepted in time'
          : `Waiting for seller to accept · ${timerStr} left`;

  return `
    <div class="live-status-banner ${bannerClass}">
      <span class="live-pulse-dot"></span>
      <span>${safe(bannerTitle)}</span>
    </div>
    ${!isTerminalFail ? `<div class="order-steps" aria-label="Order progress">
      <div class="order-step done"><span>1</span><small>Reserved</small></div>
      <div class="order-step-line ${step2Done ? 'done' : ''}"></div>
      <div class="order-step ${step2Done ? 'done' : 'active'}"><span>2</span><small>${step2Done ? 'Accepted' : 'Awaiting'}</small></div>
      <div class="order-step-line ${step3Done ? 'done' : ''}"></div>
      <div class="order-step ${step3Done ? 'done' : step2Done ? 'active' : ''}"><span>3</span><small>Picked up</small></div>
    </div>` : ''}`;
}

function showPickupPassModal(initialOrder, remainingQuantity, gmapsUrl) {
  let currentOrder = {...initialOrder};
  let pollTimer = null;
  let tickTimer = null;

  const stopPolling = () => {
    clearInterval(pollTimer);
    clearInterval(tickTimer);
    pollTimer = null;
    tickTimer = null;
  };

  const renderPass = () => {
    dialog.innerHTML = `<div class="dialog-head">
        <h2 id="dialog-title">Live Pickup Pass</h2>
        <button class="icon-button" type="button" data-dismiss aria-label="Close">${icon('X')}</button>
      </div>
      <div class="dialog-body">
        <div id="live-pass-status">${statusStepHtml(currentOrder)}</div>
        <div class="pickup-pass-card">
          <span class="pickup-pass-label">SHOW THIS CODE AT COUNTER</span>
          <div class="pickup-pass-code" id="pass-code-text">${safe(currentOrder.code)}</div>
          <button type="button" class="mini-pill" id="copy-pass-code">${icon('Check')} Copy pickup code</button>
        </div>
        <div class="pickup-pass-details">
          <div><span>Item</span><strong>${safe(currentOrder.productName)} × ${currentOrder.quantity}</strong></div>
          <div><span>Shop</span><strong>${safe(currentOrder.shopName)}</strong></div>
          <div><span>Total to pay</span><strong>${money(currentOrder.totalPrice)}</strong></div>
          <div><span>Acceptance window</span><strong>${currentOrder.holdMinutes || 10} min</strong></div>
          ${remainingQuantity !== null && remainingQuantity !== undefined
            ? `<div><span>Live shelf stock</span><strong class="${remainingQuantity > 0 ? 'stock-ok' : 'stock-zero'}">${remainingQuantity > 0 ? `${remainingQuantity} left in stock` : '0 left — now Out of stock'}</strong></div>`
            : ''}
        </div>
        <div class="dialog-actions">
          <button class="secondary" type="button" id="open-all-passes">All my orders</button>
          <button class="secondary" type="button" data-dismiss>Done</button>
          ${gmapsUrl ? `<a class="primary" href="${safe(gmapsUrl)}" target="_blank" rel="noopener noreferrer">${icon('ExternalLink')} Navigate</a>` : ''}
        </div>
      </div>`;
    dialog.querySelectorAll('[data-dismiss]').forEach(btn => btn.addEventListener('click', () => dialog.close()));
    dialog.querySelector('#open-all-passes')?.addEventListener('click', () => {
      stopPolling();
      openMyOrdersModal();
    });
    dialog.querySelector('#copy-pass-code')?.addEventListener('click', async e => {
      try {
        await navigator.clipboard.writeText(currentOrder.code);
        e.currentTarget.textContent = 'Copied!';
      } catch {}
    });
  };

  const refreshStatus = async () => {
    try {
      const res = await api(query('order', {code: currentOrder.code}));
      if (!res?.order) return;
      const prevStatus = currentOrder.status;
      currentOrder = res.order;
      savePassLocally(currentOrder);
      const box = dialog.querySelector('#live-pass-status');
      if (box) box.innerHTML = statusStepHtml(currentOrder);
      if (prevStatus !== currentOrder.status) {
        if (currentOrder.status === 'accepted') notify(`Order ${currentOrder.code} accepted by ${currentOrder.shopName}! Ready for pickup.`);
        else if (currentOrder.status === 'picked_up') notify(`Order ${currentOrder.code} marked completed!`);
        else if (currentOrder.status === 'cancelled') notify(`Order ${currentOrder.code} was cancelled by the seller.`);
        else if (currentOrder.status === 'expired') notify(`Order ${currentOrder.code} expired (not accepted in time).`);
      }
      if (['picked_up', 'cancelled', 'expired'].includes(currentOrder.status)) stopPolling();
    } catch {}
  };

  renderPass();
  if (!dialog.open) dialog.showModal();

  if (currentOrder.status === 'reserved' || currentOrder.status === 'accepted') {
    pollTimer = setInterval(refreshStatus, 4000);
    tickTimer = setInterval(() => {
      const box = dialog.querySelector('#live-pass-status');
      if (box && currentOrder.status === 'reserved') box.innerHTML = statusStepHtml(currentOrder);
    }, 1000);
  }
  const onClose = () => {
    stopPolling();
    dialog.removeEventListener('close', onClose);
  };
  dialog.addEventListener('close', onClose);
}

function normalizePickupCode(raw) {
  const clean = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!clean) return '';
  if (/^\d{4,}$/.test(clean)) return `NS-${clean}`;
  if (/^NS\d{4,}$/.test(clean)) return `NS-${clean.slice(2)}`;
  return clean;
}

function openMyOrdersModal() {
  let pollTimer = null;
  let tickTimer = null;
  let trackedOrder = null;
  let recentCodes = getSavedPasses().map(o => o.code).filter(Boolean);

  const stopPolling = () => {
    clearInterval(pollTimer);
    clearInterval(tickTimer);
    pollTimer = null;
    tickTimer = null;
  };

  const mapUrlForOrder = order => {
    const shopObj = data?.shops?.find(s => s.id === Number(order.shop));
    const destNode = shopObj ? locationNode(shopObj.node) : null;
    return destNode ? googleMapsDirectionsUrl(currentOriginFor(buyer.start), destNode, order.shopName) : '';
  };

  const renderTrackedCard = () => {
    const host = dialog.querySelector('#tracked-order-result');
    if (!host) return;
    if (!trackedOrder) {
      host.innerHTML = `<div class="track-placeholder">
        ${icon('ShoppingBasket')}
        <p>Enter your <strong>Pickup Code</strong> (e.g. <code>NS-1001</code> or <code>1001</code>) to check live whether the seller has accepted, completed, or cancelled your reservation.</p>
      </div>`;
      return;
    }
    const gmaps = mapUrlForOrder(trackedOrder);
    host.innerHTML = `<div class="my-order-card is-tracked">
      <div class="my-order-top">
        <span class="order-code">${safe(trackedOrder.code)}</span>
        <strong>${safe(trackedOrder.productName)} × ${trackedOrder.quantity}</strong>
        <span class="my-order-price">${money(trackedOrder.totalPrice)}</span>
      </div>
      <small class="my-order-shop">${safe(trackedOrder.shopName)} · Ordered by ${safe(trackedOrder.buyerName)} · ${safe(date(trackedOrder.createdAt))}</small>
      <div class="my-order-live" id="tracked-order-live">${statusStepHtml(trackedOrder)}</div>
      <div class="my-order-actions">
        <button type="button" class="mini-pill" id="refresh-tracked-now">${icon('Clock3')} Refresh status</button>
        ${gmaps ? `<a class="mini-pill" href="${safe(gmaps)}" target="_blank" rel="noopener noreferrer">${icon('ExternalLink')} Navigate in Google Maps</a>` : ''}
      </div>
    </div>`;
    host.querySelector('#refresh-tracked-now')?.addEventListener('click', () => lookupCode(trackedOrder.code, false));
  };

  const renderRecentChips = () => {
    const box = dialog.querySelector('#recent-codes-row');
    if (!box) return;
    if (!recentCodes.length) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<span class="recent-codes-label">Recent on this device:</span>
      ${recentCodes.slice(0, 5).map(code => `<button type="button" class="mini-pill" data-quick-code="${safe(code)}">${safe(code)}</button>`).join('')}
      <button type="button" class="text-button recent-clear-btn" id="clear-recent-codes">Clear</button>`;
    box.querySelectorAll('[data-quick-code]').forEach(btn => btn.addEventListener('click', () => {
      const input = dialog.querySelector('#track-code-input');
      if (input) input.value = btn.dataset.quickCode;
      lookupCode(btn.dataset.quickCode);
    }));
    box.querySelector('#clear-recent-codes')?.addEventListener('click', () => {
      try { localStorage.removeItem('nearstock-passes'); } catch {}
      recentCodes = [];
      updateHeaderOrdersBadge();
      renderRecentChips();
    });
  };

  const lookupCode = async (rawCode, silent = false) => {
    const err = dialog.querySelector('#track-code-err');
    const code = normalizePickupCode(rawCode);
    if (err) err.hidden = true;
    if (!code) return;
    try {
      const res = await api(query('order', {code}));
      if (!res?.order) throw new Error('Pickup order not found.');
      const prevStatus = trackedOrder?.code === res.order.code ? trackedOrder.status : null;
      trackedOrder = res.order;
      savePassLocally(trackedOrder);
      recentCodes = getSavedPasses().map(o => o.code).filter(Boolean);
      renderRecentChips();
      renderTrackedCard();

      if (prevStatus && prevStatus !== trackedOrder.status) {
        if (trackedOrder.status === 'accepted') notify(`Order ${trackedOrder.code} accepted by ${trackedOrder.shopName}! Ready for pickup.`);
        else if (trackedOrder.status === 'picked_up') notify(`Order ${trackedOrder.code} marked completed!`);
        else if (trackedOrder.status === 'cancelled') notify(`Order ${trackedOrder.code} was cancelled by the seller.`);
        else if (trackedOrder.status === 'expired') notify(`Order ${trackedOrder.code} expired (not accepted in time).`);
      }

      stopPolling();
      if (trackedOrder.status === 'reserved' || trackedOrder.status === 'accepted') {
        pollTimer = setInterval(() => lookupCode(trackedOrder.code, true), 4000);
        tickTimer = setInterval(() => {
          const live = dialog.querySelector('#tracked-order-live');
          if (live && trackedOrder?.status === 'reserved') live.innerHTML = statusStepHtml(trackedOrder);
        }, 1000);
      }
    } catch (error) {
      if (!silent && err) {
        err.textContent = error.message || 'No pickup order found with that code.';
        err.hidden = false;
      }
    }
  };

  dialog.innerHTML = `<div class="dialog-head">
      <h2 id="dialog-title">Track Pickup Order</h2>
      <button class="icon-button" type="button" data-dismiss aria-label="Close">${icon('X')}</button>
    </div>
    <div class="dialog-body">
      <form class="track-code-form" id="track-code-form">
        <div class="input-wrap">${icon('Search')}
          <input id="track-code-input" maxlength="20" placeholder="Enter pickup code (e.g. NS-4821 or 4821)…" aria-label="Pickup code" required>
        </div>
        <button type="submit" class="primary">Check status</button>
      </form>
      <div class="recent-codes-row" id="recent-codes-row" hidden></div>
      <p class="inline-message" id="track-code-err" role="alert" hidden></p>
      <div id="tracked-order-result"></div>
    </div>`;

  dialog.querySelector('#track-code-form')?.addEventListener('submit', event => {
    event.preventDefault();
    lookupCode(dialog.querySelector('#track-code-input').value);
  });
  dialog.querySelectorAll('[data-dismiss]').forEach(btn => btn.addEventListener('click', () => dialog.close()));
  renderRecentChips();
  renderTrackedCard();
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('#track-code-input')?.focus();

  const onClose = () => {
    stopPolling();
    dialog.removeEventListener('close', onClose);
  };
  dialog.addEventListener('close', onClose);
}

function openPurchaseModal(match, product, startId) {
  const {shop, listing} = match;
  const maxQty = Math.max(1, Number(listing.quantity) || 1);
  const acceptMins = [2, 4, 6, 8, 10].includes(Number(shop.acceptMinutes)) ? Number(shop.acceptMinutes) : 10;
  let qty = 1;
  const gmapsUrl = googleMapsDirectionsUrl(currentOriginFor(startId), locationNode(shop.node), shop.name);
  const distText = meters(matchDistance(match));

  dialog.innerHTML = `<div class="dialog-head">
      <h2 id="dialog-title">Buy / Reserve for Pickup</h2>
      <button class="icon-button" type="button" data-dismiss aria-label="Close">${icon('X')}</button>
    </div>
    <form class="dialog-body" id="purchase-form">
      <div class="purchase-summary">
        <div>
          <strong>${safe(product.name)}</strong>
          <small>${safe(shop.name)} · ${safe(locationLabel(shop.node))} · ${distText}</small>
        </div>
        <span class="badge in">${maxQty} available</span>
      </div>
      <div class="purchase-qty-row">
        <div>
          <label for="buy-qty-val">Quantity to reserve</label>
          <small class="purchase-unit">Unit price: ${money(listing.price)}</small>
        </div>
        <div class="qty-stepper purchase-stepper">
          <button type="button" class="qty-btn" id="buy-dec" aria-label="Decrease quantity">−</button>
          <span class="qty-val" id="buy-qty-val">1</span>
          <button type="button" class="qty-btn" id="buy-inc" aria-label="Increase quantity">+</button>
        </div>
      </div>
      <div class="field">
        <label for="buyer-name">Your name (optional — shown to shopkeeper)</label>
        <input id="buyer-name" name="buyerName" maxlength="60" placeholder="e.g. Ali or leave blank for Walk-in Buyer">
      </div>
      <div class="purchase-total-bar">
        <span>Pay at shop counter</span>
        <strong id="buy-total">${money(listing.price)}</strong>
      </div>
      <p class="purchase-note">${icon('Clock3')} <span><strong>Shop acceptance window: ${acceptMins} min.</strong> Your reservation is sent to ${safe(shop.name)} for confirmation within ${acceptMins} min.</span></p>
      <p class="inline-message" role="alert" hidden></p>
      <div class="dialog-actions">
        <button class="secondary" type="button" data-dismiss>Cancel</button>
        <button class="primary" type="submit" id="buy-confirm-btn">${icon('ShoppingBasket')} Confirm reservation</button>
      </div>
    </form>`;

  dialog.querySelectorAll('[data-dismiss]').forEach(btn => btn.addEventListener('click', () => dialog.close()));
  if (!dialog.open) dialog.showModal();

  const qtyEl = dialog.querySelector('#buy-qty-val');
  const totalEl = dialog.querySelector('#buy-total');
  const decBtn = dialog.querySelector('#buy-dec');
  const incBtn = dialog.querySelector('#buy-inc');
  const syncQty = () => {
    qtyEl.textContent = String(qty);
    totalEl.textContent = money(listing.price * qty);
    decBtn.disabled = qty <= 1;
    incBtn.disabled = qty >= maxQty;
  };
  syncQty();
  decBtn.addEventListener('click', () => { if (qty > 1) { --qty; syncQty(); } });
  incBtn.addEventListener('click', () => { if (qty < maxQty) { ++qty; syncQty(); } });

  const form = dialog.querySelector('#purchase-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submitBtn = dialog.querySelector('#buy-confirm-btn');
    const errEl = form.querySelector('.inline-message');
    errEl.hidden = true;
    submitBtn.disabled = true;
    try {
      const buyerName = dialog.querySelector('#buyer-name').value.trim();
      const res = await write('purchase', {
        shop: shop.id,
        product: product.id,
        quantity: qty,
        buyerName,
      });
      const {order, remainingQuantity} = res;
      savePassLocally(order);
      showPickupPassModal(order, remainingQuantity, gmapsUrl);

      // Immediately re-run live Buyer search so cards reflect the deducted stock (or reroute if 0!)
      document.querySelector('#buyer-search')?.requestSubmit?.();
      notify(remainingQuantity === 0
        ? `Reserved ${order.code}! Last unit bought — shop automatically marked Out of stock.`
        : `Reserved ${order.code}! Waiting for seller to accept (live status updates automatically).`);
    } catch (error) {
      errEl.textContent = error.message;
      errEl.hidden = false;
      submitBtn.disabled = false;
    }
  });
}

/* ======================== MODALS ======================== */

function fieldInput(id, label, value = '', attributes = '') {
  return `<div class="field"><label for="${id}">${label}</label>
    <input id="${id}" name="${id}" value="${safe(value)}" ${attributes}></div>`;
}

function modal(title, markup, save, savedMessage) {
  const version = navigation;
  dialog.innerHTML = `<div class="dialog-head">
      <h2 id="dialog-title">${title}</h2>
      <button class="icon-button" type="button" data-dismiss aria-label="Close">${icon('X')}</button>
    </div><form class="dialog-body">${markup}<p class="inline-message" role="alert" hidden></p></form>`;
  dialog.querySelectorAll('[data-dismiss]').forEach(button => button.addEventListener('click', () => dialog.close()));
  if (!dialog.open) dialog.showModal();
  const form = dialog.querySelector('form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    const error = form.querySelector('.inline-message');
    error.hidden = true;
    try {
      const shop = await save(new FormData(form));
      if (version !== navigation) return;
      if (form.isConnected && dialog.open) dialog.close();
      await loadSeller(shop, version);
      if (version === navigation) notify(savedMessage);
    } catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });
  return form;
}

function modalActions(label, extra = '') {
  return `<div class="dialog-actions">${extra}<button type="button" class="secondary" data-dismiss>Cancel</button>
    <button type="submit" class="primary">${label}</button></div>`;
}

function openGoogleMapsModal(onSaved) {
  const existing = getGoogleMapsKey();
  dialog.innerHTML = `<div class="dialog-head">
      <h2 id="dialog-title">Google Maps Integration</h2>
      <button class="icon-button" type="button" data-dismiss aria-label="Close">${icon('X')}</button>
    </div>
    <form class="dialog-body" id="gmaps-form">
      <p>Enter your <strong>Google Maps JavaScript API</strong> key (with <strong>Maps JavaScript API</strong> &amp; <strong>Directions API</strong> enabled in Google Cloud) to render native Google Maps directly inside NearStock. Saved locally in your browser.</p>
      ${fieldInput('gmaps-key', 'Google Maps API Key', existing, 'placeholder="AIzaSy…" autocomplete="off"')}
      <div class="dialog-actions">
        ${existing ? '<button type="button" class="text-button danger" id="clear-gmaps-key">Use OpenStreetMap instead</button>' : ''}
        <button type="button" class="secondary" data-dismiss>Cancel</button>
        <button type="submit" class="primary">Save &amp; Switch to Google Maps</button>
      </div>
    </form>`;
  dialog.querySelectorAll('[data-dismiss]').forEach(b => b.addEventListener('click', () => dialog.close()));
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('#clear-gmaps-key')?.addEventListener('click', () => {
    setGoogleMapsKey('');
    dialog.close();
    onSaved?.();
    notify('Switched back to free OpenStreetMap.');
  });
  dialog.querySelector('#gmaps-form').addEventListener('submit', event => {
    event.preventDefault();
    const key = new FormData(event.currentTarget).get('gmaps-key')?.toString().trim() || '';
    setGoogleMapsKey(key);
    dialog.close();
    onSaved?.();
    notify(key ? 'Loading Google Maps…' : 'Switched to OpenStreetMap.');
  });
}

function confirmDeleteShop(shop) {
  const needsPw = Boolean(shop?.hasPassword);
  modal('Delete created shop?', `<p>Permanently remove <strong>${safe(shop.name)}</strong>, its shelf inventory, and any pending pickup orders from NearStock?</p>
    ${needsPw
      ? fieldInput('delete-shop-password', 'Shop password (required to delete)', '',
          'type="password" minlength="4" maxlength="64" required autocomplete="current-password" placeholder="Enter the password set when creating this shop"')
      : '<p style="font-size:12px;color:var(--muted)">This store was created before shop passwords were enabled.</p>'}
    ${modalActions('Delete shop')}`, async values => {
    await write('shop', {
      id: shop.id,
      ...(needsPw ? {password: String(values.get('delete-shop-password') || '')} : {}),
    }, 'DELETE');
    unlockedShopPasswords.delete(shop.id);
    forgetMyShop(shop.id);
    data = await api('bootstrap');
    return null;
  }, `${shop.name} deleted.`);
}

function openShop(shop) {
  let pickerMap = null;
  const deleteAction = shop?.custom
    ? `<button type="button" class="text-button danger" id="modal-delete-shop">${icon('Trash2')} Delete shop</button>`
    : '';
  const passwordField = !shop
    ? fieldInput('shop-password', 'Shop password (required to manage & delete this store)', '',
        'type="password" minlength="4" maxlength="64" required autocomplete="new-password" placeholder="Set a password (min 4 characters)"')
    : (shop.custom && !shop.hasPassword
        ? fieldInput('shop-password', 'Set store password (optional — locks managing & deleting)', '',
            'type="password" minlength="4" maxlength="64" autocomplete="new-password" placeholder="Leave blank or set min 4 characters"')
        : '');
  const form = modal(shop ? 'Edit shop details' : 'Register a shop',
    `${fieldInput('shop-name', 'Shop name', shop?.name, 'maxlength="100" required placeholder="e.g. Al-Noor Super Mart"')}
    ${fieldInput('shop-owner', 'Owner name', shop?.owner, 'maxlength="100" required placeholder="e.g. Muhammad Ali"')}
    <div class="two-fields">
      ${fieldInput('shop-phone', 'Phone number', shop?.phone, 'type="tel" maxlength="32" required placeholder="0300-1234567"')}
      ${fieldInput('shop-category', 'Shop category', shop?.category, 'maxlength="100" required placeholder="e.g. Groceries"')}
    </div>
    ${passwordField}
    ${selectField({id: 'shop-accept-minutes', label: 'Order acceptance timer (auto-restocks if unaccepted)', value: shop?.acceptMinutes ?? 10,
      choices: [[2, '2 minutes'], [4, '4 minutes'], [6, '6 minutes'], [8, '8 minutes'], [10, '10 minutes (Default)']],
      glyph: 'Clock3', required: true})}
    <div class="field">
      <div class="shop-picker-head">
        <label for="shop-location">Shop area &amp; sub-area (${data.nodes.filter(n => n.selectable).length} locations)</label>
        <button type="button" class="mini-pill" id="shop-gps-match">${icon('LocateFixed')} Auto-match my GPS</button>
      </div>
      <div class="shop-picker-map" id="shop-picker-map" aria-label="Click anywhere on map to auto-match nearest sub-area"></div>
      <p class="shop-picker-status" id="shop-picker-status">${shop ? `Selected: ${safe(locationLabel(shop.node))}` : 'Click anywhere on the map or choose a sub-area below'}</p>
    </div>
    ${selectField({id: 'shop-location', value: shop?.node ?? '',
      choices: [['', 'Choose an area / sub-area'], ...locations()], glyph: 'MapPin', required: true, ariaLabel: 'Shop area and sub-area'})}
    ${modalActions(shop ? 'Save details' : 'Register shop', deleteAction)}`, async values => {
      const pw = String(values.get('shop-password') || '').trim();
      const saved = await write('shop', {
        id: shop?.id ?? 0,
        node: Number(values.get('shop-location')),
        name: values.get('shop-name'),
        owner: values.get('shop-owner'),
        phone: values.get('shop-phone'),
        category: values.get('shop-category'),
        acceptMinutes: Number(values.get('shop-accept-minutes') || 10),
        ...(pw ? {password: pw} : {}),
      });
      data = await api('bootstrap');
      if (pw) unlockedShopPasswords.set(saved.id, pw);
      rememberMyShop(saved.id);
      return saved.id;
    }, shop ? 'Shop details saved.' : 'Shop registered.');

  const locSelect = form.querySelector('#shop-location');
  const statusEl = form.querySelector('#shop-picker-status');
  const mapBox = form.querySelector('#shop-picker-map');
  const gpsBtn = form.querySelector('#shop-gps-match');
  form.querySelector('#modal-delete-shop')?.addEventListener('click', () => confirmDeleteShop(shop));

  async function matchCoords(lat, lng, label) {
    try {
      statusEl.textContent = 'Matching nearest sub-area via AVL Tree…';
      const nearest = await api(query('nearest-node', {lat: lat.toFixed(6), lng: lng.toFixed(6)}));
      locSelect.value = String(nearest.node.id);
      statusEl.textContent = `Auto-matched: ${nearest.node.name}, ${nearest.node.area} (${meters(nearest.meters)} away)`;
      pickerMap?.update({start: nearest.node.id, customOrigin: {lat, lng, label, area: nearest.node.area}});
    } catch (err) {
      statusEl.textContent = err.message;
    }
  }

  if (mapBox) {
    pickerMap = createMap(mapBox, data, {
      start: shop?.node ?? buyer.start ?? data.defaultNode,
      hero: true,
      onMapPick({lat, lng}) {
        matchCoords(lat, lng, 'Pinned shop spot');
      },
    });
  }

  locSelect?.addEventListener('change', () => {
    const id = Number(locSelect.value);
    if (!id && id !== 0) return;
    if (locSelect.value === '') return;
    statusEl.textContent = `Selected: ${locationLabel(id)}`;
    pickerMap?.update({start: id, customOrigin: null});
  });

  gpsBtn?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      statusEl.textContent = 'Geolocation unavailable — click anywhere on the map instead.';
      return;
    }
    gpsBtn.disabled = true;
    statusEl.textContent = 'Detecting your current GPS location…';
    navigator.geolocation.getCurrentPosition(
      pos => {
        gpsBtn.disabled = false;
        matchCoords(pos.coords.latitude, pos.coords.longitude, 'Your shop GPS');
      },
      () => {
        gpsBtn.disabled = false;
        statusEl.textContent = 'Location permission denied — tap anywhere on the map to pin your area.';
      },
      {enableHighAccuracy: true, timeout: 10000, maximumAge: 60000}
    );
  });

  const onClose = () => {
    pickerMap?.disconnect();
    pickerMap = null;
    dialog.removeEventListener('close', onClose);
  };
  dialog.addEventListener('close', onClose);
}

function confirmRemoval(shop, product) {
  modal('Remove product listing?', `<p>${safe(product.name)} will no longer appear for this shop in buyer searches.</p>
    ${modalActions('Remove listing')}`, async () => {
    await write('inventory', {shop, product: product.id}, 'DELETE');
    return shop;
  }, 'Listing removed.');
}

function openListing(row) {
  const shop = seller.shop;
  const listing = row?.listing;
  const product = row?.product;
  const remove = product ? `<button type="button" class="text-button danger" id="remove-listing">${icon('Trash2')} Remove</button>` : '';
  const catalog = data.products.map(item => `<option value="${safe(item.name)}"></option>`).join('');
  const fields = product ? `<p>${safe(product.name)} · ${safe(product.category)}</p>` :
    `${fieldInput('item-name', 'Product name', '', 'maxlength="100" list="catalog" required placeholder="Choose an item or enter a new name"')}
      <datalist id="catalog">${catalog}</datalist>
      ${fieldInput('item-category', 'Product category', '', 'maxlength="100" required placeholder="e.g. Household"')}`;
  const form = modal(product ? 'Update inventory' : 'Add a product', `${fields}
    <div class="two-fields">
      ${fieldInput('item-quantity', 'Quantity', listing?.quantity ?? '', 'type="number" min="0" max="1000000" step="1" required')}
      ${fieldInput('item-price', 'Price (Rs)', listing ? listing.price / 100 : '', 'type="number" min="0" max="1000000" step="0.01" required')}
    </div>
    <label class="check-field"><input type="checkbox" name="unconfirmed" id="unconfirmed" ${listing?.quantity === null ? 'checked' : ''}>
      Quantity unconfirmed</label>
    ${modalActions(product ? 'Save stock' : 'Add product', remove)}`, async values => {
      await write('inventory', {
        shop,
        product: product?.id ?? 0,
        name: values.get('item-name') ?? '',
        category: values.get('item-category') ?? '',
        quantity: values.has('unconfirmed') ? null : Number(values.get('item-quantity')),
        price: Math.round(Number(values.get('item-price')) * 100),
      });
      if (!product) data = await api('bootstrap');
      return shop;
    }, product ? 'Stock updated for buyers.' : 'Product added.');

  const unconfirmed = form.querySelector('#unconfirmed');
  const quantity = form.querySelector('#item-quantity');
  const toggleQuantity = () => { quantity.disabled = unconfirmed.checked; quantity.required = !unconfirmed.checked; };
  toggleQuantity();
  unconfirmed.addEventListener('change', toggleQuantity);
  form.querySelector('#remove-listing')?.addEventListener('click', () => confirmRemoval(shop, product));
  form.querySelector('#item-name')?.addEventListener('input', event => {
    const existing = data.products.find(item => normalize(item.name) === normalize(event.target.value));
    const category = form.querySelector('#item-category');
    if (existing) category.value = existing.category;
    category.readOnly = Boolean(existing);
  });
}

/* ======================== ROUTER & SHELL ======================== */

function renderHeader(role) {
  if (!headerNav.querySelector('[data-nav]')) {
    headerNav.innerHTML = [
      ['home', 'Home', 'Compass'],
      ['buyer', 'Find Stock', 'Search'],
      ['seller', 'Seller Hub', 'Store'],
    ].map(([id, label, glyph]) =>
      `<a class="nav-link" data-nav="${id}" href="#${id}">${icon(glyph)}<span>${label}</span></a>`).join('');
  }
  if (mobileTabbar && !mobileTabbar.querySelector('.nav-link')) {
    mobileTabbar.innerHTML = [
      ['home', 'Home', 'Compass'],
      ['buyer', 'Find Stock', 'Search'],
      ['seller', 'Seller Hub', 'Store'],
    ].map(([id, label, glyph]) =>
      `<a class="nav-link" data-nav="${id}" href="#${id}">${icon(glyph)}<span>${label}</span></a>`).join('');
  }
  for (const container of [headerNav, mobileTabbar]) {
    if (!container) continue;
    container.querySelectorAll('.nav-link').forEach(link => {
      const isActive = link.dataset.nav === role;
      link.classList.toggle('active', isActive);
      link.setAttribute('aria-current', isActive ? 'page' : 'false');
    });
  }
  requestAnimationFrame(() => animateNavIndicator(headerNav));

  const dark = isDarkMode();
  if (!header.querySelector('#theme-toggle')) {
    header.innerHTML = `<span class="location-pill">${icon('MapPin')} ${safe(data.neighborhood)}</span>
      <button type="button" class="header-orders-btn" id="header-orders-btn" title="Enter your pickup code to check live order status">
        ${icon('ShoppingBasket')} <span>Track Order</span> <span class="header-orders-badge" id="header-orders-badge" hidden>0</span>
      </button>
      <button type="button" class="theme-toggle" id="theme-toggle"
        aria-label="${dark ? 'Switch to light mode' : 'Switch to dark mode'}"
        title="${dark ? 'Switch to light mode' : 'Switch to dark mode'}">
        ${icon(dark ? 'Sun' : 'Moon')}
      </button>`;
    document.querySelector('#header-orders-btn').addEventListener('click', openMyOrdersModal);
    document.querySelector('#theme-toggle').addEventListener('click', toggleTheme);
  }
  const trackBtn = document.querySelector('#header-orders-btn');
  if (trackBtn) trackBtn.hidden = role === 'seller';
  updateHeaderOrdersBadge();
}

function renderRoute(focus = false) {
  if (!data) return;
  ++navigation;
  cleanupMotion();
  clearInterval(placeholderTimer);
  clearInterval(orderCountdownTimer);
  cleanupFullscreen?.();
  cleanupFullscreen = null;
  activeMap?.disconnect();
  activeMap = null;
  activePage3D?.dispose?.();
  activePage3D = null;
  areas3D?.dispose?.();
  areas3D = null;
  cleanupScroll3D?.();
  cleanupScroll3D = null;
  if (dialog.open) dialog.close();
  toast.hidden = true;

  const hash = location.hash.slice(1);
  const role = ['buyer', 'seller'].includes(hash) ? hash : 'home';
  document.title = role === 'buyer'
    ? 'Find Nearby Stock — NearStock Lahore'
    : role === 'seller'
      ? 'Seller Hub — NearStock Lahore'
      : 'NearStock Lahore — Find Live Stock at Nearby Neighborhood Shops';
  document.body.classList.toggle('is-buyer-view', role === 'buyer');
  renderHeader(role);
  animatePageEnter(app);

  if (role === 'buyer') {
    renderBuyer(navigation);
  } else if (role === 'seller') {
    if (seller.shop) {
      app.innerHTML = '<div class="container"><p class="loading" role="status">Loading shop inventory…</p></div>';
      loadSeller(seller.shop, navigation);
    } else {
      renderSellerLobby();
    }
  } else {
    renderHome(navigation);
  }

  if (focus) app.focus({preventScroll: true});
  window.scrollTo(0, 0);
}

window.addEventListener('resize', () => animateNavIndicator(headerNav, true));

document.querySelectorAll('[data-icon]').forEach(element => { element.innerHTML = icon(element.dataset.icon); });
window.addEventListener('hashchange', () => renderRoute(true));

function autoDetectCurrentLocation() {
  if (!navigator.geolocation || buyer.customOrigin) return;
  navigator.geolocation.getCurrentPosition(
    async position => {
      try {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const nearest = await api(query('nearest-node', {lat: lat.toFixed(6), lng: lng.toFixed(6)}));
        // Only silently adopt live GPS on page boot if user is inside Lahore coverage (<= 25 km)
        if (nearest.meters > 25000) return;
        buyer.start = nearest.node.id;
        buyer.customOrigin = {
          lat,
          lng,
          label: 'Your location',
          area: nearest.node.area,
          snapMeters: nearest.meters,
          outsideCoverage: false,
        };
        const startSelect = document.querySelector('#start');
        if (startSelect) startSelect.value = String(nearest.node.id);
        const heroNote = document.querySelector('#hero-map-note');
        if (heroNote) heroNote.textContent = `${nearest.node.area} · Your location · ${data?.tomtomMaps ? 'Live HD Map' : 'Live Map'}`;
        if (activeMap) {
          activeMap.update({start: buyer.start, customOrigin: buyer.customOrigin});
        }
        const buyerInput = document.querySelector('#product');
        if (buyerInput && buyerInput.value.trim()) {
          document.querySelector('#buyer-search')?.requestSubmit?.();
        }
      } catch {}
    },
    () => {},
    {enableHighAccuracy: true, timeout: 10000, maximumAge: 60000}
  );
}

function maybeShowRoleGate() {
  const hash = location.hash.slice(1);
  if (hash === 'buyer' || hash === 'seller') return;
  if (document.querySelector('#role-gate')) return;

  const areaCount = new Set((data?.nodes || []).map(n => n.area).filter(Boolean)).size || 34;
  const shopCount = data?.shops?.length || 102;
  const gate = document.createElement('div');
  gate.id = 'role-gate';
  gate.className = 'role-gate-backdrop';
  gate.setAttribute('role', 'dialog');
  gate.setAttribute('aria-modal', 'true');
  gate.setAttribute('aria-labelledby', 'role-gate-title');
  gate.innerHTML = `
    <div class="role-gate-3d-stage" id="role-gate-3d" aria-hidden="true"></div>
    <div class="role-gate-shell">
      <div class="role-gate-hero-spacer" aria-hidden="true">
        <span class="role-gate-live-pill"><span class="eyebrow-dot"></span> NearStock 3D · ${areaCount} Lahore Areas · ${shopCount}+ Live Shops</span>
      </div>
      <div class="role-gate-card">
        <button type="button" class="icon-button role-gate-close" data-gate-pick="home" aria-label="Close role selector">${icon('X')}</button>
        <div class="role-gate-head">
          <h2 id="role-gate-title">Welcome to NearStock Lahore</h2>
          <p>Choose your experience to enter — live stock within 500 m, real road routing &amp; AI shopping assistant.</p>
        </div>
        <div class="role-gate-grid">
          <button type="button" class="role-gate-option buyer" data-gate-pick="buyer" data-mood="buyer">
            ${tile('ShoppingBasket')}
            <div class="role-gate-copy">
              <strong>I'm a Buyer</strong>
              <span>Search 214+ essentials, compare live PKR prices at ${shopCount}+ shops within 500 m, and navigate with Google Maps.</span>
            </div>
            <span class="role-gate-cta">Find nearby stock ${icon('ArrowRight')}</span>
          </button>
          <button type="button" class="role-gate-option seller" data-gate-pick="seller" data-mood="seller">
            ${tile('Store')}
            <div class="role-gate-copy">
              <strong>I'm a Seller</strong>
              <span>Register your neighborhood store, pin your exact street location, and manage live pickup orders &amp; stock.</span>
            </div>
            <span class="role-gate-cta">Open Seller Hub ${icon('ArrowRight')}</span>
          </button>
        </div>
        <div class="role-gate-foot">
          <button type="button" class="role-gate-explore" data-gate-pick="home">Explore Home page first ${icon('ArrowRight')}</button>
        </div>
      </div>
    </div>`;

  let welcome3D = null;
  let closed = false;
  const closeGate = choice => {
    if (closed) return;
    closed = true;
    try { sessionStorage.setItem('nearstock-role-chosen', choice); } catch {}
    document.documentElement.classList.remove('entry-gate-pending');
    requestAnimationFrame(() => window.ScrollTrigger?.refresh?.());
    welcome3D?.warpOut?.();
    gate.classList.add('is-closing');
    setTimeout(() => {
      welcome3D?.dispose?.();
      welcome3D = null;
      gate.remove();
    }, 340);
    document.removeEventListener('keydown', onKey);
    if (choice === 'buyer') location.hash = '#buyer';
    else if (choice === 'seller') location.hash = '#seller';
  };
  const onKey = event => {
    if (event.key === 'Escape') closeGate('home');
  };
  let dragStartX = 0;
  let draggedSky = false;
  gate.addEventListener('pointerdown', event => {
    dragStartX = event.clientX;
    draggedSky = false;
  }, { passive: true });
  gate.addEventListener('pointermove', event => {
    if (Math.abs(event.clientX - dragStartX) > 6) draggedSky = true;
  }, { passive: true });
  gate.addEventListener('click', event => {
    if (event.target === gate || event.target.classList.contains('role-gate-shell')
        || event.target.classList.contains('role-gate-hero-spacer')) {
      if (draggedSky) return;
      closeGate('home');
      return;
    }
    const pick = event.target.closest('[data-gate-pick]');
    if (pick) closeGate(pick.dataset.gatePick);
  });
  gate.querySelectorAll('[data-mood]').forEach(btn => {
    btn.addEventListener('pointerenter', () => welcome3D?.setMood?.(btn.dataset.mood));
    btn.addEventListener('pointerleave', () => welcome3D?.setMood?.('idle'));
    btn.addEventListener('focus', () => welcome3D?.setMood?.(btn.dataset.mood));
    btn.addEventListener('blur', () => welcome3D?.setMood?.('idle'));
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(gate);
  welcome3D = mountWelcomeShowcase3D(gate.querySelector('#role-gate-3d'));
}

async function startApp() {
  const params = new URLSearchParams(location.search);
  const areaParam = params.get('area');
  const qParam = params.get('q');
  // Show 3D Welcome Entry Gate immediately on frame 0 before bootstrap network fetch
  if (!areaParam && !qParam) maybeShowRoleGate();
  else document.documentElement.classList.remove('entry-gate-pending');

  try {
    data = await api('bootstrap');
    buyer.start = data.defaultNode;
    // Update live counts inside the already-visible 3D Welcome Entry Gate
    const livePill = document.querySelector('.role-gate-live-pill');
    if (livePill) {
      const areaCount = new Set((data?.nodes || []).map(n => n.area).filter(Boolean)).size || 34;
      const shopCount = data?.shops?.length || 102;
      livePill.innerHTML = `<span class="eyebrow-dot"></span> NearStock 3D · ${areaCount} Lahore Areas · ${shopCount}+ Live Shops`;
    }
    if (areaParam) {
      const target = normalize(areaParam);
      const matchedNode = data.nodes.find(n => normalize(n.area) === target)
        || data.nodes.find(n => normalize(n.name).includes(target));
      if (matchedNode) buyer.start = matchedNode.id;
    }
    if (qParam && qParam.trim()) {
      buyer.term = qParam.trim();
      buyer.product = null;
      if (!location.hash || location.hash === '#home') location.hash = '#buyer';
    }
    document.querySelector('#footer-area').textContent = `${data.neighborhood} · ${data.shops.length} local shops`;
    if (!ambient3D) ambient3D = initAmbient3D(document.querySelector('.ambient-bg'));
    renderRoute();
    initAiAssistant({
      getContext() {
        const hash = location.hash.slice(1);
        const role = hash === 'seller' ? 'seller' : 'buyer';
        const curNode = locationNode(buyer.start);
        return {
          role,
          startNode: buyer.start,
          area: buyer.customOrigin?.area || curNode?.area || data.neighborhood,
          sellerShopId: seller.shop || null,
          sellerShopName: seller.data?.shop?.name || '',
        };
      },
      buildMapsUrl(card) {
        const dest = locationNode(card.shopNode);
        return dest ? googleMapsDirectionsUrl(currentOriginFor(buyer.start), dest, card.shopName) : '';
      },
      onShowOnMap(card) {
        const prod = data.products.find(p => p.id === card.productId);
        if (prod) {
          buyer.product = prod;
          buyer.term = prod.name;
        }
        buyer.customOrigin = null;
        if (Number.isFinite(Number(card.shopNode))) {
          const areaNode = data.nodes.find(n => n.area === card.area) || locationNode(card.shopNode);
          if (areaNode) buyer.start = areaNode.id;
        }
        if (location.hash === '#buyer') renderRoute();
        else location.hash = '#buyer';
      },
      onReserveCard(card) {
        const shop = data.shops.find(s => s.id === card.shopId);
        const prod = data.products.find(p => p.id === card.productId);
        if (!shop || !prod) return;
        const syntheticMatch = {
          shop,
          listing: { product: prod.id, shop: shop.id, price: card.price, quantity: card.quantity, updated: '' },
          distance: card.distance || 0,
        };
        openPurchaseModal(syntheticMatch, prod, buyer.start);
      },
    });
    if (!areaParam) autoDetectCurrentLocation();
  } catch (error) {
    document.documentElement.classList.remove('entry-gate-pending');
    // Keep pre-rendered landing content visible instead of wiping the page with an error (avoids Soft 404).
    const hash = location.hash.slice(1);
    if (hash === 'buyer' || hash === 'seller') {
      app.innerHTML = `<div class="container"><p class="loading error">NearStock could not load the neighborhood. ${safe(error.message)}</p></div>`;
    } else {
      notify(`Could not refresh live shop data: ${error.message}`);
    }
  }
}
startApp();
