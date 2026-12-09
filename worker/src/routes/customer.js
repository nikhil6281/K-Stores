// Customer-facing endpoints: catalog, COD order placement, cancellation, delivery code, account and profile.
import { json } from '../app.js';
import { fail, cleanText, phone10, money, newId, humanOrderId, isSafeKey, requireKey, randomHex, openString } from '../lib/util.js';
import { orderUpdate, loadOrder, restoreStock, CUSTOMER_CANCELLABLE, FINAL_STATUSES, poolEntry } from '../lib/orders.js';
import { rateLimit } from '../lib/ratelimit.js';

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
    announcementTe: typeof s.announcementTe === 'string' ? s.announcementTe.slice(0, 200) : ''
  };
}

export function customerRoutes(api) {
  api.get('/api/catalog', async (ctx) => {
    const [products, categories, settings] = await Promise.all([ctx.db.get('products'), ctx.db.get('categories'), ctx.db.get('settings')]);
    const out = {};
    for (const [id, p] of Object.entries(products || {})) {
      if (!p || typeof p !== 'object' || p.archived === true) continue;
      out[id] = {
        id, name: p.name || '', nameTe: p.nameTe || '', keywords: p.keywords || '', price: Number(p.price) || 0,
        mrp: Number(p.mrp) || Number(p.price) || 0, unit: p.unit || '', categoryId: p.categoryId || p.category || '',
        inStock: p.inStock !== false && !(typeof p.stockQty === 'number' && p.stockQty <= 0),
        image: p.image || '', hasImage: p.hasImage === true, imageVersion: p.imageVersion || 1,
        bestseller: p.bestseller === true, sortOrder: Number(p.sortOrder || 0)
      };
    }
    return new Response(JSON.stringify({ version: ctx.nowMs, products: out, categories: categories || {}, settings: publicSettings(settings || {}) }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300' }
    });
  }, { skipAppCheck: true });

  api.post('/api/create-order', createOrder);
  api.post('/api/order/cancel-unconfirmed', cancelUnconfirmed);
  api.post('/api/cancel-order', cancelOrder);
  api.post('/api/order/delivery-code', viewDeliveryCode);
  api.post('/api/account/delete', deleteAccount);
  api.post('/api/account/profile/sync', syncProfile);
  api.post('/api/record-offer-open', async (ctx) => {
    const u = ctx.requireUser();
    const offerId = requireKey(ctx.body.offerId, 'offerId');
    await ctx.db.put(`users/${u.uid}/offerHistory/${offerId}/openedAt`, new Date(ctx.nowMs).toISOString());
    return json({ success: true });
  });
}

