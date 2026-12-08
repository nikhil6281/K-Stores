// Sri Sai customer storefront.
import '../shared/base.css';
import './customer.css';
import { app, auth, db, API_BASE, EMULATOR, onAuthStateChanged, signInWithCustomToken, signOut, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, ref, onValue, get, query, orderByChild, equalTo, update, set, push, remove } from '../shared/firebase.js';
import { api, ApiFailure, $, $$, esc, rupees, h, toast, sheet, confirmDialog, busy, watchNetwork, debounce, newRequestId, STATUS_STEPS, STATUS_LABEL, itemsOf, orderMs, fmtDateTime, closeTopSheet } from '../shared/core.js';
import { STR } from './i18n.js';
import { haptic, btnSuccess, pop, installTactile } from '../shared/tactile.js';
import { buildIndex, search } from './search.js';

const cfg = window.APP_CONFIG || {};
const WA = cfg.whatsappNumber || '917989792937';
const CANCELLABLE = ['pending_confirmation', 'placed', 'accepted', 'packing'];
const ACTIVE = ['pending_confirmation', 'placed', 'accepted', 'packing', 'packed', 'out_for_delivery'];

const S = {
  lang: localStorage.getItem('ss_lang') || ((navigator.language || '').startsWith('te') ? 'te' : 'en'),
  products: {}, categories: {}, settings: {}, list: [], cats: [], index: [],
  cart: loadCart(), user: null, profile: null, addresses: [], addrId: localStorage.getItem('ss_addr') || null,
  orders: [], ordersLoaded: false, view: 'home', catId: null, query: '',
  catalogFresh: false
};
const t = (k, ...a) => { const v = (STR[S.lang] && STR[S.lang][k]) ?? STR.en[k]; return typeof v === 'function' ? v(...a) : v; };
const pName = (p) => (S.lang === 'te' && p.nameTe) ? p.nameTe : p.name;
const cName = (c) => (S.lang === 'te' && c.nameTe) ? c.nameTe : (c.name || '');
const waLink = (msg) => `https://wa.me/${WA}?text=${encodeURIComponent(msg)}`;

// ---------- Cart persistence ----------
function loadCart() {
  try { const o = JSON.parse(localStorage.getItem('ss_cart') || '{}'); return new Map(Object.entries(o).filter(([k, v]) => /^[\w-]{1,80}$/.test(k) && Number.isInteger(v) && v > 0 && v <= 50)); } catch { return new Map(); }
}
const pushCartRemote = debounce(() => {
  if (!S.user) return;
  set(ref(db, `users/${S.user.uid}/cart`), JSON.stringify(Object.fromEntries(S.cart))).catch(() => {});
}, 1200);
function saveCart() {
  localStorage.setItem('ss_cart', JSON.stringify(Object.fromEntries(S.cart)));
  sessionStorage.removeItem('ss_req'); // cart changed → new checkout session id
  pushCartRemote();
}
function setQty(id, q) {
  const p = S.products[id];
  q = Math.max(0, Math.min(50, q | 0));
  if (q > 0 && (!p || !p.inStock)) { toast(t('outOfStock'), 'warn'); return; }
  if (q === 0) S.cart.delete(id); else S.cart.set(id, q);
  saveCart();
  refreshControls(id);
  renderCartBar(); renderNav();
  if (openCartSheet) renderCartSheet();
}
function cartTotals() {
  let subtotal = 0, mrp = 0, count = 0;
  const lines = [];
  for (const [id, qty] of S.cart) {
    const p = S.products[id];
    if (!p) { lines.push({ id, qty, p: null, ok: false }); continue; }
    const ok = p.inStock;
    lines.push({ id, qty, p, ok });
    if (!ok) continue;
    subtotal += p.price * qty; mrp += (p.mrp || p.price) * qty; count += qty;
  }
  const st = S.settings;
  const fee = subtotal === 0 ? 0 : (subtotal >= st.freeDeliveryThreshold ? 0 : st.deliveryFee);
  const r2 = (n) => Math.round(n * 100) / 100;
  return { lines, count, subtotal: r2(subtotal), mrp: r2(mrp), savings: r2(mrp - subtotal), fee, total: r2(subtotal + fee) };
}

// ---------- Catalog ----------
const DEFAULT_SETTINGS = { deliveryFee: 25, freeDeliveryThreshold: 299, minOrderValue: 0, storeHours: { mode: 'auto', open: '07:00', close: '21:00' }, acceptingOrders: true, servicePins: cfg.pinCodes || ['515001', '515002', '515003', '515004', '515005'] };
function applyCatalog(data) {
  S.products = {};
  for (const [id, p] of Object.entries(data.products || {})) {
    if (!p || p.archived === true) continue;
    S.products[id] = {
      id, name: String(p.name || ''), nameTe: String(p.nameTe || ''), keywords: String(p.keywords || ''), price: Number(p.price) || 0,
      mrp: Number(p.mrp) || Number(p.price) || 0, unit: String(p.unit || ''), categoryId: p.categoryId || p.category || '',
      inStock: p.inStock !== false && !(typeof p.stockQty === 'number' && p.stockQty <= 0) && Number(p.price) > 0,
      image: typeof p.image === 'string' && /^(https:\/\/|data:image\/)/.test(p.image) ? p.image : '', hasImage: p.hasImage === true, imageVersion: p.imageVersion || 1,
      bestseller: p.bestseller === true, sortOrder: Number(p.sortOrder || 0)
    };
  }
  S.categories = {};
  for (const [id, c] of Object.entries(data.categories || {})) if (c && c.active !== false) S.categories[id] = { id, name: c.name || id, nameTe: c.nameTe || '', icon: c.icon || guessIcon(c.name), order: Number(c.order || 99) };
  S.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  S.list = Object.values(S.products).sort((a, b) => (b.inStock - a.inStock) || (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name));
  S.cats = Object.values(S.categories).filter(c => S.list.some(p => p.categoryId === c.id)).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  S.index = buildIndex(S.list, S.categories);
}
async function loadCatalog() {
  try {
    const cached = JSON.parse(localStorage.getItem('ss_catalog_v2') || 'null');
    if (cached && cached.products) { applyCatalog(cached); render(); }
  } catch { /* ignore */ }
  let data = null;
  try {
    const r = await fetch(API_BASE + '/api/catalog', { cache: 'no-store' });
    if (r.ok) data = await r.json();
  } catch { /* fall back to database */ }
  if (!data) {
    try {
      const [p, c, s] = await Promise.all([get(ref(db, 'products')), get(ref(db, 'categories')), get(ref(db, 'settings'))]);
      const st = s.val() || {};
      data = { products: p.val() || {}, categories: c.val() || {}, settings: { deliveryFee: Number(st.deliveryFee ?? 25), freeDeliveryThreshold: Number(st.freeDeliveryThreshold ?? 299), minOrderValue: Number(st.minOrderValue || 0), storeHours: st.storeHours, acceptingOrders: st.acceptingOrders !== false, servicePins: st.servicePins, announcement: st.announcement, announcementTe: st.announcementTe } };
    } catch { /* offline */ }
  }
  if (data) {
    S.catalogFresh = true;
    applyCatalog(data);
    try { localStorage.setItem('ss_catalog_v2', JSON.stringify({ products: data.products, categories: data.categories, settings: data.settings, at: Date.now() })); } catch { /* quota */ }
    render();
  } else if (!S.list.length) {
    $('#view').innerHTML = `<div class="empty"><div class="em">📡</div><p>${esc(t('offline'))}</p><button class="btn btn-primary mt" data-act="reload">${esc(t('retry'))}</button></div>`;
  }
}

