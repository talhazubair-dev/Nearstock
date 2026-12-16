// GSAP + ScrollTrigger Motion Engine for NearStock (graceful fallback if offline)

let registered = false;

function getGsap() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return null;
  const g = window.gsap;
  if (!g) return null;
  if (!registered && window.ScrollTrigger) {
    g.registerPlugin(window.ScrollTrigger);
    registered = true;
  }
  return g;
}

export function cleanupMotion() {
  if (window.ScrollTrigger) {
    window.ScrollTrigger.getAll().forEach(trigger => trigger.kill());
  }
}

export function animateNavIndicator(navEl, immediate = false) {
  if (!navEl) return;
  const active = navEl.querySelector('.nav-link.active');
  let slider = navEl.querySelector('.nav-slider');
  if (!slider) {
    slider = document.createElement('span');
    slider.className = 'nav-slider';
    slider.setAttribute('aria-hidden', 'true');
    navEl.prepend(slider);
  }
  if (!active) return;
  const navRect = navEl.getBoundingClientRect();
  const actRect = active.getBoundingClientRect();
  const x = actRect.left - navRect.left;
  const w = actRect.width;

  const g = getGsap();
  if (g && !immediate && slider.dataset.ready === '1') {
    g.to(slider, {x, width: w, duration: 0.36, ease: 'power3.out', overwrite: 'auto'});
  } else {
    slider.style.transform = `translateX(${x}px)`;
    slider.style.width = `${w}px`;
  }
  slider.dataset.ready = '1';
}

export function animatePageEnter(element) {
  const g = getGsap();
  if (!g || !element) return;
  g.fromTo(element,
    {opacity: 0, y: 12},
    {opacity: 1, y: 0, duration: 0.42, ease: 'power3.out', clearProps: 'transform,opacity'});
}

function animateCounter(el) {
  const g = getGsap();
  const target = Number(el.dataset.count);
  if (!Number.isFinite(target)) return;
  const prefix = el.dataset.prefix || '';
  const suffix = el.dataset.suffix || '';
  const format = el.dataset.format || 'int';
  const renderVal = val => {
    const rounded = Math.round(val);
    const numStr = format === 'currency'
      ? new Intl.NumberFormat('en-PK').format(rounded)
      : String(rounded);
    el.innerHTML = `${prefix}${numStr}${suffix ? `<span>${suffix}</span>` : ''}`;
  };
  if (!g) { renderVal(target); return; }
  const obj = {val: 0};
  g.to(obj, {
    val: target,
    duration: 1.05,
    ease: 'power2.out',
    onUpdate: () => renderVal(obj.val),
  });
}

function bindSubtleTilt(cards) {
  const g = getGsap();
  if (!g || window.matchMedia?.('(pointer: coarse)').matches) return;
  cards.forEach(card => {
    const rx = g.quickTo(card, 'rotationX', {duration: 0.32, ease: 'power2.out'});
    const ry = g.quickTo(card, 'rotationY', {duration: 0.32, ease: 'power2.out'});
    card.style.transformPerspective = '900px';
    card.addEventListener('pointermove', event => {
      const rect = card.getBoundingClientRect();
      const px = (event.clientX - rect.left) / rect.width - 0.5;
      const py = (event.clientY - rect.top) / rect.height - 0.5;
      rx(-py * 5);
      ry(px * 6);
    });
    card.addEventListener('pointerleave', () => {
      rx(0);
      ry(0);
    });
  });
}

export function animateHomeScroll(root) {
  const g = getGsap();
  if (!g || !root) return;

  // 1. Hero entrance choreography
  const tl = g.timeline({defaults: {ease: 'power3.out'}});
  const heroItems = root.querySelectorAll('.hero .eyebrow, .hero .line-inner, .hero-lead, .home-search, .home-picks');
  if (heroItems.length) {
    tl.from(heroItems, {y: 24, opacity: 0, duration: 0.62, stagger: 0.07, clearProps: 'transform,opacity'});
  }
  const heroMap = root.querySelector('.hero-map');
  if (heroMap) {
    tl.from(heroMap, {y: 28, opacity: 0, scale: 0.97, duration: 0.72, clearProps: 'transform,opacity'}, '-=0.45');
  }

  // 2. Scroll-triggered Metrics Strip + live number count-ups
  const metrics = root.querySelectorAll('.metric-card');
  if (metrics.length && window.ScrollTrigger) {
    g.fromTo(metrics,
      {y: 22, opacity: 0, scale: 0.97},
      {
        y: 0, opacity: 1, scale: 1, duration: 0.52, stagger: 0.06, ease: 'power3.out',
        overwrite: 'auto', clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: root.querySelector('.metrics-strip'),
          start: 'top 94%',
          once: true,
          onEnter: () => root.querySelectorAll('.metric-value[data-count]').forEach(animateCounter),
        },
      });
  }

  // 3. Scroll-triggered section headers
  root.querySelectorAll('.reveal-section').forEach(section => {
    const head = section.querySelector('.section-head');
    if (head && window.ScrollTrigger) {
      g.fromTo(head,
        {y: 16, opacity: 0},
        {
          y: 0, opacity: 1, duration: 0.44, ease: 'power3.out',
          overwrite: 'auto', clearProps: 'transform,opacity',
          scrollTrigger: {trigger: section, start: 'top 96%', once: true},
        });
    }
  });

  // 4. Scroll-triggered Category Cards batch wave
  const cats = root.querySelectorAll('.category-card, .area-card');
  if (cats.length && window.ScrollTrigger) {
    g.set(cats, {y: 16, opacity: 0});
    window.ScrollTrigger.batch(cats, {
      start: 'top 98%',
      once: true,
      onEnter: batch => g.to(batch, {
        y: 0, opacity: 1, duration: 0.42, stagger: 0.04, ease: 'power3.out',
        overwrite: 'auto', clearProps: 'transform,opacity',
      }),
      onEnterBack: batch => g.to(batch, {
        y: 0, opacity: 1, duration: 0.34, overwrite: 'auto', clearProps: 'transform,opacity',
      }),
    });
    setTimeout(() => window.ScrollTrigger?.refresh(), 420);
  }

  // 5. Scroll-triggered Role Bento Cards (no conflicting quickTo tilt so cards never freeze offset)
  const roles = root.querySelectorAll('.role-card');
  if (roles.length && window.ScrollTrigger) {
    g.fromTo(roles,
      {y: 22, opacity: 0},
      {
        y: 0, opacity: 1, duration: 0.5, stagger: 0.08, ease: 'power3.out',
        overwrite: 'auto', clearProps: 'transform,opacity',
        scrollTrigger: {trigger: root.querySelector('.roles-grid'), start: 'top 94%', once: true},
      });
  }

  // 6. Scroll-triggered How-It-Works 3-Step Strip
  const steps = root.querySelectorAll('.step-card');
  if (steps.length && window.ScrollTrigger) {
    g.fromTo(steps,
      {y: 22, opacity: 0},
      {
        y: 0, opacity: 1, duration: 0.5, stagger: 0.08, ease: 'power3.out',
        overwrite: 'auto', clearProps: 'transform,opacity',
        scrollTrigger: {trigger: root.querySelector('.steps-grid'), start: 'top 94%', once: true},
      });
  }

  if (window.ScrollTrigger) window.ScrollTrigger.refresh();
}