const LOGIN_METHOD = { 'google.com': 'google', password: 'password', custom: 'email_otp' };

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
  const wanted = new Map();
  for (const it of b.items) {
    const id = it && it.id;
    const q = Number(it && it.quantity);
    if (!isSafeKey(id) || !Number.isInteger(q) || q < 1 || q > 50) fail(400, 'INVALID_ITEMS', 'Invalid item or quantity in cart.');
    wanted.set(id, Math.min(50, (wanted.get(id) || 0) + q));
  }
  const c = b.customer || {};
  const customer = {
    name: cleanText(c.name, 60), phone: phone10(c.phone), address: cleanText(c.address, 300),
    landmark: cleanText(c.landmark, 60), notes: cleanText(c.notes, 200), scheduledSlot: cleanText(c.scheduledSlot, 40) || null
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

  const [products, settingsRaw] = await Promise.all([ctx.db.get('products'), ctx.db.get('settings')]);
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
  let subtotal = 0, mrpTotal = 0;
  const items = [];
  const unavailable = [];
  for (const [id, quantity] of wanted) {
    const p = products && products[id];
    if (!p || p.archived === true || p.inStock === false || (typeof p.stockQty === 'number' && p.stockQty < quantity)) {
      unavailable.push({ id, name: p ? p.name : 'Item', available: p && typeof p.stockQty === 'number' ? Math.max(0, p.stockQty) : 0 });
      continue;
    }
    const price = money(p.price);
    if (!(price > 0)) { unavailable.push({ id, name: p.name, available: 0 }); continue; }
    subtotal += price * quantity;
    mrpTotal += money(p.mrp || p.price) * quantity;
    items.push({ id, name: cleanText(p.name, 120), nameTe: cleanText(p.nameTe, 120), price, mrp: money(p.mrp || p.price), quantity, unit: cleanText(p.unit, 30), ...(typeof p.stockQty === 'number' ? { stockTracked: true } : {}) });
  }
  if (unavailable.length) fail(409, 'OUT_OF_STOCK', `${unavailable.map(x => x.name).join(', ')} ${unavailable.length > 1 ? 'are' : 'is'} no longer available in the requested quantity.`, { unavailable });
  subtotal = money(subtotal);
  if (subtotal < ps.minOrderValue) fail(400, 'MIN_ORDER_NOT_MET', `Minimum order value is ₹${ps.minOrderValue}. Add ₹${money(ps.minOrderValue - subtotal)} more.`);
  const deliveryFee = subtotal >= ps.freeDeliveryThreshold ? 0 : money(ps.deliveryFee);
  const total = money(subtotal + deliveryFee);
  if (b.expectedTotal !== undefined && money(b.expectedTotal) !== total) {
    fail(409, 'PRICE_CHANGED', `Prices were updated. Your new total is ₹${total}. Please review and confirm again.`, { subtotal, deliveryFee, total, items });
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
  try {
    for (const it of items.filter(i => i.stockTracked)) {
      const r = await ctx.db.transaction(`products/${it.id}/stockQty`, (q) => (typeof q === 'number' && q >= it.quantity ? q - it.quantity : undefined));
      if (!r.committed) fail(409, 'OUT_OF_STOCK', `${it.name} just went out of stock.`, { unavailable: [{ id: it.id, name: it.name, available: Math.max(0, Number(r.value) || 0) }] });
      reserved.push(it);
      if (r.value === 0) await ctx.db.put(`products/${it.id}/inStock`, false);
    }
  } catch (e) {
    for (const it of reserved) await ctx.db.transaction(`products/${it.id}/stockQty`, (q) => (typeof q === 'number' ? q + it.quantity : undefined)).catch(() => {});
    await ctx.db.remove(reqPath).catch(() => {});
    throw e;
  }

  const pushKey = `ord_${ctx.nowMs}_${randomHex(3)}`;
  const nowIso = new Date(ctx.nowMs).toISOString();
  const order = {
    id: humanOrderId(ctx.nowMs), uid: u.uid, userEmail: u.email || '', customer, items,
    subtotal, mrpTotal: money(mrpTotal), savings: money(mrpTotal - subtotal), deliveryFee, total, amountDue: total,
    paymentMethod: 'cod', paymentStatus: 'cod_pending', paymentOptions: ['cash', 'upi'],
    status: 'placed', requestId, source: cleanText(b.source, 10) || 'web',
    createdAt: nowIso, createdAtMs: ctx.nowMs, updatedAt: nowIso, timeline: { created: ctx.nowMs }
  };
  order.timeline.placed = ctx.nowMs;
  const paths = {
    [`orders/${pushKey}`]: order,
    [reqPath]: { state: 'created', pushKey, at: ctx.nowMs },
    [`orderPool/${pushKey}`]: poolEntry(order, pushKey)
  };

  await ctx.db.update(paths);
  await ctx.notifyCustomer(order, 'placed');
  return json({ success: true, orderId: order.id, pushKey, total, subtotal, deliveryFee, status: order.status, pendingConfirmation: false });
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
    fail(400, 'CANNOT_CANCEL', 'Your order is already packed or on the way. Please call the store to cancel.');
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
  if (isStaffManager) await ctx.audit('CANCEL_ORDER', { orderId: order.id, orderKey: key, details: fields.cancelReason });
  if (legacyPaid) await ctx.alert('legacy_refund', `Order #${order.id} was prepaid online (legacy). Refund it manually from the payment dashboard.`, { orderKey: key, orderId: order.id });
  await ctx.notifyCustomer(order, 'cancelled');
  return json({ success: true, orderId: order.id });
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
  const paths = { [`users/${u.uid}`]: null, [`orderRequests/${u.uid}`]: null };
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
