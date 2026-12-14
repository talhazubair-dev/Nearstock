import { icon } from './icons.js';
import { createAiOrb } from './ai-orb.js';

const safe = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

function formatMarkdownLight(text) {
  return safe(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\n/g, '<br>');
}

const reducedMotion = () =>
  Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

export function initAiAssistant({ getContext, onShowOnMap, onReserveCard, buildMapsUrl }) {
  if (document.querySelector('#ai-fab')) return;

  const fab = document.createElement('button');
  fab.id = 'ai-fab';
  fab.type = 'button';
  fab.className = 'ai-fab';
  fab.setAttribute('aria-label', 'Open NearStock AI Assistant');
  fab.innerHTML = `<span class="ai-fab-aura" aria-hidden="true"></span>
    <span class="ai-fab-orb" id="ai-fab-orb"></span>
    <span class="ai-fab-label"><strong>Ask NearStock AI</strong><small>Live 3D Assistant</small></span>`;

  const drawer = document.createElement('aside');
  drawer.id = 'ai-drawer';
  drawer.className = 'ai-drawer';
  drawer.setAttribute('aria-label', 'NearStock AI Shopping Assistant');
  drawer.hidden = true;
  drawer.innerHTML = `
    <div class="ai-drawer-head" id="ai-drawer-head">
      <div class="ai-head-left">
        <div class="ai-hero-orb" id="ai-hero-orb"></div>
        <div class="ai-head-copy">
          <div class="ai-head-title-row">
            <h2>NearStock AI</h2>
          </div>
          <p id="ai-context-line">Live Lahore stock &amp; smart shop finder</p>
        </div>
      </div>
      <div class="ai-head-actions">
        <button type="button" class="icon-button" id="ai-reset-btn" title="New conversation" aria-label="New conversation">${icon('RefreshCw')}</button>
        <button type="button" class="icon-button" id="ai-close-btn" title="Close assistant" aria-label="Close assistant">${icon('X')}</button>
      </div>
    </div>
    <div class="ai-messages" id="ai-messages" aria-live="polite"></div>
    <div class="ai-prompts" id="ai-prompts"></div>
    <form class="ai-composer" id="ai-composer">
      <input id="ai-input" type="text" maxlength="600" autocomplete="off"
        placeholder="Ask for any item, recipe, budget, or shop…" aria-label="Message NearStock AI">
      <button type="button" class="icon-button ai-mic-btn" id="ai-mic-btn" title="Speak with voice" aria-label="Voice input" hidden>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>
      </button>
      <button type="submit" class="primary ai-send-btn" id="ai-send-btn" aria-label="Send message">${icon('ArrowRight')}</button>
    </form>`;

  const backdrop = document.createElement('div');
  backdrop.id = 'ai-backdrop';
  backdrop.className = 'ai-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.hidden = true;

  document.body.appendChild(fab);
  document.body.appendChild(backdrop);
  document.body.appendChild(drawer);

  const fabOrb = createAiOrb(fab.querySelector('#ai-fab-orb'), { size: 40, detail: 4, particles: 44 });
  let heroOrbInstance = null;
  const heroOrb = {
    setActive(on) {
      if (on && !heroOrbInstance) {
        heroOrbInstance = createAiOrb(drawer.querySelector('#ai-hero-orb'), { size: 62, detail: 5, particles: 84 });
      }
      heroOrbInstance?.setActive(on);
    },
    setMode(m) { heroOrbInstance?.setMode(m); },
    setPointer(x, y) { heroOrbInstance?.setPointer(x, y); },
    pulse() { heroOrbInstance?.pulse(); },
  };

  const headEl = drawer.querySelector('#ai-drawer-head');
  const messagesEl = drawer.querySelector('#ai-messages');
  const promptsEl = drawer.querySelector('#ai-prompts');
  const form = drawer.querySelector('#ai-composer');
  const input = drawer.querySelector('#ai-input');
  const sendBtn = drawer.querySelector('#ai-send-btn');
  const micBtn = drawer.querySelector('#ai-mic-btn');
  const contextLine = drawer.querySelector('#ai-context-line');

  const history = [];
  let isOpen = false;
  let busy = false;
  let thinkingStatusTimer = null;
  let lockedScrollY = 0;
  let scrollLocked = false;
  const cardRegistry = new Map();
  let cardSeq = 0;

  function lockPageScroll() {
    if (scrollLocked) return;
    lockedScrollY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    scrollLocked = true;
    document.documentElement.classList.add('ai-drawer-open');
    document.body.classList.add('ai-drawer-open');
    document.body.style.position = 'fixed';
    document.body.style.top = `-${lockedScrollY}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';
    document.body.style.overflow = 'hidden';
  }

  function unlockPageScroll() {
    if (!scrollLocked) return;
    const restoreY = lockedScrollY;
    scrollLocked = false;
    document.documentElement.classList.remove('ai-drawer-open');
    document.body.classList.remove('ai-drawer-open');
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.left = '';
    document.body.style.right = '';
    document.body.style.width = '';
    document.body.style.overflow = '';
    const prevBehavior = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(0, restoreY);
    document.documentElement.style.scrollBehavior = prevBehavior;
  }

  // Strict iOS/Android/Desktop scroll containment inside the AI drawer
  let touchStartX = 0;
  let touchStartY = 0;
  drawer.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) return;
    touchStartX = event.touches[0].clientX;
    touchStartY = event.touches[0].clientY;
  }, { passive: true });

  drawer.addEventListener('touchmove', event => {
    if (!isOpen || event.touches.length !== 1) return;
    const dx = event.touches[0].clientX - touchStartX;
    const dy = event.touches[0].clientY - touchStartY;

    const inPrompts = Boolean(event.target.closest?.('#ai-prompts'));
    if (inPrompts && promptsEl.scrollWidth > promptsEl.clientWidth + 1 && Math.abs(dx) > Math.abs(dy)) {
      const atLeft = promptsEl.scrollLeft <= 0;
      const atRight = promptsEl.scrollLeft + promptsEl.clientWidth >= promptsEl.scrollWidth - 1;
      if ((dx > 0 && atLeft) || (dx < 0 && atRight)) event.preventDefault();
      return;
    }

    const inMessages = Boolean(event.target.closest?.('#ai-messages'));
    if (inMessages) {
      const canScrollY = messagesEl.scrollHeight > messagesEl.clientHeight + 1;
      if (!canScrollY) {
        event.preventDefault();
        return;
      }
      const atTop = messagesEl.scrollTop <= 0;
      const atBottom = messagesEl.scrollTop + messagesEl.clientHeight >= messagesEl.scrollHeight - 1;
      if ((dy > 0 && atTop) || (dy < 0 && atBottom)) {
        event.preventDefault();
      }
      return;
    }

    // Header, composer, or non-scrollable padding — never bleed scroll to background page
    event.preventDefault();
  }, { passive: false });

  drawer.addEventListener('wheel', event => {
    if (!isOpen) return;
    const inPrompts = Boolean(event.target.closest?.('#ai-prompts'));
    if (inPrompts && promptsEl.scrollWidth > promptsEl.clientWidth + 1 && Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      return;
    }
    const inMessages = Boolean(event.target.closest?.('#ai-messages'));
    if (inMessages && messagesEl.scrollHeight > messagesEl.clientHeight + 1) {
      const atTop = messagesEl.scrollTop <= 0;
      const atBottom = messagesEl.scrollTop + messagesEl.clientHeight >= messagesEl.scrollHeight - 1;
      if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) {
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
  }, { passive: false });

  backdrop.addEventListener('touchmove', event => {
    if (isOpen) event.preventDefault();
  }, { passive: false });
  backdrop.addEventListener('wheel', event => {
    if (isOpen) event.preventDefault();
  }, { passive: false });
  backdrop.addEventListener('click', () => setOpen(false));

  // Interactive 3D parallax + frosted specular spotlight tracking on drawer header
  headEl.addEventListener('pointermove', event => {
    const r = headEl.getBoundingClientRect();
    const rx = (event.clientX - r.left) / r.width;
    const ry = (event.clientY - r.top) / r.height;
    headEl.style.setProperty('--mx', `${(rx * 100).toFixed(1)}%`);
    headEl.style.setProperty('--my', `${(ry * 100).toFixed(1)}%`);
    heroOrb.setPointer(rx * 2 - 1, ry * 2 - 1);
  });
  headEl.addEventListener('pointerleave', () => heroOrb.setPointer(0, 0));

  function bindSpotlight(container) {
    container.querySelectorAll('.ai-shop-card, .ai-basket-card').forEach(card => {
      card.addEventListener('pointermove', e => {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
        card.style.setProperty('--my', `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
      }, { passive: true });
    });
  }

  function renderStarterPrompts() {
    const ctx = getContext();
    const area = ctx.area || 'Lahore';
    contextLine.textContent = ctx.role === 'seller' && ctx.sellerShopName
      ? `Seller Co-Pilot · ${ctx.sellerShopName}`
      : `Buyer Concierge · ${area}`;

    const chips = ctx.role === 'seller'
      ? [
          'What items should I restock?',
          'Compare my prices nearby',
          'Show my pending pickup orders',
        ]
      : [
          `Cheapest milk, bread & eggs in ${area}`,
          `Make chicken karahi under Rs 2000`,
          `I have a fever — fastest medicine`,
          `Best shop for AA batteries nearby`,
        ];
    promptsEl.innerHTML = chips.map(q =>
      `<button type="button" class="ai-prompt-chip" data-ai-prompt="${safe(q)}">${safe(q)}</button>`).join('');
    promptsEl.querySelectorAll('[data-ai-prompt]').forEach(btn => btn.addEventListener('click', () => {
      sendMessage(btn.dataset.aiPrompt);
    }));
    if (window.gsap && !reducedMotion()) {
      window.gsap.fromTo(promptsEl.querySelectorAll('.ai-prompt-chip'),
        { y: 10, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.34, stagger: 0.045, ease: 'power3.out', clearProps: 'transform,opacity' });
    }
  }

  function renderWelcome() {
    const ctx = getContext();
    const area = ctx.area || 'Lahore';
    messagesEl.innerHTML = '';
    appendBubble('assistant', ctx.role === 'seller'
      ? `Hi! I'm your **NearStock Seller Co-Pilot**. Ask me which items are out of stock, how your prices compare in **${area}**, or check pending pickup orders.`
      : `Hi! I'm **NearStock AI** for **${area}**. Ask me anything in English or Urdu — a product, recipe, budget, or pickup code — and I'll find the best live shop for you.`, {}, false);
  }

  function renderBasketHtml(plan) {
    if (!plan || !plan.oneStop) return '';
    const hasSplitSavings = plan.split && plan.split.savingsPaisa > 0;
    return `<div class="ai-basket-card ai-reveal-card">
      <div class="ai-basket-head">
        <span>Smart Basket · ${safe(plan.area)}</span>
        <strong>${plan.oneStop.matchedCount}/${plan.oneStop.requestedCount} items ready</strong>
      </div>
      <div class="ai-basket-grid">
        <div class="ai-basket-col best">
          <small>Best 1-Stop Shop</small>
          <strong>${safe(plan.oneStop.shopName)}</strong>
          <div class="ai-basket-price">${safe(plan.oneStop.totalText)}</div>
          <span>${safe(plan.oneStop.distanceText)} · ${plan.oneStop.acceptMinutes}m accept</span>
        </div>
        ${hasSplitSavings ? `<div class="ai-basket-col split">
          <small>Cheapest Split (${plan.split.shopCount} shops)</small>
          <strong>Save ${safe(plan.split.savingsText)}</strong>
          <div class="ai-basket-price">${safe(plan.split.totalText)}</div>
          <span>Lowest price per item</span>
        </div>` : ''}
      </div>
    </div>`;
  }

  function renderShopCardsHtml(cards) {
    if (!Array.isArray(cards) || !cards.length) return '';
    return `<div class="ai-cards-stack">${cards.map(card => {
      const id = `c${++cardSeq}`;
      cardRegistry.set(id, card);
      const mapsUrl = buildMapsUrl?.(card) || '';
      return `<div class="ai-shop-card ai-reveal-card">
        <div class="ai-shop-top">
          <div>
            <strong>${safe(card.shopName)}</strong>
            <small>${safe(card.productName)} · ${safe(card.address || card.area)}</small>
          </div>
          <span class="ai-shop-price">${safe(card.priceText)}</span>
        </div>
        <div class="ai-shop-meta">
          <span class="badge in">${card.quantity} in stock</span>
          <span>${safe(card.distanceText)}</span>
          <span>${card.acceptMinutes}m accept</span>
        </div>
        <div class="ai-shop-actions">
          <button type="button" class="buy-pill-btn" data-ai-reserve="${id}">${icon('ShoppingBasket')} Reserve</button>
          <button type="button" class="mini-pill" data-ai-map="${id}">${icon('MapPin')} Show on map</button>
          ${mapsUrl ? `<a class="mini-pill" href="${safe(mapsUrl)}" target="_blank" rel="noopener noreferrer">${icon('ExternalLink')} Maps</a>` : ''}
        </div>
      </div>`;
    }).join('')}</div>`;
  }

  function renderOrderCardHtml(order) {
    if (!order) return '';
    const statusLabel = order.status === 'accepted' ? 'Accepted — Ready for pickup'
      : order.status === 'picked_up' ? 'Completed — Picked up'
      : order.status === 'cancelled' ? 'Cancelled by seller'
      : order.status === 'expired' ? 'Expired — Not accepted in time'
      : 'Waiting for seller to accept';
    const cls = order.status === 'accepted' || order.status === 'picked_up' ? 'in'
      : (order.status === 'cancelled' || order.status === 'expired') ? 'out' : 'low';
    return `<div class="ai-order-card ai-reveal-card">
      <div class="ai-shop-top">
        <span class="order-code">${safe(order.code)}</span>
        <span class="badge ${cls}">${safe(statusLabel)}</span>
      </div>
      <small>${safe(order.productName)} × ${order.quantity} · ${safe(order.shopName)}</small>
    </div>`;
  }

  function revealCards(wrap, extras) {
    const cardsHtml = `${renderBasketHtml(extras.basketPlan)}${renderOrderCardHtml(extras.orderStatus)}${renderShopCardsHtml(extras.cards)}`;
    if (!cardsHtml) return;
    const extrasBox = document.createElement('div');
    extrasBox.className = 'ai-extras-box';
    extrasBox.innerHTML = cardsHtml;
    wrap.appendChild(extrasBox);

    extrasBox.querySelectorAll('[data-ai-reserve]').forEach(btn => btn.addEventListener('click', () => {
      const card = cardRegistry.get(btn.dataset.aiReserve);
      if (card) {
        setOpen(false);
        onReserveCard?.(card);
      }
    }));
    extrasBox.querySelectorAll('[data-ai-map]').forEach(btn => btn.addEventListener('click', () => {
      const card = cardRegistry.get(btn.dataset.aiMap);
      if (card) {
        setOpen(false);
        onShowOnMap?.(card);
      }
    }));
    bindSpotlight(extrasBox);

    const cards = extrasBox.querySelectorAll('.ai-reveal-card');
    if (window.gsap && !reducedMotion() && cards.length) {
      window.gsap.fromTo(cards,
        { y: 16, opacity: 0, scale: 0.96 },
        { y: 0, opacity: 1, scale: 1, duration: 0.44, stagger: 0.08, ease: 'power3.out', clearProps: 'transform,opacity' });
    }
    messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' });
  }

  function appendBubble(role, text, extras = {}, stream = false) {
    const wrap = document.createElement('div');
    wrap.className = `ai-msg ${role}`;
    const bubble = document.createElement('div');
    bubble.className = 'ai-bubble';
    bubble.setAttribute('dir', 'auto');
    wrap.appendChild(bubble);
    messagesEl.appendChild(wrap);

    if (window.gsap && !reducedMotion()) {
      window.gsap.fromTo(wrap,
        { y: 14, opacity: 0, scale: 0.97 },
        { y: 0, opacity: 1, scale: 1, duration: 0.32, ease: 'power3.out', clearProps: 'transform,opacity' });
    }

    if (role === 'assistant' && stream && !reducedMotion() && text.length > 18) {
      const words = text.split(/(\s+)/);
      const step = Math.max(1, Math.ceil(words.length / 32));
      let idx = 0;
      bubble.classList.add('is-streaming');
      const timer = setInterval(() => {
        idx = Math.min(words.length, idx + step);
        const slice = words.slice(0, idx).join('');
        bubble.innerHTML = formatMarkdownLight(slice) + (idx < words.length ? '<span class="ai-stream-cursor" aria-hidden="true"></span>' : '');
        messagesEl.scrollTop = messagesEl.scrollHeight;
        if (idx >= words.length) {
          clearInterval(timer);
          bubble.classList.remove('is-streaming');
          bubble.innerHTML = formatMarkdownLight(text);
          revealCards(wrap, extras);
        }
      }, 22);
    } else {
      bubble.innerHTML = formatMarkdownLight(text);
      revealCards(wrap, extras);
      messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' });
    }
    return wrap;
  }

  function mountThinkingPill() {
    const ctx = getContext();
    const phases = ctx.role === 'seller'
      ? ['Inspecting live shop inventory…', 'Checking local area prices…', 'Reviewing pending orders…']
      : ['Scanning live Lahore shops…', 'Comparing PKR prices & distances…', 'Finding the best match…'];
    let step = 0;
    const el = document.createElement('div');
    el.className = 'ai-msg assistant is-thinking';
    el.innerHTML = `<div class="ai-thinking-pill">
      <span class="ai-thinking-ring" aria-hidden="true"></span>
      <span class="ai-thinking-text">${phases[0]}</span>
      <span class="ai-thinking-shimmer" aria-hidden="true"></span>
    </div>`;
    messagesEl.appendChild(el);
    messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: 'smooth' });

    if (window.gsap && !reducedMotion()) {
      window.gsap.fromTo(el, { y: 10, opacity: 0, scale: 0.96 }, { y: 0, opacity: 1, scale: 1, duration: 0.3, ease: 'power3.out' });
    }

    clearInterval(thinkingStatusTimer);
    thinkingStatusTimer = setInterval(() => {
      if (!el.isConnected) { clearInterval(thinkingStatusTimer); return; }
      step = (step + 1) % phases.length;
      const textEl = el.querySelector('.ai-thinking-text');
      if (textEl) textEl.textContent = phases[step];
    }, 1150);
    return el;
  }

  async function sendMessage(rawText) {
    const text = String(rawText ?? '').trim();
    if (!text || busy) return;
    busy = true;
    input.value = '';
    sendBtn.disabled = true;
    promptsEl.hidden = true;

    appendBubble('user', text, {}, false);
    const thinkingEl = mountThinkingPill();

    heroOrb.setMode('thinking');
    fabOrb.setMode('thinking');

    try {
      const ctx = getContext();
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: history.slice(-10),
          role: ctx.role,
          startNode: ctx.startNode,
          area: ctx.area,
          sellerShopId: ctx.sellerShopId,
        }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload?.error || 'Could not reach NearStock AI.');
      clearInterval(thinkingStatusTimer);
      thinkingEl.remove();

      heroOrb.setMode('speaking');
      fabOrb.setMode('speaking');
      appendBubble('assistant', payload.reply || 'Here is what I found nearby.', {
        cards: payload.cards,
        basketPlan: payload.basketPlan,
        orderStatus: payload.orderStatus,
      }, true);
      history.push({ role: 'user', content: text }, { role: 'assistant', content: payload.reply || '' });
      setTimeout(() => {
        if (!busy) {
          heroOrb.setMode('idle');
          fabOrb.setMode('idle');
        }
      }, 1800);
    } catch (err) {
      clearInterval(thinkingStatusTimer);
      thinkingEl.remove();
      heroOrb.setMode('idle');
      fabOrb.setMode('idle');
      appendBubble('assistant', `I'm running in local mode — try searching directly in **Find Stock** or deploy to Vercel for full live AI recommendations. (${err.message})`, {}, false);
    } finally {
      busy = false;
      sendBtn.disabled = false;
      input.focus();
    }
  }

  function setOpen(next) {
    const willOpen = Boolean(next);
    if (willOpen === isOpen) return;
    isOpen = willOpen;
    const g = window.gsap && !reducedMotion() ? window.gsap : null;

    if (isOpen) {
      lockPageScroll();
      backdrop.hidden = false;
      backdrop.classList.add('is-open');
      drawer.hidden = false;
      drawer.classList.add('is-open');
      fab.classList.add('is-hidden');
      heroOrb.setActive(true);
      heroOrb.pulse();
      fabOrb.setActive(false);
      renderStarterPrompts();
      if (!messagesEl.children.length) renderWelcome();
      if (g) {
        g.killTweensOf(drawer);
        g.fromTo(drawer,
          { y: 26, scale: 0.93, opacity: 0 },
          { y: 0, scale: 1, opacity: 1, duration: 0.42, ease: 'power4.out', clearProps: 'transform,opacity' });
      }
      const isTouchDevice = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
      if (!isTouchDevice) requestAnimationFrame(() => input.focus());
    } else {
      clearInterval(thinkingStatusTimer);
      unlockPageScroll();
      backdrop.classList.remove('is-open');
      backdrop.hidden = true;
      fab.classList.remove('is-hidden');
      fabOrb.setActive(true);
      fabOrb.pulse();
      if (g) {
        g.killTweensOf(drawer);
        g.to(drawer, {
          y: 20, scale: 0.94, opacity: 0, duration: 0.22, ease: 'power2.in',
          onComplete: () => {
            drawer.hidden = true;
            drawer.classList.remove('is-open');
            heroOrb.setActive(false);
            g.set(drawer, { clearProps: 'transform,opacity' });
          },
        });
      } else {
        drawer.hidden = true;
        drawer.classList.remove('is-open');
        heroOrb.setActive(false);
      }
    }
  }

  fab.addEventListener('click', () => setOpen(true));
  drawer.querySelector('#ai-close-btn').addEventListener('click', () => setOpen(false));
  drawer.querySelector('#ai-reset-btn').addEventListener('click', () => {
    history.length = 0;
    promptsEl.hidden = false;
    heroOrb.pulse();
    renderStarterPrompts();
    renderWelcome();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    sendMessage(input.value);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isOpen) setOpen(false);
  });
  window.addEventListener('hashchange', () => {
    if (isOpen) setOpen(false);
  });
  document.addEventListener('pointerdown', event => {
    if (!isOpen) return;
    if (drawer.contains(event.target) || fab.contains(event.target) || event.target === backdrop) return;
    setOpen(false);
  });

  // Free browser Web Speech API voice input
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    micBtn.hidden = false;
    let listening = false;
    let rec = null;
    micBtn.addEventListener('click', () => {
      if (listening && rec) { rec.stop(); return; }
      rec = new SpeechRec();
      rec.lang = 'en-PK';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      listening = true;
      micBtn.classList.add('is-listening');
      heroOrb.setMode('listening');
      rec.onresult = e => {
        const spoken = e.results?.[0]?.[0]?.transcript || '';
        if (spoken.trim()) sendMessage(spoken.trim());
      };
      rec.onerror = () => {};
      rec.onend = () => {
        listening = false;
        micBtn.classList.remove('is-listening');
        if (!busy) heroOrb.setMode('idle');
      };
      try { rec.start(); } catch { listening = false; micBtn.classList.remove('is-listening'); }
    });
  }
}
