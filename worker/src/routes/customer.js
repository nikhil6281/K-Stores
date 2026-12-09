// Customer-facing endpoints: catalog, COD order placement, cancellation, delivery code, account and profile.
import { json } from '../app.js';
import { fail, cleanText, phone10, money, newId, humanOrderId, isSafeKey, requireKey, randomHex, openString, istDateKey } from '../lib/util.js';
import { variantsOf, dealFor, resolveLine, applyCoupon, normCode, bill, cleanTip } from '../lib/pricing.js';
import { orderUpdate, loadOrder, restoreStock, CUSTOMER_CANCELLABLE, FINAL_STATUSES, poolEntry } from '../lib/orders.js';
import { rateLimit } from '../lib/ratelimit.js';
import { notifyNewOrder, pushToStaff } from '../lib/notify.js';
import { noteProfile, noteOrder } from '../lib/customers.js';

export const DEFAULT_PINS = ['515001', '515002', '515003', '515004', '515005'];

function haversineKm(a, b, c, d) {
  const R = 6371, r = Math.PI / 180;
  const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export function publicSettings(s = {}) {
  return {
    deliveryFee: Number(s.deliveryFee ?? 25),
    freeDeliveryThreshold: Number(s.freeDeliveryThreshold ?? 299),
    minOrderValue: Number(s.minOrderValue ?? 0),
    storeHours: s.storeHours || { mode: 'auto', open: '07:00', close: '21:00' },
    acceptingOrders: s.acceptingOrders !== false,
    servicePins: Array.isArray(s.servicePins) && s.servicePins.length ? s.servicePins : DEFAULT_PINS,
    announcement: typeof s.announcement === 'string' ? s.announcement.slice(0, 200) : '',
    announcementTe: typeof s.announcementTe === 'string' ? s.announcementTe.slice(0, 200) : '',
    etaMinutes: Math.min(240, Math.max(5, Number(s.etaMinutes || 30))),
    handlingFee: Math.min(50, Math.max(0, Number(s.handlingFee || 0))),
    tipEnabled: s.tipEnabled !== false,
    tipOptions: (Array.isArray(s.tipOptions) && s.tipOptions.length ? s.tipOptions : [10, 20, 30]).map(Number).filter(n => n > 0 && n <= 500).slice(0, 4),
    trendingSearches: (Array.isArray(s.trendingSearches) ? s.trendingSearches : []).map(x => String(x).slice(0, 30)).filter(Boolean).slice(0, 8),
    lowStockThreshold: Math.min(50, Math.max(1, Number(s.lowStockThreshold || 5)))
  };
}

const LOW_LEFT = 5; // "Only N left" is shown at or below this many

/** Public shape of one product, with sizes, a live deal and a low-stock hint. */
export function publicProduct(id, p, deals, nowMs, low = LOW_LEFT) {
  const vs = variantsOf(p).map(v => {
    const d = dealFor(deals, id, v.id, nowMs);
    return { id: v.id, label: v.label, price: d && d.price < v.price ? d.price : v.price, mrp: v.mrp,
      inStock: !(typeof v.stockQty === 'number' && v.stockQty <= 0), ...(typeof v.stockQty === 'number' && v.stockQty > 0 && v.stockQty <= low ? { left: v.stockQty } : {}),
      ...(d && d.price < v.price ? { dealEndsAt: d.endsAt } : {}) };
  });
  const d = vs.length ? null : dealFor(deals, id, '', nowMs);
  const basePrice = Number(p.price) || 0;
  const out = {
    id, name: p.name || '', nameTe: p.nameTe || '', keywords: p.keywords || '', description: typeof p.description === 'string' ? p.description.slice(0, 400) : '',
    price: d && d.price < basePrice ? d.price : basePrice,
    mrp: Number(p.mrp) || basePrice, unit: p.unit || '', categoryId: p.categoryId || p.category || '',
    inStock: p.inStock !== false && !(typeof p.stockQty === 'number' && p.stockQty <= 0) && (vs.length ? vs.some(v => v.inStock) : true),
    image: p.image || '', hasImage: p.hasImage === true, imageVersion: p.imageVersion || 1,
    bestseller: p.bestseller === true, sortOrder: Number(p.sortOrder || 0),
    tags: Array.isArray(p.tags) ? p.tags.filter(x => typeof x === 'string').slice(0, 6) : []
  };
  if (typeof p.stockQty === 'number' && p.stockQty > 0 && p.stockQty <= low) out.left = p.stockQty;
  if (d && d.price < basePrice) out.dealEndsAt = d.endsAt;
  if (vs.length) out.variants = vs;
  return out;
}

function liveBanners(banners, nowMs) {
  return Object.entries(banners || {}).filter(([, b]) => b && b.active !== false && !(b.startsAt && b.startsAt > nowMs) && !(b.endsAt && b.endsAt <= nowMs))
    .map(([id, b]) => ({ id, title: cleanText(b.title, 60), titleTe: cleanText(b.titleTe, 60), subtitle: cleanText(b.subtitle, 90), subtitleTe: cleanText(b.subtitleTe, 90),
      image: typeof b.image === 'string' && /^https:\/\//.test(b.image) ? b.image : '', theme: ['green', 'saffron', 'leaf', 'night'].includes(b.theme) ? b.theme : 'green',
      linkType: ['category', 'product', 'search', 'coupon'].includes(b.linkType) ? b.linkType : '', linkValue: cleanText(b.linkValue, 60), order: Number(b.order) > 0 ? Number(b.order) : 99 }))
    .sort((a, b) => a.order - b.order).slice(0, 8);
}

export function customerRoutes(api) {
  api.get('/api/catalog', async (ctx) => {
    const [products, categories, settings, deals, banners] = await Promise.all([ctx.db.get('products'), ctx.db.get('categories'), ctx.db.get('settings'), ctx.db.get('deals'), ctx.db.get('banners')]);
    const out = {};
    const ps = publicSettings(settings || {});
    for (const [id, p] of Object.entries(products || {})) {
      if (!p || typeof p !== 'object' || p.archived === true) continue;
      out[id] = publicProduct(id, p, deals, ctx.nowMs, ps.lowStockThreshold);
    }
    const cats = {};
    for (const [id, c] of Object.entries(categories || {})) {
      if (!c || typeof c !== 'object') continue;
      cats[id] = { name: c.name || id, nameTe: c.nameTe || '', icon: c.icon || '', order: Number(c.order || 99), active: c.active !== false,
        image: typeof c.image === 'string' && /^https:\/\//.test(c.image) ? c.image : '', parentId: isSafeKey(c.parentId) ? c.parentId : '' };
    }
    return new Response(JSON.stringify({ version: ctx.nowMs, products: out, categories: cats, settings: ps, banners: liveBanners(banners, ctx.nowMs) }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300' }
    });
  }, { skipAppCheck: true });

  api.post('/api/create-order', createOrder);
  api.post('/api/cart/quote', quote);
  api.get('/api/coupons', listCoupons);
  api.post('/api/notify-me', notifyMe);
  api.post('/api/order/cancel-unconfirmed', cancelUnconfirmed);
  api.post('/api/cancel-order', cancelOrder);
  api.post('/api/order/delivery-code', viewDeliveryCode);
  api.post('/api/order/rate', rateOrder);
  api.post('/api/account/delete', deleteAccount);
  api.post('/api/account/profile/sync', syncProfile);
  api.post('/api/record-offer-open', async (ctx) => {
    const u = ctx.requireUser();
    const offerId = requireKey(ctx.body.offerId, 'offerId');
    await ctx.db.put(`users/${u.uid}/offerHistory/${offerId}/openedAt`, new Date(ctx.nowMs).toISOString());
    return json({ success: true });
  });
}

const LOGIN_METHOD = { 'google.com': 'google' };

/**
 * Called by the store after every sign-in. Creates the customer profile the first time and keeps
 * email / last sign-in up to date. Only the profile fields below are touched: addresses, cart,
 * notification choices and orders are never overwritten.
 */
async function syncProfile(ctx) {
  const u = ctx.requireUser();
  await rateLimit(ctx, 'profile-sync', u.uid, 60, 3600);
  const profile = await ctx.db.get(`users/${u.uid}/profile`);
  const nowIso = new Date(ctx.nowMs).toISOString();
  const patch = { uid: u.uid, lastLoginAt: nowIso, updatedAt: nowIso, loginMethod: LOGIN_METHOD[u.signInProvider] || u.signInProvider || 'unknown' };
  if (u.email) { patch.email = String(u.email).toLowerCase().slice(0, 120); patch.emailVerified = u.emailVerified === true; }
  if (!profile) { patch.createdAt = nowIso; patch.role = 'customer'; }
  const name = cleanText(ctx.body.name, 60);
  if (name.length >= 2 && !(profile && profile.name)) patch.name = name;
  await ctx.db.patch(`users/${u.uid}/profile`, patch);
  await ctx.later(() => noteProfile(ctx, u.uid, { name: patch.name || profile?.name, email: patch.email, createdAt: Date.parse(profile?.createdAt || patch.createdAt || '') || null }));
  if (!profile) await ctx.audit('CUSTOMER_REGISTERED', { actorRole: 'customer', details: `uid ${u.uid} via ${patch.loginMethod}` });
  return json({ success: true, created: !profile, profile: { ...(profile || {}), ...patch } });
}

async function createOrder(ctx) {
  const u = ctx.requireUser();
  const b = ctx.body;
  if (b.paymentMethod && b.paymentMethod !== 'cod') {
    fail(400, 'ONLINE_PAYMENTS_DISABLED', 'Online prepayment is not available. Please choose Pay on Delivery (Cash or UPI at your doorstep).');
  }
  await rateLimit(ctx, 'order', u.uid, 12, 3600, 'Too many orders in a short time. Please wait a while or call the store.');

  // ---- Validate input ----
  if (!Array.isArray(b.items) || b.items.length === 0) fail(400, 'INVALID_ITEMS', 'Your cart is empty.');
  if (b.items.length > 80) fail(400, 'INVALID_ITEMS', 'Too many different items in one order.');
  const wanted = parseItems(b.items);
  const c = b.customer || {};
  const customer = {
    name: cleanText(c.name, 60), phone: phone10(c.phone), address: cleanText(c.address, 300),
    landmark: cleanText(c.landmark, 60), notes: cleanText(c.notes, 200), scheduledSlot: cleanText(c.scheduledSlot, 40) || null,
    tag: ['home', 'work', 'other'].includes(c.tag) ? c.tag : 'home'
  };
  if (customer.name.length < 2) fail(400, 'INVALID_CUSTOMER', 'Please enter your name.');
  if (!customer.phone) fail(400, 'INVALID_PHONE', 'Please enter a valid 10-digit mobile number.');
  if (customer.address.length < 10) fail(400, 'INVALID_ADDRESS', 'Please enter your complete delivery address with a landmark.');
  if (c.geo && typeof c.geo === 'object') {
    const lat = Number(c.geo.lat), lng = Number(c.geo.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat > 6 && lat < 38 && lng > 68 && lng < 98) {
      customer.geo = { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, accuracy: Math.min(100000, Math.round(Number(c.geo.accuracy) || 0)) };
    }
  }

  const [products, settingsRaw, deals] = await Promise.all([ctx.db.get('products'), ctx.db.get('settings'), ctx.db.get('deals')]);
  const settings = settingsRaw || {};
  const ps = publicSettings(settings);
  if (!ps.acceptingOrders) fail(409, 'STORE_CLOSED', 'The store is not accepting orders right now. Please try again later.');
  const pins = ps.servicePins;
  const pinInAddr = (customer.address.match(/\b(5\d{5})\b/) || [])[1];
  const pin = cleanText(c.pin, 6) || pinInAddr || '';
  if (pin && !pins.includes(pin)) fail(400, 'PIN_NOT_SERVICED', `Sorry, we deliver only to PIN codes ${pins.join(', ')}.`);
  if (pin) customer.pin = pin;
  if (settings.requireLocation === true && !customer.geo) fail(400, 'LOCATION_REQUIRED', 'Please share your delivery location.');
  if (customer.geo && Number(settings.deliveryRadiusKm) > 0 && Number.isFinite(Number(settings.storeLat))) {
    const km = haversineKm(Number(settings.storeLat), Number(settings.storeLng), customer.geo.lat, customer.geo.lng);
    if (km > Number(settings.deliveryRadiusKm) + 0.5) fail(400, 'OUT_OF_RANGE', `This location is about ${km.toFixed(1)} km away. We deliver within ${settings.deliveryRadiusKm} km of the store.`);
  }

  // ---- Server-side pricing ----
  const { items, unavailable } = priceItems(products, wanted, deals, ctx.nowMs);
  if (unavailable.length) fail(409, 'OUT_OF_STOCK', `${unavailable.map(x => x.name).join(', ')} ${unavailable.length > 1 ? 'are' : 'is'} no longer available in the requested quantity.`, { unavailable });
  const tip = cleanTip(b.tip, ps);
  const code = b.couponCode ? normCode(b.couponCode) : '';
  if (b.couponCode && !code) fail(400, 'COUPON_INVALID', 'This coupon code is not valid.');
  const pre = bill({ lines: items, settings: ps, tip });
  let coupon = null, couponRec = null;
  if (code) {
    [couponRec] = await Promise.all([ctx.db.get(`coupons/${code}`)]);
    const used = await ctx.db.get(`couponRedemptions/${code}/${u.uid}/count`);
    coupon = applyCoupon(couponRec, code, { subtotal: pre.subtotal, nowMs: ctx.nowMs, usedByUser: Number(used || 0) });
  }
  const amounts = bill({ lines: items, settings: ps, coupon, tip });
  const subtotal = amounts.subtotal;
  if (subtotal < ps.minOrderValue) fail(400, 'MIN_ORDER_NOT_MET', `Minimum order value is ₹${ps.minOrderValue}. Add ₹${money(ps.minOrderValue - subtotal)} more.`);
  const total = amounts.total;
  if (b.expectedTotal !== undefined && money(b.expectedTotal) !== total) {
    fail(409, 'PRICE_CHANGED', `Prices were updated. Your new total is ₹${total}. Please review and confirm again.`, { ...amounts, items });
  }

  // ---- Idempotency (one order per checkout session) ----
  const requestId = isSafeKey(b.requestId) && b.requestId.length <= 64 ? b.requestId : null;
  if (!requestId) fail(400, 'INVALID_REQUEST', 'Missing checkout session id. Please refresh and try again.');
  const reqPath = `orderRequests/${u.uid}/${requestId}`;
  const created = await ctx.db.createIfAbsent(reqPath, { state: 'creating', at: ctx.nowMs });
  if (!created) {
    const prev = await ctx.db.get(reqPath);
    if (prev && prev.pushKey) {
      const o = await ctx.db.get(`orders/${prev.pushKey}`);
      return json({ success: true, duplicate: true, orderId: o?.id, pushKey: prev.pushKey, total: o?.total, status: o?.status, pendingConfirmation: o?.status === 'pending_confirmation' });
    }
    if (prev && ctx.nowMs - prev.at < 60000) fail(409, 'ORDER_IN_PROGRESS', 'Your order is already being placed. Please wait a moment.');
    await ctx.db.put(reqPath, { state: 'creating', at: ctx.nowMs });
  }

  // ---- Reserve tracked stock ----
  const reserved = [];
  const lowNow = []; // stock that this order took down to the low-stock level
  try {
    for (const it of items.filter(i => i.stockTracked)) {
      const r = await ctx.db.transaction(`products/${it.id}/${it.stockPath}`, (q) => (typeof q === 'number' && q >= it.quantity ? q - it.quantity : undefined));
      if (!r.committed) fail(409, 'OUT_OF_STOCK', `${it.name} just went out of stock.`, { unavailable: [{ id: it.id, variantId: it.variantId || '', name: it.name, available: Math.max(0, Number(r.value) || 0) }] });
      reserved.push(it);
      if (typeof r.value === 'number' && r.value <= ps.lowStockThreshold && r.value + it.quantity > ps.lowStockThreshold) lowNow.push({ id: it.id, name: it.name, size: it.variantLabel || '', left: r.value });
      if (r.value === 0 && it.stockPath === 'stockQty') await ctx.db.put(`products/${it.id}/inStock`, false);
    }
    if (coupon) await redeemCoupon(ctx, coupon.code, u.uid, couponRec);
  } catch (e) {
    for (const it of reserved) await ctx.db.transaction(`products/${it.id}/${it.stockPath}`, (q) => (typeof q === 'number' ? q + it.quantity : undefined)).catch(() => {});
    await ctx.db.remove(reqPath).catch(() => {});
    throw e;
  }

  const pushKey = `ord_${ctx.nowMs}_${randomHex(3)}`;
  const nowIso = new Date(ctx.nowMs).toISOString();
  const order = {
    id: await nextOrderId(ctx), uid: u.uid, userEmail: u.email || '', customer, items,
    subtotal, mrpTotal: amounts.mrpTotal, savings: amounts.savings, deliveryFee: amounts.deliveryFee, total, amountDue: total,
    ...(amounts.handlingFee ? { handlingFee: amounts.handlingFee } : {}),
    ...(amounts.tip ? { tip: amounts.tip } : {}),
    ...(coupon ? { couponCode: coupon.code, couponType: coupon.type, discount: amounts.discount, ...(coupon.percent ? { couponPercent: coupon.percent, couponMaxDiscount: coupon.maxDiscount } : {}), ...(coupon.freeDelivery ? { couponFreeDelivery: true } : {}) } : {}),
    paymentMethod: 'cod', paymentStatus: 'cod_pending', paymentOptions: ['cash', 'upi'],
    ...(['cash', 'upi'].includes(b.payPref) ? { payPref: b.payPref } : {}),
    status: 'placed', requestId, source: cleanText(b.source, 10) || 'web',
    createdAt: nowIso, createdAtMs: ctx.nowMs, updatedAt: nowIso, timeline: { created: ctx.nowMs }
  };
  order.timeline.placed = ctx.nowMs;
  const paths = {
    [`orders/${pushKey}`]: order,
    [reqPath]: { state: 'created', pushKey, at: ctx.nowMs },
    [`orderPool/${pushKey}`]: poolEntry(order, pushKey)
  };

  if (coupon) paths[`couponRedemptions/${coupon.code}/${u.uid}/orders/${pushKey}`] = ctx.nowMs;
  await ctx.db.update(paths);
  await ctx.notifyCustomer(order, 'placed');
  await ctx.later(() => notifyNewOrder(ctx, order));
  await ctx.later(() => noteOrder(ctx, u.uid, order));
  if (lowNow.length) await ctx.later(() => lowStockAlert(ctx, lowNow));
  return json({ success: true, orderId: order.id, pushKey, total, subtotal, deliveryFee: amounts.deliveryFee, status: order.status, pendingConfirmation: false });
}

/** Alerts the admin panel (alert + push) when an order leaves only a few of a product. */
async function lowStockAlert(ctx, lows) {
  for (const l of lows) {
    await ctx.alert('low_stock', `Low stock: ${l.name}${l.size ? ' (' + l.size + ')' : ''}, ${l.left} left.`, { productId: l.id, left: l.left });
  }
  const body = lows.map(l => `${l.name}${l.size ? ' ' + l.size : ''}: ${l.left} left`).join(', ').slice(0, 180);
  await pushToStaff(ctx, { app: 'admin', perm: 'products.manage' }, { title: 'Low stock', body, tag: 'sri-sai-low-stock', url: './admin.html#products', type: 'low_stock' });
}

/** Parses [{id, variantId?, quantity}] into a Map of "id~variantId" -> quantity. */
function parseItems(list) {
  if (!Array.isArray(list) || list.length === 0) fail(400, 'INVALID_ITEMS', 'Your cart is empty.');
  if (list.length > 80) fail(400, 'INVALID_ITEMS', 'Too many different items in one order.');
  const wanted = new Map();
  for (const it of list) {
    const id = it && it.id;
    const vid = it && it.variantId ? it.variantId : '';
    const q = Number(it && it.quantity);
    if (!isSafeKey(id) || (vid && !isSafeKey(vid)) || !Number.isInteger(q) || q < 1 || q > 50) fail(400, 'INVALID_ITEMS', 'Invalid item or quantity in cart.');
    const k = vid ? `${id}~${vid}` : id;
    wanted.set(k, Math.min(50, (wanted.get(k) || 0) + q));
  }
  return wanted;
}

/** Prices every wanted line on the server. Lines that cannot be sold go to `unavailable`. */
function priceItems(products, wanted, deals, nowMs) {
  const items = [], unavailable = [];
  for (const [k, quantity] of wanted) {
    const [id, vid = ''] = k.split('~');
    const p = products && products[id];
    const r = p ? resolveLine(p, id, vid, deals, nowMs) : null;
    if (!r || (typeof r.stockQty === 'number' && r.stockQty < quantity)) {
      unavailable.push({ id, variantId: vid, name: p ? cleanText(p.name, 120) : 'Item', available: r && typeof r.stockQty === 'number' ? Math.max(0, r.stockQty) : 0 });
      continue;
    }
    items.push({
      id, name: cleanText(p.name, 120), nameTe: cleanText(p.nameTe, 120), price: r.price, mrp: r.mrp, quantity, unit: r.unit,
      ...(vid ? { variantId: vid, variantLabel: r.label } : {}),
      ...(r.stockPath ? { stockTracked: true, stockPath: r.stockPath } : {}),
      ...(r.dealEndsAt ? { deal: true } : {})
    });
  }
  return { items, unavailable };
}

/** Readable order number: SS-YYYYMMDD-0001, counted per IST day. */
async function nextOrderId(ctx) {
  const day = istDateKey(ctx.nowMs).replace(/-/g, '');
  try {
    const r = await ctx.db.transaction(`counters/orders/${day}`, (n) => (Number(n) || 0) + 1);
    if (r.committed) return `SS-${day}-${String(r.value).padStart(4, '0')}`;
  } catch (e) { console.warn('[order-id]', e.message); }
  return `SS-${day}-${humanOrderId(ctx.nowMs).slice(-4)}R`;
}

/** Counts one use of a coupon for this customer (and in total), atomically. */
async function redeemCoupon(ctx, code, uid, couponRec) {
  const perUser = Math.max(1, Number(couponRec.perUserLimit || 1));
  const r = await ctx.db.transaction(`couponRedemptions/${code}/${uid}/count`, (n) => ((Number(n) || 0) < perUser ? (Number(n) || 0) + 1 : undefined));
  if (!r.committed) fail(400, 'COUPON_USED', 'You have already used this coupon.');
  if (couponRec.totalLimit) {
    const t = await ctx.db.transaction(`coupons/${code}/usedCount`, (n) => ((Number(n) || 0) < Number(couponRec.totalLimit) ? (Number(n) || 0) + 1 : undefined));
    if (!t.committed) {
      await ctx.db.transaction(`couponRedemptions/${code}/${uid}/count`, (n) => Math.max(0, (Number(n) || 0) - 1)).catch(() => {});
      fail(400, 'COUPON_EXHAUSTED', 'This coupon has been fully used.');
    }
  } else {
    await ctx.db.transaction(`coupons/${code}/usedCount`, (n) => (Number(n) || 0) + 1).catch(() => {});
  }
}

/** Gives a coupon use back when its order is cancelled. */
export async function releaseCoupon(ctx, order, key) {
  if (!order || !order.couponCode || !order.uid) return;
  const code = order.couponCode;
  await ctx.db.transaction(`couponRedemptions/${code}/${order.uid}/count`, (n) => Math.max(0, (Number(n) || 0) - 1)).catch(() => {});
  await ctx.db.transaction(`coupons/${code}/usedCount`, (n) => Math.max(0, (Number(n) || 0) - 1)).catch(() => {});
  await ctx.db.remove(`couponRedemptions/${code}/${order.uid}/orders/${key}`).catch(() => {});
}

/** Prices a cart without placing an order: the bill, unavailable lines and the coupon result. */
async function quote(ctx) {
  const b = ctx.body;
  await rateLimit(ctx, 'quote', ctx.user ? ctx.user.uid : ctx.ip, 120, 3600, 'Too many requests. Please wait a moment.');
  const wanted = parseItems(b.items);
  const [products, settingsRaw, deals] = await Promise.all([ctx.db.get('products'), ctx.db.get('settings'), ctx.db.get('deals')]);
  const ps = publicSettings(settingsRaw || {});
  const { items, unavailable } = priceItems(products, wanted, deals, ctx.nowMs);
  const tip = cleanTip(b.tip, ps);
  let coupon = null, couponError = null;
  const code = b.couponCode ? normCode(b.couponCode) : '';
  if (b.couponCode) {
    try {
      if (!code) fail(400, 'COUPON_INVALID', 'This coupon code is not valid.');
      const u = ctx.requireUser();
      const [rec, used] = await Promise.all([ctx.db.get(`coupons/${code}`), ctx.db.get(`couponRedemptions/${code}/${u.uid}/count`)]);
      coupon = applyCoupon(rec, code, { subtotal: bill({ lines: items, settings: ps }).subtotal, nowMs: ctx.nowMs, usedByUser: Number(used || 0) });
    } catch (e) {
      if (!e.code) throw e;
      couponError = { code: e.code, message: e.message };
    }
  }
  const amounts = bill({ lines: items, settings: ps, coupon, tip });
  return json({ success: true, ...amounts, items: items.map(publicLine), unavailable, coupon, couponError });
}

const publicLine = (it) => { const o = { ...it }; delete o.stockPath; delete o.stockTracked; return o; };

/** Coupons the store lists in the cart. Codes marked hidden are not listed but still work. */
async function listCoupons(ctx) {
  const all = await ctx.db.get('coupons');
  const out = [];
  for (const [code, c] of Object.entries(all || {})) {
    if (!c || c.active === false || c.hidden === true) continue;
    if (c.expiresAt && Number(c.expiresAt) <= ctx.nowMs) continue;
    if (c.startsAt && Number(c.startsAt) > ctx.nowMs) continue;
    if (c.totalLimit && Number(c.usedCount || 0) >= Number(c.totalLimit)) continue;
    out.push({ code, type: c.type, value: Number(c.value || 0), maxDiscount: Number(c.maxDiscount || 0), minOrder: Number(c.minOrder || 0),
      expiresAt: Number(c.expiresAt || 0), description: cleanText(c.description, 120), descriptionTe: cleanText(c.descriptionTe, 120), perUserLimit: Math.max(1, Number(c.perUserLimit || 1)) });
  }
  if (ctx.user) {
    const used = await Promise.all(out.map(c => ctx.db.get(`couponRedemptions/${c.code}/${ctx.user.uid}/count`).catch(() => 0)));
    out.forEach((c, i) => { c.used = Number(used[i] || 0) >= c.perUserLimit; });
  }
  out.sort((a, b) => a.minOrder - b.minOrder);
  return json({ success: true, coupons: out.slice(0, 20) });
}

/** "Notify me" for an out-of-stock product. The 5-minute job sends a notification when it is back. */
async function notifyMe(ctx) {
  const u = ctx.requireUser();
  const id = requireKey(ctx.body.productId, 'product');
  await rateLimit(ctx, 'notify-me', u.uid, 40, 3600);
  const on = ctx.body.on !== false;
  const p = await ctx.db.get(`products/${id}/name`);
  if (on && !p) fail(404, 'NOT_FOUND', 'Product not found');
  await ctx.db.update({ [`stockAlerts/${id}/${u.uid}`]: on ? ctx.nowMs : null, [`users/${u.uid}/stockAlerts/${id}`]: on ? ctx.nowMs : null });
  return json({ success: true, on });
}

/** Older orders still waiting for a confirmation code (from before codes were removed) can be cancelled. */
async function cancelUnconfirmed(ctx) {
  const u = ctx.requireUser();
  const key = requireKey(ctx.body.pushKey, 'order');
  const order = await loadOrder(ctx, key);
  if (order.uid !== u.uid) fail(403, 'FORBIDDEN', 'This is not your order.');
  if (order.status !== 'pending_confirmation') fail(400, 'BAD_STATE', 'Only unconfirmed orders can be cancelled here.');
  const paths = orderUpdate(ctx, key, order, { status: 'cancelled', paymentStatus: 'cod_cancelled', cancelReason: 'Cancelled by customer before confirmation', cancelledAt: new Date(ctx.nowMs).toISOString() }, 'cancelled_by_customer');
  paths[`orderConfirmationOtps/${key}`] = null;
  await ctx.db.update(paths);
  await restoreStock(ctx, order);
  return json({ success: true });
}

async function cancelOrder(ctx) {
  const u = ctx.requireUser();
  const key = requireKey(ctx.body.pushKey || ctx.body.orderId, 'order');
  const reason = cleanText(ctx.body.reason, 200);
  const order = await loadOrder(ctx, key);
  const isCustomer = order.uid === u.uid;
  let isStaffManager = false;
  if (!isCustomer) { await ctx.requirePerm('orders.manage'); isStaffManager = true; }
  if (order.status === 'cancelled') return json({ success: true, alreadyCancelled: true });
  if (FINAL_STATUSES.includes(order.status)) fail(400, 'CANNOT_CANCEL', 'This order is already completed.');
  if (!isStaffManager && !CUSTOMER_CANCELLABLE.includes(order.status)) {
    fail(400, 'CANNOT_CANCEL', 'Packing has already started, so this order can no longer be cancelled here. Please call the store.');
  }
  if (isStaffManager && reason.length < 3) fail(400, 'REASON_REQUIRED', 'Please enter a cancellation reason.');
  const legacyPaid = order.paymentStatus === 'paid';
  const fields = {
    status: 'cancelled', cancelledAt: new Date(ctx.nowMs).toISOString(), cancelReason: reason || 'Cancelled by customer',
    cancelledBy: isStaffManager ? 'store' : 'customer', paymentStatus: legacyPaid ? 'refund_manual_check_needed' : 'cod_cancelled',
    claimedByUid: null
  };
  const paths = orderUpdate(ctx, key, order, fields, { event: isStaffManager ? 'cancelled_by_store' : 'cancelled_by_customer', reason: fields.cancelReason });
  paths[`deliveryOtps/${key}`] = null;
  paths[`orderConfirmationOtps/${key}`] = null;
  await ctx.db.update(paths);
  await restoreStock(ctx, order);
  await releaseCoupon(ctx, order, key);
  if (isStaffManager) await ctx.audit('CANCEL_ORDER', { orderId: order.id, orderKey: key, details: fields.cancelReason });
  if (legacyPaid) await ctx.alert('legacy_refund', `Order #${order.id} was prepaid online (legacy). Refund it manually from the payment dashboard.`, { orderKey: key, orderId: order.id });
  await ctx.notifyCustomer(order, 'cancelled');
  return json({ success: true, orderId: order.id });
}

/** 1–5 stars and an optional comment, once per delivered order (within 30 days). Low ratings alert the store. */
async function rateOrder(ctx) {
  const u = ctx.requireUser();
  const key = requireKey(ctx.body.pushKey, 'order');
  const stars = Number(ctx.body.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) fail(400, 'INVALID_RATING', 'Choose from 1 to 5 stars.');
  const comment = cleanText(ctx.body.comment, 300);
  await rateLimit(ctx, 'rate', u.uid, 20, 3600, 'Too many ratings. Please try again later.');
  const order = await loadOrder(ctx, key);
  if (order.uid !== u.uid) fail(403, 'FORBIDDEN', 'This is not your order.');
  if (order.status !== 'delivered') fail(400, 'NOT_DELIVERED', 'You can rate an order after it is delivered.');
  const deliveredMs = Number(order.deliveredAtMs) || Date.parse(order.deliveredAt) || 0;
  if (deliveredMs && ctx.nowMs - deliveredMs > 30 * 86400000) fail(400, 'TOO_LATE', 'Ratings are open for 30 days after delivery.');
  const rating = { stars, ...(comment ? { comment } : {}), at: ctx.nowMs, ...(order.deliveredByUid ? { workerUid: order.deliveredByUid } : {}) };
  if (!(await ctx.db.createIfAbsent(`orders/${key}/rating`, rating))) fail(409, 'ALREADY_RATED', 'You have already rated this order. Thank you!');
  if (stars <= 2) await ctx.alert('low_rating', `Order #${order.id} was rated ${stars}/5${comment ? ': ' + comment : ''}`, { orderKey: key, orderId: order.id, severity: 'high' });
  return json({ success: true, rating });
}

async function viewDeliveryCode(ctx) {
  const u = ctx.requireUser();
  const key = requireKey(ctx.body.pushKey, 'order');
  const order = await loadOrder(ctx, key);
  if (order.uid !== u.uid) fail(403, 'FORBIDDEN', 'This is not your order.');
  if (order.status !== 'out_for_delivery') fail(400, 'NOT_AVAILABLE', 'The delivery code is available when your order is out for delivery and our partner has arrived.');
  const rec = await ctx.db.get(`deliveryOtps/${key}`);
  if (!rec || ctx.nowMs > rec.expiresAt) fail(404, 'NOT_YET', 'Your delivery code will appear here when our delivery partner reaches your address.');
  const code = ctx.env.OTP_SEAL_KEY ? await openString(ctx.env.OTP_SEAL_KEY, rec.sealed) : null;
  if (!code) fail(503, 'CODE_UNAVAILABLE', 'Your code could not be shown. Ask the delivery partner to tap "Make a new code", then open this again.');
  return json({ success: true, code, expiresAt: rec.expiresAt });
}

async function deleteAccount(ctx) {
  const u = ctx.requireUser();
  if (ctx.body.confirm !== true) fail(400, 'CONFIRM_REQUIRED', 'Please confirm account deletion.');
  const mine = await ctx.db.query('orders', { orderBy: 'uid', equalTo: u.uid });
  const active = Object.values(mine).filter(o => ['pending_confirmation', 'placed', 'accepted', 'packing', 'packed', 'out_for_delivery'].includes(o.status));
  if (active.length) fail(409, 'ACTIVE_ORDER', 'You have an order in progress. You can delete your account after it is delivered or cancelled.');
  const paths = { [`users/${u.uid}`]: null, [`orderRequests/${u.uid}`]: null, [`customerIndex/${u.uid}`]: null };
  for (const [k, o] of Object.entries(mine)) {
    // Order records are kept for accounting; remove precise location and mark the account as deleted.
    paths[`orders/${k}/customer/geo`] = null;
    paths[`orders/${k}/customerAccountDeleted`] = true;
    if (o.userEmail) paths[`orders/${k}/userEmail`] = null;
  }
  paths[`deletionLog/${newId('del')}`] = { at: ctx.nowMs, orders: Object.keys(mine).length, via: 'app' };
  await ctx.db.update(paths);
  if (ctx.deleteAuthUser) await ctx.deleteAuthUser(u.uid).catch(e => console.warn('[delete] auth user', e.message));
  return json({ success: true });
}