// ---------- Images ----------
const imgMem = new Map();
function imgCacheGet(id, v) {
  if (imgMem.has(id)) return imgMem.get(id);
  try { const o = JSON.parse(localStorage.getItem('ss_img_' + id) || 'null'); if (o && o.v === v) { imgMem.set(id, o.d); return o.d; } } catch { /* ignore */ }
  return null;
}
function imgCachePut(id, v, d) {
  imgMem.set(id, d);
  try { localStorage.setItem('ss_img_' + id, JSON.stringify({ v, d })); } catch {
    try { Object.keys(localStorage).filter(k => k.startsWith('ss_img_')).slice(0, 15).forEach(k => localStorage.removeItem(k)); localStorage.setItem('ss_img_' + id, JSON.stringify({ v, d })); } catch { /* full */ }
  }
}
/** Icon for categories saved without one, picked from the category name. */
function guessIcon(name) { const n = String(name || ''); const hit = [[/oil|ghee|నూనె/i, '🫙'], [/milk|dairy|curd|పాలు|పెరుగు/i, '🥛'], [/flour|atta|maida|rava|పిండి/i, '🌾'], [/rice|grain|బియ్యం/i, '🍚'], [/dal|pulse|పప్పు/i, '🫘'], [/salt|sugar|ఉప్పు|చక్కెర/i, '🧂'], [/spice|masala|మసాలా/i, '🌶️'], [/tea|coffee|టీ|కాఫీ/i, '☕'], [/snack|biscuit|chips/i, '🍪'], [/clean|household|detergent/i, '🧽'], [/soap|సబ్బు/i, '🧼'], [/personal|care|shampoo/i, '🧴'], [/veg|కూర/i, '🥦'], [/fruit|పండ్లు/i, '🍎'], [/egg|గుడ్డు/i, '🥚'], [/bread|bakery/i, '🍞'], [/drink|juice|beverage/i, '🥤']].find(([re]) => re.test(n)); return hit ? hit[1] : '🛒'; }
function productVisual(p) {
  if (p.image) return `<img src="${esc(p.image)}" alt="" loading="lazy" decoding="async">`;
  if (p.hasImage) {
    const c = imgCacheGet(p.id, p.imageVersion);
    if (c) return `<img src="${esc(c)}" alt="" decoding="async">`;
    return `<img data-lazy-img="${esc(p.id)}" alt="" hidden><span class="ph">${esc(S.categories[p.categoryId]?.icon || '🛒')}</span>`;
  }
  return `<span class="ph">${esc(S.categories[p.categoryId]?.icon || '🛒')}</span>`;
}
const pendingImg = new Set();
const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    const img = e.target.querySelector('img[data-lazy-img]');
    if (img) fetchImg(img.dataset.lazyImg);
  }
}, { rootMargin: '200px' }) : null;
function hydrateImages(root = document) {
  $$('img[data-lazy-img]', root).forEach((img) => { if (io) io.observe(img.parentElement); else fetchImg(img.dataset.lazyImg); });
}
async function fetchImg(id) {
  if (!id || pendingImg.has(id)) return;
  const p = S.products[id];
  if (!p) return;
  pendingImg.add(id);
  try {
    const snap = await get(ref(db, 'productImages/' + id));
    const d = snap.val();
    if (typeof d === 'string' && d.startsWith('data:image/')) {
      imgCachePut(id, p.imageVersion, d);
      $$(`img[data-lazy-img="${CSS.escape(id)}"]`).forEach((img) => { img.src = d; img.hidden = false; img.removeAttribute('data-lazy-img'); img.nextElementSibling?.classList.contains('ph') && img.nextElementSibling.remove(); });
    }
  } catch { /* keep placeholder */ } finally { pendingImg.delete(id); }
}

// ---------- Product cards ----------
function controlHtml(p) {
  if (!p.inStock) return `<button class="add-btn" disabled>${esc(t('outOfStock'))}</button>`;
  const q = S.cart.get(p.id) || 0;
  if (!q) return `<button class="add-btn" data-act="inc" data-id="${esc(p.id)}" aria-label="Add ${esc(p.name)}">${esc(t('add'))}</button>`;
  return `<div class="stepper" role="group" aria-label="Quantity"><button data-act="dec" data-id="${esc(p.id)}" aria-label="Remove one">−</button><span>${q}</span><button data-act="inc" data-id="${esc(p.id)}" aria-label="Add one">+</button></div>`;
}
function cardHtml(p) {
  const pct = p.mrp > p.price ? Math.round((1 - p.price / p.mrp) * 100) : 0;
  const alt = S.lang === 'te' ? p.name : p.nameTe;
  return `<article class="pcard ${p.inStock ? '' : 'oos'}" data-pid="${esc(p.id)}">
    ${pct >= 3 ? `<span class="disc">${pct}%<br>${esc(t('off'))}</span>` : ''}
    <div class="img">${productVisual(p)}</div>
    <div class="nm">${esc(pName(p))}</div>
    ${alt ? `<div class="te">${esc(alt)}</div>` : ''}
    <div class="unit">${esc(p.unit)}</div>
    <div class="foot"><div><div class="price">${rupees(p.price)}</div>${pct >= 1 ? `<div class="mrp">${rupees(p.mrp)}</div>` : ''}</div><div class="ctl">${controlHtml(p)}</div></div>
  </article>`;
}
function refreshControls(id) {
  const p = S.products[id];
  if (!p) return;
  $$(`[data-pid="${CSS.escape(id)}"] .ctl`).forEach((el) => { el.innerHTML = controlHtml(p); });
}

// ---------- Store hours ----------
function istNow() { const d = new Date(); return new Date(d.getTime() + d.getTimezoneOffset() * 60000 + 5.5 * 3600000); }
function hm(s, dflt) { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? Number(m[1]) + Number(m[2]) / 60 : dflt; }
function storeOpen() {
  const sh = S.settings.storeHours || {};
  if (sh.mode === 'force_open') return true;
  if (sh.mode === 'force_closed') return false;
  const n = istNow(); const cur = n.getHours() + n.getMinutes() / 60;
  return cur >= hm(sh.open, 7) && cur < hm(sh.close, 21);
}
function nextOpenLabel() {
  const sh = S.settings.storeHours || {};
  const open = sh.open || '07:00';
  const n = istNow(); const cur = n.getHours() + n.getMinutes() / 60;
  const fmt = (() => { const [hh, mm] = open.split(':').map(Number); const ap = hh >= 12 ? 'PM' : 'AM'; return `${((hh + 11) % 12) + 1}:${String(mm || 0).padStart(2, '0')} ${ap}`; })();
  const today = cur < hm(open, 7);
  return S.lang === 'te' ? `${today ? 'ఈరోజు' : 'రేపు'} ${fmt}` : `${today ? 'today' : 'tomorrow'} ${fmt}`;
}

