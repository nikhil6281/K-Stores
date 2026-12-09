// Storefront state, strings, cart and catalogue. Shared by every customer module.
import { db, API_BASE, ref, get, set } from '../shared/firebase.js';
import { debounce } from '../shared/core.js';
import { STR } from './i18n.js';
import { buildIndex } from './search.js';

export const cfg = window.APP_CONFIG || {};
export const WA = cfg.whatsappNumber || '917989792937';
export const ACTIVE = ['pending_confirmation', 'placed', 'accepted', 'packing', 'packed', 'out_for_delivery'];
export const CANCELLABLE = ['pending_confirmation', 'placed', 'accepted'];

// Cart keys: "productId" or "productId~sizeId". Declared before S, which loads the saved cart.
const KEY_RE = /^[\w-]{1,80}(~[\w-]{1,40})?$/;

export const S = {
  lang: localStorage.getItem('ss_lang') || ((navigator.language || '').startsWith('te') ? 'te' : 'en'),
  products: {}, categories: {}, settings: {}, banners: [], list: [], cats: [], index: [],
  cart: loadCart(), sel: {}, user: null, authReady: false, profile: null, addresses: [], addrId: localStorage.getItem('ss_addr') || null,
  wishlist: {}, alerts: {}, orders: [], ordersLoaded: false, view: 'home', catId: null, query: '', searchFocus: false,
  filters: { sort: 'rel', price: '', disc: 0, stock: false },
  catalogFresh: false, catalogError: false, offersOn: false
};

/** Hooks set by main.js so modules can ask for a re-render without importing main. */
export const app = { render: () => {}, setView: () => {}, renderCartBar: () => {}, renderNav: () => {}, onCartChange: () => {} };

export const t = (k, ...a) => { const v = (STR[S.lang] && STR[S.lang][k]) ?? STR.en[k]; return typeof v === 'function' ? v(...a) : (v ?? k); };
export const pName = (p) => (S.lang === 'te' && p.nameTe) ? p.nameTe : p.name;
export const cName = (c) => (S.lang === 'te' && c.nameTe) ? c.nameTe : (c.name || '');
export const waLink = (msg) => `https://wa.me/${WA}?text=${encodeURIComponent(msg)}`;
export const tel = () => `tel:+91${String(cfg.phone || '').replace(/\D/g, '').slice(-10)}`;

/* ---------------- Cart (keys are "productId" or "productId~sizeId") ---------------- */
export const cartKey = (id, vid) => (vid ? `${id}~${vid}` : id);
export const splitKey = (k) => { const [id, vid = ''] = String(k).split('~'); return [id, vid]; };

function loadCart() {
  try { const o = JSON.parse(localStorage.getItem('ss_cart') || '{}'); return new Map(Object.entries(o).filter(([k, v]) => KEY_RE.test(k) && Number.isInteger(v) && v > 0 && v <= 50)); } catch { return new Map(); }
}
export function reloadCart() { S.cart = loadCart(); }
export const pushCartRemote = debounce(() => {
  if (!S.user) return;
  set(ref(db, `users/${S.user.uid}/cart`), JSON.stringify(Object.fromEntries(S.cart))).catch(() => {});
}, 1200);
export function saveCart() {
  localStorage.setItem('ss_cart', JSON.stringify(Object.fromEntries(S.cart)));
  sessionStorage.removeItem('ss_req'); // cart changed → new checkout session id
  pushCartRemote();
}
export function mergeRemoteCart(raw) {
  let changed = false;
  try {
    for (const [k, q] of Object.entries(JSON.parse(raw || '{}'))) if (KEY_RE.test(k) && !S.cart.has(k) && Number.isInteger(q) && q > 0 && q <= 50) { S.cart.set(k, q); changed = true; }
  } catch { /* ignore */ }
  return changed;
}

/** Sizes of a product (may be empty) and the size shown on its card. */
export const sizes = (p) => (p && Array.isArray(p.variants) ? p.variants : []);
export function selectedSize(p) {
  const vs = sizes(p);
  if (!vs.length) return null;
  const chosen = vs.find(v => v.id === S.sel[p.id]);
  if (chosen) return chosen;
  const inCart = vs.find(v => S.cart.has(cartKey(p.id, v.id)));
  // A size on a live deal is shown first, so the deal price is what the customer sees.
  return inCart || vs.find(v => v.inStock && v.dealEndsAt > Date.now()) || vs.find(v => v.inStock) || vs[0];
}

/** Price, MRP, label and stock for one cart key. */
export function lineInfo(k) {
  const [id, vid] = splitKey(k);
  const p = S.products[id];
  if (!p) return { id, vid, p: null, ok: false };
  if (vid) {
    const v = sizes(p).find(x => x.id === vid);
    if (!v) return { id, vid, p, ok: false };
    return { id, vid, p, v, ok: p.inStock && v.inStock, price: v.price, mrp: v.mrp, label: v.label, left: v.left, dealEndsAt: v.dealEndsAt };
  }
  if (sizes(p).length) return { id, vid, p, ok: false }; // sizes were added since: pick one again
  return { id, vid, p, ok: p.inStock, price: p.price, mrp: p.mrp, label: p.unit, left: p.left, dealEndsAt: p.dealEndsAt };
}
export const qtyOf = (k) => S.cart.get(k) || 0;
export const maxQty = (info) => (info && info.left ? Math.min(50, info.left) : 50);