export function animateBuyerEnter(root) {
  const g = getGsap();
  if (!g || !root) return;
  const dock = root.querySelector('.buyer-dock');
  const chips = root.querySelectorAll('.map-toolbar .map-chip');
  const controls = root.querySelector('.map-controls');
  if (dock && !dock.classList.contains('collapsed')) {
    g.from(dock, {x: -26, opacity: 0, duration: 0.48, ease: 'power3.out', clearProps: 'transform,opacity'});
  }
  if (chips.length) {
    g.from(chips, {y: -12, opacity: 0, duration: 0.42, stagger: 0.05, ease: 'power3.out', clearProps: 'transform,opacity'});
  }
  if (controls) {
    g.from(controls, {y: 14, opacity: 0, duration: 0.44, delay: 0.15, ease: 'power3.out', clearProps: 'transform,opacity'});
  }
}

export function animateSellerScroll(root) {
  const g = getGsap();
  if (!g || !root) return;

  // 1. Hero Shop Command Banner
  const hero = root.querySelector('.seller-hero');
  if (hero) {
    g.from(hero, {y: 22, opacity: 0, duration: 0.55, ease: 'power3.out', clearProps: 'transform,opacity'});
  }

  // 2. KPI Bento Strip + animated number count-ups + radial stock health ring
  const kpis = root.querySelectorAll('.seller-kpi');
  if (kpis.length) {
    g.fromTo(kpis,
      {y: 20, opacity: 0, scale: 0.97},
      {
        y: 0, opacity: 1, scale: 1, duration: 0.48, stagger: 0.06, delay: 0.06, ease: 'power3.out',
        overwrite: 'auto', clearProps: 'transform,opacity',
      });
    root.querySelectorAll('.kpi-num[data-count]').forEach(animateCounter);
  }

  const ring = root.querySelector('.health-ring-fill');
  if (ring) {
    const targetOffset = Number(ring.dataset.offset);
    const total = Number(ring.dataset.total);
    if (Number.isFinite(targetOffset) && Number.isFinite(total)) {
      g.fromTo(ring,
        {strokeDashoffset: total},
        {strokeDashoffset: targetOffset, duration: 1.0, delay: 0.2, ease: 'power3.out'});
    }
  }

  // 3. Category Breakdown bars animate horizontally on scroll
  const catBars = root.querySelectorAll('.cat-bar-fill');
  if (catBars.length && window.ScrollTrigger) {
    g.from(catBars, {
      scaleX: 0, transformOrigin: 'left center', duration: 0.75, stagger: 0.06, ease: 'power3.out',
      scrollTrigger: {trigger: root.querySelector('.seller-breakdown'), start: 'top 88%', once: true},
    });
  }

  // 4. Inventory panel header reveal
  const invPanel = root.querySelector('.inventory-studio');
  if (invPanel && window.ScrollTrigger) {
    g.from(invPanel, {
      y: 24, opacity: 0, duration: 0.52, ease: 'power3.out', clearProps: 'transform,opacity',
      scrollTrigger: {trigger: invPanel, start: 'top 90%', once: true},
    });
  }

  animateSellerItems(root);
  if (window.ScrollTrigger) window.ScrollTrigger.refresh();
}

export function animateSellerItems(root) {
  const g = getGsap();
  if (!g || !root || !window.ScrollTrigger) return;
  const items = root.querySelectorAll('.inv-card, .seller-table tbody tr');
  if (!items.length) return;
  g.set(items, {y: 10, opacity: 0});
  window.ScrollTrigger.batch(items, {
    start: 'top 97%',
    once: true,
    onEnter: batch => g.to(batch, {
      y: 0, opacity: 1, duration: 0.3, stagger: 0.02, ease: 'power2.out',
      overwrite: 'auto', clearProps: 'transform,opacity',
    }),
  });
}