// ---------- Views ----------
function render() {
  document.documentElement.lang = S.lang;
  $('#searchInput').placeholder = t('searchPh');
  $('#langBtn').textContent = S.lang === 'te' ? 'EN' : 'తె';
  renderHeaderAddr();
  renderBanner();
  renderNav();
  renderCartBar();
  const v = S.query ? 'search' : S.view;
  const el = $('#view');
  if (v === 'search') el.innerHTML = searchView();
  else if (v === 'cats') el.innerHTML = catsView();
  else if (v === 'orders') el.innerHTML = ordersView();
  else if (v === 'account') el.innerHTML = accountView();
  else el.innerHTML = homeView();
  hydrateImages(el);
}
const NAV_TABS = ['home', 'cats', 'cart', 'orders', 'account'];
let lastBadge = -1;
function renderNav() {
  const active = S.query ? -1 : NAV_TABS.indexOf(S.view);
  $$('.bnav .nav-tab').forEach((b) => { const on = NAV_TABS.indexOf(b.dataset.view) === active; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const ind = $('.bnav-ind');
  if (ind) { if (active >= 0) ind.style.setProperty('--i', active); ind.classList.toggle('off', active < 0); }
  const labels = { home: t('home'), cats: t('categories'), cart: t('yourCart'), orders: t('orders'), account: t('account') };
  $$('.bnav .nav-tab').forEach((b) => b.setAttribute('aria-label', labels[b.dataset.view]));
  $('#navOrdersLbl').textContent = t('orders'); $('#navHomeLbl').textContent = t('home'); $('#navCatsLbl').textContent = t('categories'); $('#navAcctLbl').textContent = t('account'); $('#navCartLbl').textContent = t('yourCart');
  const live = S.orders.some(o => ACTIVE.includes(o.status));
  $('#ordersDot').hidden = !live;
  $('#acctDot').hidden = !S.user;
  const n = cartTotals().count;
  const badge = $('#cartBadge');
  badge.hidden = n <= 0;
  badge.textContent = n > 99 ? '99+' : String(n);
  $('.nav-tab[data-view="cart"]').setAttribute('aria-label', n > 0 ? `${labels.cart}, ${n} ${n === 1 ? t('item') : t('items')}` : labels.cart);
  if (lastBadge >= 0 && n > lastBadge) pop(badge);
  lastBadge = n;
}
function renderBanner() {
  const b = $('#banner');
  const st = S.settings;
  let html = '';
  if (st.acceptingOrders === false) html = `<div class="notice notice-danger">${esc(t('notAccepting'))}</div>`;
  else if (S.list.length && !storeOpen()) html = `<div class="notice notice-warn">🌙 ${esc(t('storeClosed', nextOpenLabel()))}</div>`;
  const ann = S.lang === 'te' ? (st.announcementTe || st.announcement) : st.announcement;
  if (ann) html += `<div class="notice notice-info mt">📣 ${esc(ann)}</div>`;
  b.innerHTML = html; b.hidden = !html;
}
function renderHeaderAddr() {
  const a = currentAddr();
  $('#addrL1').textContent = t('deliverTo');
  $('#addrL2').textContent = a ? `${tagLabel(a.tag)} · ${a.address}` : (S.user ? t('addAddress') : (cfg.city || 'Anantapur'));
}
function tagLabel(tag) { return tag === 'work' ? t('workTag') : tag === 'other' ? t('otherTag') : t('homeTag'); }

function homeView() {
  if (!S.list.length) return `<div class="section"><div class="cat-grid">${Array.from({ length: 8 }, () => '<div><div class="skel" style="aspect-ratio:1"></div></div>').join('')}</div></div>`;
  const live = S.orders.find(o => ACTIVE.includes(o.status));
  const again = orderAgainProducts();
  const best = S.list.filter(p => p.bestseller && p.inStock);
  const bestList = (best.length >= 4 ? best : S.list.filter(p => p.inStock)).slice(0, 14);
  let html = '';
  if (live) html += `<button class="live-strip" data-act="track" data-key="${esc(live._key)}"><span class="pulse"></span><span class="grow"><b>${esc(STATUS_LABEL[S.lang][live.status] || live.status)}</b><br><span class="small">${esc(t('orderId'))} #${esc(live.id || '')} · ${rupees(live.amountDue ?? live.total)}</span></span><span>›</span></button>`;
  html += `<div class="hero"><div><h1>${S.lang === 'te' ? 'తాజా కిరాణా, మీ ఇంటి వద్దకే' : 'Fresh groceries, at your door'}</h1><p>${S.lang === 'te' ? `${esc(cfg.cityTelugu || 'అనంతపురం')} లో వేగవంతమైన డెలివరీ` : `Quick local delivery across ${esc(cfg.city || 'Anantapur')}`}</p><span class="chip">💵 ${esc(t('payOnDelivery'))} · Cash / UPI</span></div><div class="art" aria-hidden="true">🧺</div></div>`;
  if (again.length) html += `<section class="section"><div class="section-head"><h2>${esc(t('orderAgain'))}</h2></div><div class="rail">${again.map(cardHtml).join('')}</div></section>`;
  html += `<section class="section"><div class="section-head"><h2>${esc(t('shopByCat'))}</h2></div><div class="cat-grid">${S.cats.map(c => `<button class="cat-tile" data-act="cat" data-id="${esc(c.id)}"><div class="ic">${esc(c.icon)}</div><div class="nm">${esc(cName(c))}</div></button>`).join('')}</div></section>`;
  html += `<section class="section"><div class="section-head"><h2>${esc(t('bestSellers'))}</h2></div><div class="rail">${bestList.map(cardHtml).join('')}</div></section>`;
  for (const c of S.cats) {
    const ps = S.list.filter(p => p.categoryId === c.id).slice(0, 12);
    if (!ps.length) continue;
    html += `<section class="section"><div class="section-head"><h2>${esc(cName(c))}</h2><button class="link-btn" data-act="cat" data-id="${esc(c.id)}">${esc(t('seeAll'))} ›</button></div><div class="rail">${ps.map(cardHtml).join('')}</div></section>`;
  }
  return html + footerLinks();
}
function orderAgainProducts() {
  const freq = new Map();
  for (const o of S.orders.slice(0, 20)) for (const it of itemsOf(o)) if (it && it.id) freq.set(it.id, (freq.get(it.id) || 0) + 1);
  return Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).map(([id]) => S.products[id]).filter(Boolean).slice(0, 14);
}
function catsView() {
  if (!S.cats.length) return homeView();
  const cid = S.catId && S.categories[S.catId] ? S.catId : S.cats[0].id;
  const ps = S.list.filter(p => p.categoryId === cid);
  return `<div class="catview"><nav class="cat-side" aria-label="${esc(t('categories'))}">${S.cats.map(c => `<button class="${c.id === cid ? 'on' : ''}" data-act="cat" data-id="${esc(c.id)}"><span class="ic">${esc(c.icon)}</span><span>${esc(cName(c))}</span></button>`).join('')}</nav>
    <div class="cat-main"><h2 style="font-size:17px;margin-bottom:10px">${esc(cName(S.categories[cid]))} <span class="muted small">(${ps.length})</span></h2><div class="grid">${ps.map(cardHtml).join('')}</div></div></div>`;
}
const missesSent = new Set();
const recordMiss = debounce((q) => {
  if (missesSent.has(q) || q.length < 3) return;
  missesSent.add(q);
  push(ref(db, 'searchMisses'), { term: q.slice(0, 60), timestamp: Date.now() }).catch(() => {});
}, 1500);
function searchView() {
  const res = search(S.index, S.query);
  if (!res.length) {
    recordMiss(S.query.trim().toLowerCase());
    return `<div class="empty"><div class="em">🔍</div><p class="strong">${esc(t('noResults', S.query))}</p><p class="small mt">${esc(t('noResultsSub'))}</p><a class="btn btn-soft mt" target="_blank" rel="noopener" href="${esc(waLink(`Hi Sri Sai, do you have "${S.query}"?`))}">💬 ${esc(t('askWhatsApp'))}</a></div>`;
  }
  return `<section class="section"><div class="grid">${res.map(cardHtml).join('')}</div></section>`;
}
function ordersView() {
  if (!S.user) return loginPrompt('🧾', t('myOrders'));
  if (!S.ordersLoaded) return `<div class="section">${'<div class="card"><div class="skel" style="height:70px"></div></div>'.repeat(3)}</div>`;
  if (!S.orders.length) return `<div class="empty"><div class="em">🧾</div><p class="strong">${esc(t('noOrders'))}</p><p class="small">${esc(t('noOrdersSub'))}</p><button class="btn btn-primary mt" data-act="view" data-view="home">${esc(t('startShopping'))}</button></div>`;
  return `<section class="section"><div class="section-head"><h2>${esc(t('myOrders'))}</h2></div>${S.orders.map(orderCard).join('')}</section>`;
}
function statusBadge(st) {
  const cls = st === 'delivered' ? 'b-green' : (st === 'cancelled' || st === 'expired') ? 'b-red' : st === 'out_for_delivery' ? 'b-orange' : st === 'pending_confirmation' ? 'b-amber' : 'b-blue';
  return `<span class="badge ${cls}">${esc(STATUS_LABEL[S.lang][st] || st)}</span>`;
}
function orderCard(o) {
  const its = itemsOf(o);
  return `<div class="card order-card" data-act="track" data-key="${esc(o._key)}" role="button" tabindex="0">
    <div class="top"><div><div class="strong">#${esc(o.id || o._key)}</div><div class="tiny muted">${esc(fmtDateTime(orderMs(o)))}</div></div>${statusBadge(o.status)}</div>
    <div class="thumbs">${its.slice(0, 5).map(it => { const p = S.products[it.id]; return `<span>${p ? productVisual(p) : esc((it.name || '?').slice(0, 2))}</span>`; }).join('')}${its.length > 5 ? `<span>+${its.length - 5}</span>` : ''}</div>
    <div class="row between mt"><span class="strong">${rupees(o.status === 'delivered' && o.paymentCollection ? o.paymentCollection.collected ?? o.amountDue : (o.amountDue ?? o.total))}</span>${o.status === 'delivered' || o.status === 'cancelled' ? `<button class="btn btn-soft btn-sm" data-act="reorder" data-key="${esc(o._key)}">↻ ${esc(t('reorder'))}</button>` : ''}</div>
  </div>`;
}
function loginPrompt(icon, title) {
  return `<div class="empty"><div class="em">${icon}</div><p class="strong">${esc(title)}</p><p class="small">${esc(t('loginNote'))}</p><button class="btn btn-primary mt" data-act="login">${esc(t('login'))}</button></div>`;
}
function accountView() {
  const prefsOn = localStorage.getItem('ss_push') === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted';
  const blocked = typeof Notification !== 'undefined' && Notification.permission === 'denied';
  const nm = S.profile?.name || S.user?.displayName || '';
  const phone = S.profile?.phone || (S.user?.phoneNumber || '');
  return `<section class="section">
    <div class="card">${S.user ? `<div class="acct-head"><div class="avatar">${esc((nm || 'S').slice(0, 1).toUpperCase())}</div><div class="grow"><div class="strong">${esc(nm || t('hello'))}</div><div class="small muted">${esc(phone || S.user.email || '')}</div></div><button class="btn btn-ghost btn-sm" data-act="edit-name">✎</button></div>` : `<div class="acct-head"><div class="avatar">👋</div><div class="grow"><div class="strong">${esc(t('hello'))}, ${esc(t('guest'))}</div><div class="small muted">${esc(t('loginNote'))}</div></div></div><button class="btn btn-primary btn-block mt" data-act="login">${esc(t('login'))}</button>`}</div>
    <div class="card menu-list">
      ${S.user ? `<button data-act="view" data-view="orders"><span class="i">🧾</span><span class="grow">${esc(t('myOrders'))}</span>›</button><button data-act="addresses"><span class="i">📍</span><span class="grow">${esc(t('addresses'))}</span>›</button>` : ''}
      <button data-act="lang"><span class="i">🌐</span><span class="grow">${esc(t('language'))}</span><span class="muted">${S.lang === 'te' ? 'తెలుగు' : 'English'}</span></button>
      ${S.user && 'Notification' in window ? `<button data-act="push"><span class="i">🔔</span><span class="grow">${esc(t('notifications'))}</span><span class="badge ${prefsOn ? 'b-green' : 'b-gray'}">${esc(blocked ? t('notifBlocked') : prefsOn ? t('notifOn') : t('notifOff'))}</span></button>` : ''}
      ${S.user ? `<button data-act="offers"><span class="i">🏷️</span><span class="grow">${esc(t('offersOpt'))}<span class="tiny muted" style="display:block">${esc(t('offersOptNote'))}</span></span><span class="badge ${S.offersOn ? 'b-green' : 'b-gray'}">${esc(S.offersOn ? t('notifOn') : t('notifOff'))}</span></button>` : ''}
      <a href="${esc(waLink('Hi Sri Sai, I need help.'))}" target="_blank" rel="noopener"><span class="i">💬</span><span class="grow">${esc(t('help'))}</span>›</a>
      <a href="tel:+91${esc(cfg.phone || '')}"><span class="i">📞</span><span class="grow">${esc(cfg.formattedPhone || '')}</span>›</a>
    </div>
    <div class="card menu-list">
      <a href="privacy-policy.html"><span class="i">🔒</span><span class="grow">Privacy policy</span>›</a>
      <a href="terms.html"><span class="i">📄</span><span class="grow">Terms of service</span>›</a>
      <a href="refund-policy.html"><span class="i">↩️</span><span class="grow">Cancellation & refunds</span>›</a>
      <a href="shipping-policy.html"><span class="i">🚚</span><span class="grow">Delivery policy</span>›</a>
      <a href="about-us.html"><span class="i">🏪</span><span class="grow">About us</span>›</a>
    </div>
    ${S.user ? `<div class="card menu-list"><button data-act="logout"><span class="i">↪</span><span class="grow">${esc(t('logout'))}</span></button><button data-act="delete-account" style="color:var(--danger)"><span class="i">🗑</span><span class="grow">${esc(t('deleteAccount'))}</span></button></div>` : `<p class="center small muted mt"><a href="delete-account.html">${esc(t('deleteAccount'))}</a></p>`}
  </section>${footerLinks()}`;
}
function footerLinks() {
  return `<footer class="footer-links"><span>© ${new Date().getFullYear()} ${esc(cfg.storeName || 'Sri Sai')}, ${esc(cfg.city || 'Anantapur')}</span><a href="privacy-policy.html">Privacy</a><a href="terms.html">Terms</a><a href="refund-policy.html">Refunds</a><a href="contact-us.html">Contact</a><a href="delete-account.html">Delete account</a></footer>`;
}

// ---------- Cart bar & sheet ----------
function renderCartBar() {
  const bar = $('#cartBar');
  const c = cartTotals();
  const show = !!c.count && S.view !== 'account';
  document.body.classList.toggle('has-cartbar', show);
  if (!show) { bar.hidden = true; return; }
  if (bar.hidden) { bar.classList.remove('pop-in'); void bar.offsetWidth; bar.classList.add('pop-in'); }
  bar.hidden = false;
  bar.innerHTML = `<span><span class="cnt">${c.count} ${esc(c.count === 1 ? t('item') : t('items'))}</span><br><span class="amt">${rupees(c.subtotal)}</span>${c.savings > 0 ? ` <span class="small" style="opacity:.85;text-decoration:line-through">${rupees(c.mrp)}</span>` : ''}</span><span class="go">${esc(t('viewCart'))} ›</span>`;
}
let openCartSheet = null;
function showCart() {
  openCartSheet = sheet({ title: t('yourCart'), body: '<div id="cartBody"></div>', onClose: () => { openCartSheet = null; } });
  renderCartSheet();
}
function renderCartSheet() {
  const el = openCartSheet && openCartSheet.body.querySelector('#cartBody');
  if (!el) return;
  const c = cartTotals();
  if (!c.lines.length) { el.innerHTML = `<div class="empty"><div class="em">🛒</div><p>${S.lang === 'te' ? 'మీ కార్ట్ ఖాళీగా ఉంది' : 'Your cart is empty'}</p><button class="btn btn-primary mt" data-act="close-sheet">${esc(t('startShopping'))}</button></div>`; return; }
  const st = S.settings;
  const need = Math.max(0, st.freeDeliveryThreshold - c.subtotal);
  const minNeed = Math.max(0, (st.minOrderValue || 0) - c.subtotal);
  const addr = currentAddr();
  const open = storeOpen();
  el.innerHTML = `
    ${c.savings > 0 ? `<div class="notice notice-ok mb">🎉 ${esc(t('yourSavings', c.savings))}</div>` : ''}
    <div class="card">${c.lines.map(l => l.p ? `<div class="cart-line ${l.ok ? '' : 'na'}" data-pid="${esc(l.id)}"><div class="thumb">${productVisual(l.p)}</div><div><div class="nm">${esc(pName(l.p))}</div><div class="meta">${esc(l.p.unit)}${l.ok ? '' : ` · <span class="err">${esc(t('outOfStock'))}</span>`}</div></div><div class="pr"><div class="ctl">${l.ok ? controlHtml(l.p) : `<button class="btn btn-ghost btn-sm" data-act="rm" data-id="${esc(l.id)}">✕</button>`}</div><div class="mt" style="margin-top:4px">${rupees(l.p.price * l.qty)}</div></div></div>` : `<div class="cart-line na"><div class="thumb">?</div><div class="nm">Item no longer sold</div><button class="btn btn-ghost btn-sm" data-act="rm" data-id="${esc(l.id)}">✕</button></div>`).join('')}</div>
    <div class="card"><div class="card-title">${esc(t('billDetails'))}</div>
      <div class="bill-row"><span>${esc(t('itemsTotal'))}</span><span>${c.savings > 0 ? `<s class="muted small">${rupees(c.mrp)}</s> ` : ''}${rupees(c.subtotal)}</span></div>
      <div class="bill-row"><span>${esc(t('deliveryFee'))}</span><span>${c.fee === 0 ? `<b style="color:var(--brand)">${esc(t('free'))}</b>` : rupees(c.fee)}</span></div>
      ${need > 0 ? `<div class="small" style="color:#b5560a;font-weight:600">${esc(t('addMoreFree', Math.ceil(need)))}</div><div class="free-meter"><i style="width:${Math.min(100, c.subtotal / st.freeDeliveryThreshold * 100)}%"></i></div>` : `<div class="small" style="color:var(--brand);font-weight:600">✓ ${esc(t('freeUnlocked'))}</div>`}
      <div class="bill-row total"><span>${esc(t('toPay'))}</span><span>${rupees(c.total)}</span></div>
    </div>
    <div class="card"><div class="addr-card"><span style="font-size:22px">📍</span><div class="grow">${addr ? `<div class="strong">${esc(t('deliveringTo'))} ${esc(tagLabel(addr.tag))}</div><div class="small muted">${esc(addr.name)} · ${esc(addr.phone)}<br>${esc(addr.address)}${addr.landmark ? ', ' + esc(addr.landmark) : ''}</div>` : `<div class="strong">${esc(S.user ? t('addAddress') : t('loginToOrder'))}</div>`}</div>${S.user ? `<button class="link-btn" data-act="${addr ? 'pick-addr' : 'new-addr'}">${esc(addr ? t('change') : t('addAddress'))}</button>` : ''}</div></div>
    <div class="card"><div class="pay-card"><span class="ic">💵</span><div><div class="strong">${esc(t('payOnDelivery'))}</div><div class="small">${esc(t('payOnDeliverySub'))}</div><div class="tiny muted mt" style="margin-top:6px">${esc(t('upiNote'))}</div></div></div>
      <label class="field mt" style="margin-bottom:0"><span>${esc(t('notes'))}</span><input id="orderNotes" maxlength="200" value="${esc(sessionStorage.getItem('ss_notes') || '')}" placeholder="${S.lang === 'te' ? 'ఉదా: గేట్ వద్ద కాల్ చేయండి' : 'e.g. Call at the gate'}"></label></div>
    ${!open ? `<div class="notice notice-warn mt">🌙 ${esc(t('storeClosed', nextOpenLabel()))}</div>` : ''}
    ${minNeed > 0 ? `<div class="notice notice-warn mt">${esc(t('minOrder', st.minOrderValue, Math.ceil(minNeed)))}</div>` : ''}
    <div class="place-bar"><button class="btn btn-primary btn-lg btn-block" id="placeBtn" data-act="place" ${minNeed > 0 || st.acceptingOrders === false || !c.count ? 'disabled' : ''}><span class="grow" style="text-align:left">${rupees(c.total)}<br><span class="tiny" style="opacity:.85">${esc(t('payOnDelivery'))}</span></span><span>${esc(S.user ? t('placeOrder') : t('loginToOrder'))} ›</span></button></div>`;
  el.querySelector('#orderNotes')?.addEventListener('input', (e) => sessionStorage.setItem('ss_notes', e.target.value));
  hydrateImages(el);
}

// ---------- Checkout ----------
async function placeOrder(btn) {
  if (btn.disabled || btn.classList.contains('is-busy')) return; // no double orders from a double tap
  if (!S.user) { openLogin(() => { if (openCartSheet) renderCartSheet(); }); return; }
  const addr = currentAddr();
  if (!addr) { openAddressForm(null, () => renderCartSheet()); return; }
  const c = cartTotals();
  const items = c.lines.filter(l => l.ok).map(l => ({ id: l.id, quantity: l.qty }));
  if (!items.length) return;
  let requestId = sessionStorage.getItem('ss_req');
  if (!requestId) { requestId = newRequestId(); sessionStorage.setItem('ss_req', requestId); }
  const pin = addr.pin || (addr.address.match(/\b(5\d{5})\b/) || [])[1] || '';
  const body = {
    items, expectedTotal: c.total, requestId, paymentMethod: 'cod', source: window.Capacitor ? 'android' : 'web',
    customer: { name: addr.name, phone: addr.phone, address: addr.address, landmark: addr.landmark || '', pin, notes: ($('#orderNotes')?.value || '').trim(), geo: addr.geo || null, scheduledSlot: storeOpen() ? null : nextOpenLabel() }
  };
  await busy(btn, async () => {
    try {
      const r = await api('/api/create-order', { body, timeoutMs: 30000 });
      haptic('success');
      await btnSuccess(btn);
      orderDone(r);
    } catch (e) {
      if (!(e instanceof ApiFailure)) throw e;
      if (e.code === 'PRICE_CHANGED') { sessionStorage.removeItem('ss_req'); await loadCatalog(); renderCartSheet(); toast(t('priceChanged'), 'warn', 5000); return; }
      if (e.code === 'OUT_OF_STOCK') {
        for (const u of e.data.unavailable || []) {
          if (S.products[u.id]) { if (u.available > 0) S.cart.set(u.id, Math.min(S.cart.get(u.id) || 1, u.available)); else S.products[u.id].inStock = false; }
        }
        saveCart(); renderCartSheet(); renderCartBar(); toast(e.message, 'warn', 6000); return;
      }
      if (e.code === 'NETWORK') { toast(e.message + ' ' + (S.lang === 'te' ? 'మళ్ళీ నొక్కితే అదే ఆర్డర్ కొనసాగుతుంది, రెండుసార్లు రాదు.' : 'Tapping again safely continues the same order — it will not be placed twice.'), 'warn', 7000); return; }
      toast(e.message, 'error', 6000);
    }
  });
}
function orderDone(r) {
  S.cart.clear(); saveCart(); sessionStorage.removeItem('ss_req'); sessionStorage.removeItem('ss_notes');
  closeTopSheet();
  renderCartBar(); render();
  const s = sheet({ title: '', body: `<div class="center"><div style="font-size:56px">✅</div><h2 class="mt">${esc(t('orderPlaced'))}</h2><p class="muted mt">#${esc(r.orderId)} · ${rupees(r.total)}</p><p class="small mt">${esc(t('orderPlacedSub'))}</p><div class="pay-card mt" style="text-align:left"><span class="ic">💵</span><div><div class="strong">${esc(t('payOnDelivery'))}</div><div class="small">${esc(t('payOnDeliverySub'))}</div></div></div><button class="btn btn-primary btn-lg btn-block mt-l" id="goTrack">${esc(t('track'))}</button></div>` });
  s.body.querySelector('#goTrack').onclick = () => { s.close(); openTracking(r.pushKey); };
}
// ---------- Tracking ----------
let trackSheet = null;
function openTracking(key) {
  trackSheet = sheet({ title: t('track'), body: '<div id="trk"></div>', onClose: () => { trackSheet = null; } });
  trackSheet.key = key;
  renderTracking();
}
function renderTracking() {
  if (!trackSheet) return;
  const el = trackSheet.body.querySelector('#trk');
  const o = S.orders.find(x => x._key === trackSheet.key || x.id === trackSheet.key);
  if (!o) { el.innerHTML = S.ordersLoaded ? `<p class="muted">${S.lang === 'te' ? 'ఆర్డర్ కనుగొనబడలేదు.' : 'Order not found.'}</p>` : '<div class="skel" style="height:200px"></div>'; return; }
  trackSheet.key = o._key;
  const st = o.status;
  const tl = o.timeline || {};
  const curIdx = STATUS_STEPS.indexOf(st);
  const its = itemsOf(o);
  const unav = o.unavailableItems || {};
  const stepsHtml = (st === 'cancelled' || st === 'expired') ? `<div class="notice notice-danger">${esc(STATUS_LABEL[S.lang][st])}${o.cancelReason ? ' — ' + esc(o.cancelReason) : ''}</div>`
    : st === 'pending_confirmation' ? `<div class="notice notice-warn">${esc(STATUS_LABEL[S.lang][st])}</div>`
    : `<div class="steps">${STATUS_STEPS.map((s, i) => `<div class="step ${i < curIdx || st === 'delivered' ? 'done' : i === curIdx ? 'now' : ''}"><div class="dot">✓</div><div><div class="lbl">${esc(STATUS_LABEL[S.lang][s])}</div>${tl[s] ? `<div class="sub">${esc(fmtDateTime(tl[s]))}</div>` : ''}</div></div>`).join('')}</div>`;
  const paid = o.paymentCollection;
  el.innerHTML = `<div class="row between"><div><div class="strong">#${esc(o.id)}</div><div class="tiny muted">${esc(fmtDateTime(orderMs(o)))}</div></div>${statusBadge(st)}</div>
    <div class="card mt">${stepsHtml}${o.claimedBy?.name && ['packed', 'out_for_delivery'].includes(st) ? `<div class="small mt">🛵 ${esc(o.claimedBy.name)}</div>` : ''}${o.customer?.scheduledSlot && !['delivered', 'cancelled'].includes(st) ? `<div class="small mt muted">${esc(t('scheduled'))}: ${esc(o.customer.scheduledSlot)}</div>` : ''}</div>
    ${st === 'out_for_delivery' ? `<div class="card"><div class="card-title">🔐 ${esc(t('deliveryCode'))}</div><p class="small muted">${esc(t('deliveryCodeNote'))}</p><div id="codeBox" class="mt"></div><button class="btn btn-accent btn-block mt" data-act="show-code" data-key="${esc(o._key)}">${esc(t('deliveryCodeShow'))}</button></div>` : ''}
    ${Object.keys(unav).length ? `<div class="notice notice-warn">${esc(t('itemsUnavailableAtPacking'))}</div>` : ''}
    <div class="card"><div class="card-title">${its.length} ${esc(its.length === 1 ? t('item') : t('items'))}</div>
      ${its.map((it, i) => `<div class="bill-row" style="${unav[i] ? 'text-decoration:line-through;color:var(--muted)' : ''}"><span>${esc((S.lang === 'te' && it.nameTe) || it.name)} <span class="muted small">× ${Number(it.quantity) || 0}</span></span><span>${rupees((Number(it.price) || 0) * (Number(it.quantity) || 0))}</span></div>`).join('')}
      <div class="divider"></div>
      <div class="bill-row"><span>${esc(t('itemsTotal'))}</span><span>${rupees(o.subtotal)}</span></div>
      <div class="bill-row"><span>${esc(t('deliveryFee'))}</span><span>${Number(o.deliveryFee) ? rupees(o.deliveryFee) : esc(t('free'))}</span></div>
      <div class="bill-row total"><span>${esc(st === 'delivered' ? t('total') : t('amountToPay'))}</span><span>${rupees(paid ? paid.collected : (o.amountDue ?? o.total))}</span></div>
      <div class="small muted mt">${esc(t('paymentMethod'))}: ${esc(paid ? (paid.method === 'upi' ? t('paidUpi') : paid.method === 'cash' ? t('paidCash') : 'Cash + UPI') : (o.paymentMethod === 'cod' || !o.paymentMethod ? t('cod') : String(o.paymentMethod).toUpperCase()))}</div>
    </div>
    <div class="card small"><div class="strong">${esc(t('deliveringTo'))}</div><div class="muted">${esc(o.customer?.name || '')} · ${esc(o.customer?.phone || '')}<br>${esc(o.customer?.address || '')}</div></div>
    <div class="col gap mt">
      ${CANCELLABLE.includes(st) ? `<button class="btn btn-danger-ghost btn-block" data-act="cancel-order" data-key="${esc(o._key)}">${esc(t('cancelOrder'))}</button>` : ''}
      ${['delivered', 'cancelled', 'expired'].includes(st) ? `<button class="btn btn-soft btn-block" data-act="reorder" data-key="${esc(o._key)}">↻ ${esc(t('reorder'))}</button>` : ''}
      <a class="btn btn-ghost btn-block" target="_blank" rel="noopener" href="${esc(waLink(`Hi Sri Sai, I need help with order #${o.id}`))}">💬 ${esc(t('help'))}</a>
    </div>`;
}
async function showDeliveryCode(btn, key) {
  await busy(btn, async () => {
    try {
      const r = await api('/api/order/delivery-code', { body: { pushKey: key } });
      const box = $('#codeBox');
      if (box) { box.innerHTML = `<div class="code-box" aria-live="polite">${esc(r.code)}</div>`; }
      btn.hidden = true;
    } catch (e) { toast(e.message, 'error', 5000); }
  });
}
async function cancelOrder(key) {
  const reason = await confirmDialog(t('cancelConfirm'), { danger: true, okText: t('cancelOrder'), cancelText: S.lang === 'te' ? 'వద్దు' : 'Keep order', input: { label: S.lang === 'te' ? 'కారణం (ఐచ్ఛికం)' : 'Reason (optional)', min: 0 } });
  if (reason === null) return;
  try { await api('/api/cancel-order', { body: { pushKey: key, reason: reason || 'Cancelled by customer' } }); toast(t('cancelled'), 'ok'); } catch (e) { toast(e.message, 'error', 5000); }
}
function reorder(key) {
  const o = S.orders.find(x => x._key === key);
  if (!o) return;
  let added = 0, missing = 0;
  for (const it of itemsOf(o)) {
    const p = S.products[it.id];
    if (p && p.inStock) { S.cart.set(p.id, Math.min(50, (S.cart.get(p.id) || 0) + (Number(it.quantity) || 1))); added++; } else missing++;
  }
  saveCart(); render();
  if (added) { toast(S.lang === 'te' ? `${added} వస్తువులు కార్ట్‌లో జోడించబడ్డాయి` : `${added} item(s) added to cart${missing ? ` · ${missing} unavailable` : ''}`, 'ok'); closeTopSheet(); showCart(); }
  else toast(S.lang === 'te' ? 'ఈ వస్తువులు ఇప్పుడు అందుబాటులో లేవు' : 'These items are not available right now', 'warn');
}

// ---------- Auth ----------
function openLogin(after) {
  let phone = '', info = null;
  const s = sheet({ title: t('loginTitle'), body: '<div id="lg"></div>' });
  const el = s.body.querySelector('#lg');
  const digits = (inp, n) => inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, n); });
  const pinField = (id, label, auto) => `<label class="field mt"><span>${esc(label)}</span><input id="${id}" class="otp-input pin-input" type="password" inputmode="numeric" autocomplete="${auto}" maxlength="4" pattern="\\d{4}" aria-label="${esc(label)}"></label>`;
  const finish = async (btn, body) => {
    const r = await api('/api/auth/phone/login', { body });
    await signInWithCustomToken(auth, r.customToken);
    await btnSuccess(btn);
    haptic('success');
    s.close();
    toast(r.created ? t('welcomeNew') : (S.lang === 'te' ? 'లాగిన్ అయ్యారు' : 'Logged in'), 'ok');
    after && setTimeout(after, 300);
  };
  const step1 = () => {
    el.innerHTML = `<p class="small muted">${esc(t('loginNote'))}</p>
      <label class="field mt"><span>${esc(t('phoneLabel'))}</span><div class="row gap-s"><span class="badge b-gray" style="height:46px;padding:0 12px;border-radius:8px">+91</span><input id="lgPhone" class="input grow" inputmode="numeric" autocomplete="tel-national" maxlength="10" value="${esc(phone)}" placeholder="98765 43210"></div></label>
      <button class="btn btn-primary btn-lg btn-block" id="lgNext">${esc(t('continue'))}</button>
      ${window.Capacitor ? '' : `<div class="row gap mt" style="color:var(--muted);font-size:12px"><span class="grow divider"></span>or<span class="grow divider"></span></div><button class="btn btn-ghost btn-block" id="lgGoogle"><b style="color:#4285f4">G</b> ${esc(t('orGoogle'))}</button>`}`;
    const inp = el.querySelector('#lgPhone'); inp.focus(); digits(inp, 10);
    const next = el.querySelector('#lgNext');
    const go = () => busy(next, async () => {
      const v = inp.value.replace(/\D/g, '');
      if (!/^[6-9]\d{9}$/.test(v)) { toast(S.lang === 'te' ? 'సరైన 10 అంకెల మొబైల్ నంబర్ ఇవ్వండి' : 'Enter a valid 10-digit mobile number', 'warn'); return; }
      try { info = await api('/api/auth/phone/check', { body: { phone: v } }); phone = v; info.hasPin ? stepPin() : stepNew(); } catch (e) { toast(e.message, 'error', 5000); }
    });
    next.onclick = go; inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    el.querySelector('#lgGoogle')?.addEventListener('click', loginGoogle);
  };
  const back = `<button class="link-btn" id="lgBack">${esc(t('changeNumber'))}</button>`;
  const stepPin = () => {
    el.innerHTML = `<p class="small">${esc(t('pinEnter', '+91 ' + phone))}</p>${pinField('lgPin', t('pinLabel'), 'current-password')}
      <button class="btn btn-primary btn-lg btn-block" id="lgGo">${esc(t('login'))}</button>
      <div class="row between mt">${back}<span class="tiny muted">${esc(t('pinForgot'))}</span></div>`;
    const inp = el.querySelector('#lgPin'); inp.focus(); digits(inp, 4);
    const btn = el.querySelector('#lgGo');
    const go = () => busy(btn, async () => {
      if (!/^\d{4}$/.test(inp.value)) { toast(t('pinNeed4'), 'warn'); return; }
      try { await finish(btn, { phone, pin: inp.value }); } catch (e) { haptic('error'); toast(e.message, 'error', 5000); inp.value = ''; inp.focus(); }
    });
    btn.onclick = go;
    inp.addEventListener('input', () => { if (inp.value.length === 4) go(); });
    el.querySelector('#lgBack').onclick = step1;
  };
  const stepNew = () => {
    el.innerHTML = `<p class="small">${esc(info.hasAccount ? t('pinSetExisting', '+91 ' + phone) : t('pinSetNew', '+91 ' + phone))}</p>
      ${info.hasAccount ? '' : `<label class="field mt"><span>${esc(t('yourName'))}</span><input id="lgName" class="input" autocomplete="name" maxlength="60"></label>`}
      ${pinField('lgPin', t('pinCreate'), 'new-password')}${pinField('lgPin2', t('pinConfirm'), 'new-password')}
      <p class="tiny muted mt">${esc(t('pinHint'))}</p>
      <button class="btn btn-primary btn-lg btn-block" id="lgGo">${esc(info.hasAccount ? t('login') : t('createAccount'))}</button>
      <div class="row between mt">${back}</div>`;
    const name = el.querySelector('#lgName');
    const p1 = el.querySelector('#lgPin'), p2 = el.querySelector('#lgPin2');
    digits(p1, 4); digits(p2, 4);
    (name || p1).focus();
    const btn = el.querySelector('#lgGo');
    btn.onclick = () => busy(btn, async () => {
      const nm = name ? name.value.trim() : '';
      if (name && nm.length < 2) { toast(t('nameNeeded'), 'warn'); name.focus(); return; }
      if (!/^\d{4}$/.test(p1.value)) { toast(t('pinNeed4'), 'warn'); p1.focus(); return; }
      if (p1.value !== p2.value) { toast(t('pinMismatch'), 'warn'); p2.value = ''; p2.focus(); return; }
      try { await finish(btn, { phone, pin: p1.value, ...(nm ? { name: nm } : {}) }); } catch (e) { haptic('error'); toast(e.message, 'error', 5000); }
    });
    el.querySelector('#lgBack').onclick = step1;
  };
  step1();
}
async function loginGoogle() {
  const provider = new GoogleAuthProvider();
  try { await signInWithPopup(auth, provider); closeTopSheet(); }
  catch (e) {
    if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) await signInWithRedirect(auth, provider);
    else if (e.code !== 'auth/popup-closed-by-user') toast(S.lang === 'te' ? 'Google లాగిన్ విఫలమైంది' : 'Google sign-in failed. Please use your mobile number.', 'error');
  }
}

let unsubs = [];
function onUser(user) {
  unsubs.forEach(u => u()); unsubs = [];
  S.user = user; S.profile = null; S.addresses = []; S.orders = []; S.ordersLoaded = false; S.offersOn = false;
  if (!user) { render(); return; }
  const seen = new Map();
  unsubs.push(onValue(ref(db, `users/${user.uid}/profile`), (s) => { S.profile = s.val() || {}; if (S.view === 'account') render(); }));
  unsubs.push(onValue(ref(db, `users/${user.uid}/notificationPreferences/offersAndReminders`), (s) => { S.offersOn = s.val() === true; if (S.view === 'account') render(); }));
  unsubs.push(onValue(ref(db, `users/${user.uid}/addresses`), (s) => {
    S.addresses = Object.entries(s.val() || {}).map(([id, a]) => ({ ...a, id })).filter(a => a && typeof a.address === 'string').sort((a, b) => (b.isDefault === true) - (a.isDefault === true) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    renderHeaderAddr(); if (openCartSheet) renderCartSheet();
  }));
  unsubs.push(onValue(query(ref(db, 'orders'), orderByChild('uid'), equalTo(user.uid)), (s) => {
    const arr = Object.entries(s.val() || {}).map(([k, o]) => ({ ...o, _key: k })).filter(o => o.status !== 'payment_pending' || o.paymentStatus === 'paid');
    arr.sort((a, b) => orderMs(b) - orderMs(a));
    for (const o of arr) {
      const prev = seen.get(o._key);
      if (prev && prev !== o.status) toast(`#${o.id}: ${STATUS_LABEL[S.lang][o.status] || o.status}`, o.status === 'cancelled' ? 'warn' : 'ok', 5000);
      seen.set(o._key, o.status);
    }
    S.orders = arr; S.ordersLoaded = true;
    if (['home', 'orders'].includes(S.view) && !S.query) render(); else renderNav();
    renderTracking();
    handleDeepLink();
  }, () => { S.ordersLoaded = true; render(); }));
  // Merge a cart saved on another device.
  get(ref(db, `users/${user.uid}/cart`)).then((s) => {
    try {
      const remote = JSON.parse(s.val() || '{}');
      let changed = false;
      for (const [id, q] of Object.entries(remote)) if (!S.cart.has(id) && Number.isInteger(q) && q > 0 && q <= 50) { S.cart.set(id, q); changed = true; }
      if (changed) { saveCart(); render(); } else pushCartRemote();
    } catch { /* ignore */ }
  }).catch(() => {});
  render();
}