export const r2 = (n) => Math.round(n * 100) / 100;

/** Same arithmetic as the server (worker/src/lib/pricing.js → bill). The server's numbers win at checkout. */
export function cartTotals({ coupon = null, tip = 0 } = {}) {
  let subtotal = 0, mrp = 0, count = 0;
  const lines = [];
  for (const [k, qty] of S.cart) {
    const info = lineInfo(k);
    lines.push({ k, qty, ...info });
    if (!info.ok) continue;
    subtotal += info.price * qty; mrp += (info.mrp || info.price) * qty; count += qty;
  }
  const st = S.settings;
  subtotal = r2(subtotal); mrp = r2(mrp);
  const discount = coupon && coupon.discount ? Math.min(coupon.discount, subtotal) : 0;
  const freeByCoupon = !!(coupon && coupon.freeDelivery);
  const baseFee = subtotal === 0 ? 0 : Number(st.deliveryFee || 0);
  const fee = subtotal === 0 || subtotal >= st.freeDeliveryThreshold || freeByCoupon ? 0 : baseFee;
  const handling = subtotal > 0 ? Number(st.handlingFee || 0) : 0;
  const tipAmt = subtotal > 0 ? Number(tip || 0) : 0;
  return { lines, count, subtotal, mrp, discount: r2(discount), savings: r2(mrp - subtotal + discount), fee, baseFee, handling, tip: tipAmt, total: r2(subtotal - discount + fee + handling + tipAmt) };
}

/* ---------------- Catalogue ---------------- */
export const DEFAULT_SETTINGS = { deliveryFee: 25, freeDeliveryThreshold: 299, minOrderValue: 0, storeHours: { mode: 'auto', open: '07:00', close: '21:00' }, acceptingOrders: true, servicePins: cfg.pinCodes || ['515001', '515002', '515003', '515004', '515005'], etaMinutes: 30, handlingFee: 0, tipEnabled: true, tipOptions: [10, 20, 30], trendingSearches: [] };

/** Category icon from its name when none is saved. */
export function guessIcon(name) {
  const n = String(name || '');
  const hit = [[/oil|ghee|నూనె/i, '🫙'], [/milk|dairy|curd|పాలు|పెరుగు/i, '🥛'], [/flour|atta|maida|rava|పిండి/i, '🌾'], [/rice|grain|బియ్యం/i, '🍚'], [/dal|pulse|పప్పు/i, '🫘'], [/salt|sugar|ఉప్పు|చక్కెర/i, '🧂'], [/spice|masala|మసాలా/i, '🌶️'], [/tea|coffee|టీ|కాఫీ/i, '☕'], [/snack|biscuit|chips/i, '🍪'], [/clean|household|detergent/i, '🧽'], [/soap|సబ్బు/i, '🧼'], [/personal|care|shampoo/i, '🧴'], [/veg|కూర/i, '🥦'], [/fruit|పండ్లు/i, '🍎'], [/egg|గుడ్డు/i, '🥚'], [/bread|bakery/i, '🍞'], [/drink|juice|beverage/i, '🥤']].find(([re]) => re.test(n));
  return hit ? hit[1] : '🛒';
}

const okImg = (u) => (typeof u === 'string' && /^(https:\/\/|data:image\/)/.test(u) ? u : '');