// ---------- Addresses ----------
function currentAddr() {
  if (!S.user || !S.addresses.length) return null;
  return S.addresses.find(a => a.id === S.addrId) || S.addresses.find(a => a.isDefault) || S.addresses[0];
}
function pickAddress() {
  if (!S.user) { openLogin(); return; }
  const s = sheet({ title: t('chooseAddress'), body: `${S.addresses.map(a => `<button class="addr-opt ${currentAddr()?.id === a.id ? 'on' : ''}" data-id="${esc(a.id)}"><span style="font-size:20px">${a.tag === 'work' ? '🏢' : a.tag === 'other' ? '📍' : '🏠'}</span><span class="grow"><b>${esc(tagLabel(a.tag))}</b><br><span class="small muted">${esc(a.name)} · ${esc(a.phone)}<br>${esc(a.address)}</span></span><span class="link-btn" data-edit="${esc(a.id)}">✎</span></button>`).join('')}<button class="btn btn-soft btn-block" id="addNew">＋ ${esc(t('newAddress'))}</button>` });
  s.body.addEventListener('click', (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) { e.stopPropagation(); s.close(); openAddressForm(S.addresses.find(a => a.id === ed.dataset.edit)); return; }
    const b = e.target.closest('.addr-opt');
    if (b) { S.addrId = b.dataset.id; localStorage.setItem('ss_addr', S.addrId); s.close(); renderHeaderAddr(); if (openCartSheet) renderCartSheet(); }
  });
  s.body.querySelector('#addNew').onclick = () => { s.close(); openAddressForm(null); };
}
function openAddressForm(a, after) {
  if (!S.user) { openLogin(() => openAddressForm(a, after)); return; }
  const pins = S.settings.servicePins || DEFAULT_SETTINGS.servicePins;
  const defPhone = (S.profile?.phone || '').replace(/^\+?91/, '');
  let tag = a?.tag || 'home';
  let geo = a?.geo || null;
  const s = sheet({ title: a ? t('editAddress') : t('newAddress'), body: `
    <label class="field"><span>${esc(t('name'))}</span><input id="aName" maxlength="60" autocomplete="name" value="${esc(a?.name || S.profile?.name || '')}"></label>
    <label class="field"><span>${esc(t('phoneLabel'))}</span><input id="aPhone" inputmode="numeric" maxlength="10" autocomplete="tel-national" value="${esc(a?.phone || defPhone)}"></label>
    <label class="field"><span>${esc(t('houseStreet'))}</span><textarea id="aAddr" maxlength="240" rows="2">${esc(a?.address || '')}</textarea></label>
    <label class="field"><span>${esc(t('landmark'))}</span><input id="aLm" maxlength="60" value="${esc(a?.landmark || '')}"></label>
    <label class="field"><span>${esc(t('pin'))}</span><select id="aPin">${pins.map(p => `<option ${String(a?.pin || cfg.defaultPin) === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
    <div class="field"><span>${esc(t('tag'))}</span><div class="tag-pick">${['home', 'work', 'other'].map(x => `<button type="button" data-tag="${x}" class="${x === tag ? 'on' : ''}">${esc(tagLabel(x))}</button>`).join('')}</div></div>
    <button class="btn btn-ghost btn-block" id="aGeo">📍 ${esc(geo ? t('locationSaved') : t('useLocation'))}</button>
    <div class="row gap mt">${a ? `<button class="btn btn-danger-ghost" id="aDel">${esc(t('deleteAddr'))}</button>` : ''}<button class="btn btn-primary grow btn-lg" id="aSave">${esc(t('saveAddress'))}</button></div>` });
  const B = s.body;
  B.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => { tag = b.dataset.tag; B.querySelectorAll('[data-tag]').forEach(x => x.classList.toggle('on', x === b)); });
  B.querySelector('#aPhone').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 10); });
  B.querySelector('#aGeo').onclick = (e) => {
    const btn = e.currentTarget;
    if (!navigator.geolocation) return toast('Location not available on this device', 'warn');
    busy(btn, () => new Promise((res) => navigator.geolocation.getCurrentPosition((p) => { geo = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }; btn.textContent = '📍 ' + t('locationSaved'); res(); }, () => { toast(S.lang === 'te' ? 'లొకేషన్ అనుమతి లేదు' : 'Location permission was denied', 'warn'); res(); }, { enableHighAccuracy: true, timeout: 12000 })));
  };
  B.querySelector('#aDel')?.addEventListener('click', async () => {
    if (!(await confirmDialog(S.lang === 'te' ? 'ఈ చిరునామా తొలగించాలా?' : 'Delete this address?', { danger: true, okText: t('deleteAddr') }))) return;
    await remove(ref(db, `users/${S.user.uid}/addresses/${a.id}`)); s.close();
  });
  B.querySelector('#aSave').onclick = (e) => busy(e.currentTarget, async () => {
    const name = B.querySelector('#aName').value.trim(), phone = B.querySelector('#aPhone').value.trim(), address = B.querySelector('#aAddr').value.trim();
    if (name.length < 2) return toast(S.lang === 'te' ? 'పేరు ఇవ్వండి' : 'Please enter a name', 'warn');
    if (!/^[6-9]\d{9}$/.test(phone)) return toast(S.lang === 'te' ? 'సరైన మొబైల్ నంబర్ ఇవ్వండి' : 'Enter a valid 10-digit mobile number', 'warn');
    if (address.length < 10) return toast(S.lang === 'te' ? 'పూర్తి చిరునామా ఇవ్వండి' : 'Please enter your full address', 'warn');
    const id = a?.id || ('addr_' + Date.now());
    const rec = { id, tag, name, phone, address, landmark: B.querySelector('#aLm').value.trim(), pin: B.querySelector('#aPin').value, isDefault: a ? a.isDefault === true : S.addresses.length === 0, geo: geo || null, updatedAt: new Date().toISOString() };
    try {
      await set(ref(db, `users/${S.user.uid}/addresses/${id}`), rec);
      if (!S.profile?.name) await update(ref(db, `users/${S.user.uid}/profile`), { name }).catch(() => {});
      S.addrId = id; localStorage.setItem('ss_addr', id);
      s.close(); toast(t('saved'), 'ok'); after && after();
    } catch (err) { toast(err.message, 'error'); }
  });
}

// ---------- Account actions ----------
async function editName() {
  const v = await confirmDialog(t('profile'), { okText: t('save'), input: { label: t('name'), min: 2, minMsg: t('name') } });
  if (!v) return;
  await update(ref(db, `users/${S.user.uid}/profile`), { name: v.slice(0, 60) }).then(() => toast(t('saved'), 'ok')).catch((e) => toast(e.message, 'error'));
}
async function deleteAccount() {
  const v = await confirmDialog(t('deleteWarn'), { danger: true, okText: t('deleteAccount'), input: { label: t('typeDelete'), min: 6 } });
  if (v === null) return;
  if (v.trim().toUpperCase() !== 'DELETE') { toast(t('typeDelete'), 'warn'); return; }
  try {
    await api('/api/account/delete', { body: { confirm: true } });
    await disablePush(true);
    localStorage.removeItem('ss_addr'); localStorage.removeItem('ss_cart'); S.cart.clear();
    await signOut(auth).catch(() => {});
    toast(t('deleted'), 'ok', 6000);
    setView('home');
  } catch (e) { toast(e.message, 'error', 7000); }
}
async function tokenHash(tok) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tok)); return Array.from(new Uint8Array(b)).slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join(''); }
async function enablePush() {
  try {
    const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
    if (!(await isSupported()) || !('serviceWorker' in navigator)) { toast(S.lang === 'te' ? 'ఈ పరికరంలో నోటిఫికేషన్లు లేవు' : 'Notifications are not supported on this device', 'warn'); return; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast(t('notifBlocked'), 'warn'); render(); return; }
    const reg = await navigator.serviceWorker.ready;
    const tok = await getToken(getMessaging(app), { vapidKey: cfg.fcmVapidKey, serviceWorkerRegistration: reg });
    if (!tok) throw new Error('No token');
    const hsh = await tokenHash(tok);
    await update(ref(db, `users/${S.user.uid}`), { [`fcmTokens/${hsh}`]: { token: tok, lang: S.lang, platform: 'web', updatedAt: new Date().toISOString() }, 'notificationPreferences/orderUpdates': true });
    localStorage.setItem('ss_push', '1'); localStorage.setItem('ss_push_h', hsh);
    toast(S.lang === 'te' ? 'నోటిఫికేషన్లు ఆన్ అయ్యాయి' : 'Order notifications turned on', 'ok');
  } catch (e) { console.warn('[push]', e); toast(S.lang === 'te' ? 'నోటిఫికేషన్లు ఆన్ చేయలేకపోయాము' : 'Could not turn on notifications', 'error'); }
  render();
}
async function disablePush(silent) {
  const hsh = localStorage.getItem('ss_push_h');
  if (S.user && hsh) await remove(ref(db, `users/${S.user.uid}/fcmTokens/${hsh}`)).catch(() => {});
  localStorage.removeItem('ss_push'); localStorage.removeItem('ss_push_h');
  if (!silent) { toast(S.lang === 'te' ? 'నోటిఫికేషన్లు ఆఫ్' : 'Notifications turned off'); render(); }
}

// ---------- Navigation ----------
function setView(v, catId) {
  S.view = v; if (catId !== undefined) S.catId = catId;
  if (S.query) { S.query = ''; $('#searchInput').value = ''; $('#searchClear').hidden = true; }
  const hash = v === 'home' ? '' : '#' + v + (v === 'cats' && S.catId ? '/' + S.catId : '');
  if (location.hash !== hash) history.pushState(null, '', hash || location.pathname + location.search);
  render(); scrollTo({ top: 0 });
}
function fromHash() {
  const [v, id] = location.hash.slice(1).split('/');
  if (trackSheet) trackSheet.close(); // a route change (e.g. Back) must not leave the tracking sheet over the new screen
  S.view = ['cats', 'orders', 'account'].includes(v) ? v : 'home';
  if (v === 'cats') S.catId = id || null;
  render();
}
let deepLinkDone = false;
function handleDeepLink() {
  if (deepLinkDone) return;
  const id = new URLSearchParams(location.search).get('order');
  if (!id) { deepLinkDone = true; return; }
  if (!S.ordersLoaded) return;
  deepLinkDone = true;
  if (S.orders.some(o => o.id === id || o._key === id)) openTracking(id);
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act, id = el.dataset.id, key = el.dataset.key;
  switch (act) {
    case 'inc': haptic(el.classList.contains('add-btn') ? 'medium' : 'light'); setQty(id, (S.cart.get(id) || 0) + 1); break;
    case 'dec': haptic('light'); setQty(id, (S.cart.get(id) || 0) - 1); break;
    case 'rm': haptic('light'); S.cart.delete(id); saveCart(); renderCartSheet(); renderCartBar(); renderNav(); refreshControls(id); break;
    case 'cat': haptic('light'); setView('cats', id); break;
    case 'view': closeTopSheet(); setView(el.dataset.view); break;
    case 'track': openTracking(key); break;
    case 'reorder': reorder(key); break;
    case 'cancel-order': cancelOrder(key); break;
    case 'show-code': showDeliveryCode(el, key); break;
    case 'login': openLogin(); break;
    case 'logout': confirmDialog(t('logout') + '?', { okText: t('logout') }).then(async (ok) => { if (ok) { await disablePush(true); await signOut(auth); localStorage.removeItem('ss_addr'); setView('home'); } }); break;
    case 'lang': S.lang = S.lang === 'te' ? 'en' : 'te'; localStorage.setItem('ss_lang', S.lang); render(); if (S.user) update(ref(db, `users/${S.user.uid}/profile`), { lang: S.lang }).catch(() => {}); break;
    case 'addresses': pickAddress(); break;
    case 'pick-addr': pickAddress(); break;
    case 'new-addr': openAddressForm(null, () => renderCartSheet()); break;
    case 'edit-name': editName(); break;
    case 'offers': if (S.user) update(ref(db, `users/${S.user.uid}/notificationPreferences`), { offersAndReminders: !S.offersOn }).catch(e => toast(e.message, 'error')); break;
    case 'push': (localStorage.getItem('ss_push') === '1' ? disablePush() : enablePush()); break;
    case 'delete-account': deleteAccount(); break;
    case 'place': placeOrder(el); break;
    case 'close-sheet': closeTopSheet(); break;
    case 'reload': location.reload(); break;
  }
}, true);
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) { e.preventDefault(); e.target.click(); } });

function init() {
  installTactile();
  watchNetwork({ offline: t('offline') });
  $('#langBtn').addEventListener('click', () => { S.lang = S.lang === 'te' ? 'en' : 'te'; localStorage.setItem('ss_lang', S.lang); render(); });
  $('#addrBtn').onclick = () => (S.user ? (S.addresses.length ? pickAddress() : openAddressForm(null)) : openLogin());
  $('#cartBar').onclick = showCart;
  $$('.bnav .nav-tab').forEach(b => b.onclick = () => (b.dataset.view === 'cart' ? (openCartSheet ? null : showCart()) : (closeTopSheet(), setView(b.dataset.view))));
  const si = $('#searchInput');
  const onSearch = debounce(() => { S.query = si.value.trim(); $('#searchClear').hidden = !S.query; render(); }, 120);
  si.addEventListener('input', onSearch);
  $('#searchClear').onclick = () => { si.value = ''; S.query = ''; $('#searchClear').hidden = true; render(); si.focus(); };
  addEventListener('popstate', fromHash);
  addEventListener('storage', (e) => { if (e.key === 'ss_cart') { S.cart = loadCart(); render(); } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - (window.__lastCat || 0) > 120000) { window.__lastCat = Date.now(); loadCatalog(); } });
  window.__lastCat = Date.now();
  fromHash();
  loadCatalog();
  getRedirectResult(auth).catch(() => {});
  onAuthStateChanged(auth, onUser);
  if ('serviceWorker' in navigator && !EMULATOR && location.protocol === 'https:') {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'NAVIGATE_TO_ORDER' && e.data.orderId) { closeTopSheet(); openTracking(String(e.data.orderId)); } });
  }
  setInterval(() => { if (S.list.length) renderBanner(); }, 60000);
}
init();