/** Accepts the API shape, or raw database records (fallback when the API is unreachable). */
function normProduct(id, p, deals, now) {
  const raw = p.variants && !Array.isArray(p.variants);
  let variants = Array.isArray(p.variants) ? p.variants : [];
  if (raw) {
    variants = Object.entries(p.variants).filter(([, v]) => v && v.active !== false && Number(v.price) > 0)
      .map(([vid, v]) => ({ id: vid, label: String(v.label || ''), price: Number(v.price), mrp: Math.max(Number(v.price), Number(v.mrp) || 0), inStock: !(typeof v.stockQty === 'number' && v.stockQty <= 0), sortOrder: Number(v.sortOrder || 0), ...(typeof v.stockQty === 'number' && v.stockQty > 0 && v.stockQty <= 5 ? { left: v.stockQty } : {}) }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.price - b.price);
  }
  let price = Number(p.price) || 0, dealEndsAt = p.dealEndsAt || 0;
  const d = deals && deals[id];
  if (raw && d && d.active !== false && Number(d.endsAt) > now && !(d.startsAt > now)) {
    if (d.variantId) variants = variants.map(v => (v.id === d.variantId && d.price < v.price ? { ...v, price: Number(d.price), dealEndsAt: Number(d.endsAt) } : v));
    else if (d.price < price) { price = Number(d.price); dealEndsAt = Number(d.endsAt); }
  }
  const left = p.left || (typeof p.stockQty === 'number' && p.stockQty > 0 && p.stockQty <= 5 ? p.stockQty : 0);
  return {
    id, name: String(p.name || ''), nameTe: String(p.nameTe || ''), keywords: String(p.keywords || ''), description: String(p.description || ''),
    price, mrp: Number(p.mrp) || price, unit: String(p.unit || ''), categoryId: p.categoryId || p.category || '',
    inStock: p.inStock !== false && !(typeof p.stockQty === 'number' && p.stockQty <= 0) && (variants.length ? variants.some(v => v.inStock) : price > 0),
    image: okImg(p.image), hasImage: p.hasImage === true, imageVersion: p.imageVersion || 1,
    bestseller: p.bestseller === true, sortOrder: Number(p.sortOrder || 0), variants, left, dealEndsAt
  };
}

export function applyCatalog(data) {
  const now = Date.now();
  S.products = {};
  for (const [id, p] of Object.entries(data.products || {})) {
    if (!p || p.archived === true) continue;
    S.products[id] = normProduct(id, p, data.deals, now);
  }
  S.categories = {};
  for (const [id, c] of Object.entries(data.categories || {})) {
    if (c && c.active !== false) S.categories[id] = { id, name: c.name || id, nameTe: c.nameTe || '', icon: c.icon || guessIcon(c.name), order: Number(c.order || 99), image: okImg(c.image), parentId: c.parentId || '' };
  }
  S.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  S.banners = Array.isArray(data.banners) ? data.banners : [];
  S.list = Object.values(S.products).sort((a, b) => (b.inStock - a.inStock) || (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name));
  const used = new Set(S.list.map(p => p.categoryId));
  for (const c of Object.values(S.categories)) if (c.parentId && used.has(c.id)) used.add(c.parentId);
  S.cats = Object.values(S.categories).filter(c => !c.parentId && used.has(c.id)).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  S.index = buildIndex(S.list, S.categories);
}

const CAT_KEY = 'ss_catalog_v3';
export function loadCachedCatalog() {
  try { const c = JSON.parse(localStorage.getItem(CAT_KEY) || 'null'); if (c && c.products) { applyCatalog(c); return true; } } catch { /* ignore */ }
  return false;
}
export async function fetchCatalog() {
  let data = null;
  // Started by config.js while the app code was still loading (first load only).
  const pre = window.__ssCatalog && window.__ssCatalog.base === API_BASE ? window.__ssCatalog.p : null;
  window.__ssCatalog = null;
  if (pre) data = await pre;
  if (!data) {
    try {
      const r = await fetch(API_BASE + '/api/catalog', { cache: 'no-store' });
      if (r.ok) data = await r.json();
    } catch { /* fall back to the database */ }
  }
  if (!data) {
    try {
      const [p, c, s, d] = await Promise.all(['products', 'categories', 'settings', 'deals'].map(x => get(ref(db, x))));
      const st = s.val() || {};
      data = { products: p.val() || {}, categories: c.val() || {}, deals: d.val() || {}, banners: [], settings: { ...DEFAULT_SETTINGS, ...Object.fromEntries(Object.entries(st).filter(([k]) => k in DEFAULT_SETTINGS || ['announcement', 'announcementTe'].includes(k))) } };
    } catch { /* offline */ }
  }
  if (!data) return false;
  S.catalogFresh = true;
  applyCatalog(data);
  try { localStorage.setItem(CAT_KEY, JSON.stringify({ products: data.products, categories: data.categories, settings: data.settings, banners: data.banners, deals: data.deals, at: Date.now() })); } catch { /* quota */ }
  return true;
}

/* ---------------- Store hours (IST) ---------------- */
function istNow() { const d = new Date(); return new Date(d.getTime() + d.getTimezoneOffset() * 60000 + 5.5 * 3600000); }
const hm = (s, dflt) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? Number(m[1]) + Number(m[2]) / 60 : dflt; };
export function storeOpen() {
  const sh = S.settings.storeHours || {};
  if (S.settings.acceptingOrders === false) return false;
  if (sh.mode === 'force_open') return true;
  if (sh.mode === 'force_closed') return false;
  const n = istNow(); const cur = n.getHours() + n.getMinutes() / 60;
  return cur >= hm(sh.open, 7) && cur < hm(sh.close, 21);
}
export function openTimeLabel() {
  const open = (S.settings.storeHours || {}).open || '07:00';
  const [hh, mm] = open.split(':').map(Number);
  return `${((hh + 11) % 12) + 1}${mm ? ':' + String(mm).padStart(2, '0') : ''} ${hh >= 12 ? 'PM' : 'AM'}`;
}
export function nextOpenLabel() {
  const open = (S.settings.storeHours || {}).open || '07:00';
  const n = istNow(); const cur = n.getHours() + n.getMinutes() / 60;
  const today = cur < hm(open, 7) && (S.settings.storeHours || {}).mode !== 'force_closed';
  return S.lang === 'te' ? `${today ? 'ఈరోజు' : 'రేపు'} ${openTimeLabel()}` : `${today ? 'today' : 'tomorrow'} ${openTimeLabel()}`;
}

export const pct = (price, mrp) => (mrp > price ? Math.round((1 - price / mrp) * 100) : 0);
