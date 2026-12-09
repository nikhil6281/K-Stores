// Server-side pricing: product sizes (variants), deals of the day, coupons, fees and tips.
// The browser shows the same numbers, but only these functions decide what an order costs.
import { fail, money, cleanText, isSafeKey } from './util.js';

/** Active sizes of a product, sorted. Returns [] for a product sold as one unit. */
export function variantsOf(p) {
  const out = [];
  for (const [vid, v] of Object.entries((p && p.variants) || {})) {
    if (!v || typeof v !== 'object' || v.active === false || !isSafeKey(vid)) continue;
    const price = money(v.price);
    if (!(price > 0)) continue;
    out.push({ id: vid, label: cleanText(v.label, 30), price, mrp: Math.max(price, money(v.mrp || v.price)), stockQty: typeof v.stockQty === 'number' ? v.stockQty : undefined, sortOrder: Number(v.sortOrder || 0) });
  }
  return out.sort((a, b) => a.sortOrder - b.sortOrder || a.price - b.price);
}

/** A live deal for this product (and size), or null. */
export function dealFor(deals, productId, variantId, nowMs) {
  const d = deals && deals[productId];
  if (!d || d.active === false) return null;
  if (!(Number(d.endsAt) > nowMs) || (d.startsAt && Number(d.startsAt) > nowMs)) return null;
  if ((d.variantId || '') !== (variantId || '')) return null;
  const price = money(d.price);
  return price > 0 ? { price, endsAt: Number(d.endsAt) } : null;
}

/**
 * Resolves one cart line to {price, mrp, unit, label, stockPath, stockQty} or null if not sellable.
 * Prices are never below 0; a deal only lowers the price.
 */
export function resolveLine(p, productId, variantId, deals, nowMs) {
  if (!p || p.archived === true || p.inStock === false) return null;
  const vs = variantsOf(p);
  let base;
  if (vs.length) {
    const v = vs.find(x => x.id === variantId);
    if (!v) return null;
    base = { price: v.price, mrp: v.mrp, label: v.label, unit: v.label, stockQty: v.stockQty, stockPath: typeof v.stockQty === 'number' ? `variants/${v.id}/stockQty` : null, variantId: v.id };
    if (base.stockPath === null && typeof p.stockQty === 'number') { base.stockQty = p.stockQty; base.stockPath = 'stockQty'; }
  } else {
    if (variantId) return null;
    const price = money(p.price);
    if (!(price > 0)) return null;
    base = { price, mrp: Math.max(price, money(p.mrp || p.price)), label: '', unit: cleanText(p.unit, 30), stockQty: typeof p.stockQty === 'number' ? p.stockQty : undefined, stockPath: typeof p.stockQty === 'number' ? 'stockQty' : null, variantId: '' };
  }
  const deal = dealFor(deals, productId, base.variantId, nowMs);
  if (deal && deal.price < base.price) { base.price = deal.price; base.dealEndsAt = deal.endsAt; }
  return base;
}

/** Validates a coupon for a user and an items total. Returns {code, discount, freeDelivery, description}. */
export function applyCoupon(coupon, code, { subtotal, nowMs, usedByUser = 0 }) {
  if (!coupon || coupon.active === false) fail(400, 'COUPON_INVALID', 'This coupon code is not valid.');
  if (coupon.startsAt && Number(coupon.startsAt) > nowMs) fail(400, 'COUPON_NOT_STARTED', 'This coupon is not active yet.');
  if (coupon.expiresAt && Number(coupon.expiresAt) <= nowMs) fail(400, 'COUPON_EXPIRED', 'This coupon has expired.');
  const minOrder = money(coupon.minOrder || 0);
  if (subtotal < minOrder) fail(400, 'COUPON_MIN_ORDER', `Add items worth ₹${money(minOrder - subtotal)} more to use ${code} (minimum order ₹${minOrder}).`, { minOrder });
  const perUser = Math.max(1, Number(coupon.perUserLimit || 1));
  if (usedByUser >= perUser) fail(400, 'COUPON_USED', perUser === 1 ? 'You have already used this coupon.' : `You have already used this coupon ${perUser} times.`);
  if (coupon.totalLimit && Number(coupon.usedCount || 0) >= Number(coupon.totalLimit)) fail(400, 'COUPON_EXHAUSTED', 'This coupon has been fully used.');
  let discount = 0, freeDelivery = false;
  if (coupon.type === 'percent') {
    discount = money(subtotal * Math.min(90, Math.max(0, Number(coupon.value) || 0)) / 100);
    if (coupon.maxDiscount) discount = Math.min(discount, money(coupon.maxDiscount));
  } else if (coupon.type === 'flat') {
    discount = Math.min(money(coupon.value), subtotal);
  } else if (coupon.type === 'free_delivery') {
    freeDelivery = true;
  } else fail(400, 'COUPON_INVALID', 'This coupon code is not valid.');
  return { code, type: coupon.type, percent: coupon.type === 'percent' ? Number(coupon.value) : 0, maxDiscount: Number(coupon.maxDiscount || 0), discount: money(discount), freeDelivery, description: cleanText(coupon.description, 120) };
}

/** Coupon codes are letters and digits, 3–20 characters, stored upper-case. */
export function normCode(c) {
  const s = String(c || '').trim().toUpperCase();
  return /^[A-Z0-9]{3,20}$/.test(s) ? s : '';
}

/**
 * Builds the bill. lines: [{price, quantity, mrp}]. Returns all amounts the order stores.
 * Free delivery is decided on the items total before the coupon, as the cart shows it.
 */
export function bill({ lines, settings, coupon = null, tip = 0 }) {
  let subtotal = 0, mrpTotal = 0;
  for (const l of lines) { subtotal += l.price * l.quantity; mrpTotal += l.mrp * l.quantity; }
  subtotal = money(subtotal); mrpTotal = money(mrpTotal);
  const discount = coupon ? Math.min(coupon.discount, subtotal) : 0;
  const deliveryFee = subtotal === 0 || subtotal >= settings.freeDeliveryThreshold || (coupon && coupon.freeDelivery) ? 0 : money(settings.deliveryFee);
  const handlingFee = subtotal > 0 ? money(settings.handlingFee || 0) : 0;
  const t = money(tip);
  const total = money(subtotal - discount + deliveryFee + handlingFee + t);
  return { subtotal, mrpTotal, savings: money(mrpTotal - subtotal + discount), discount: money(discount), deliveryFee, handlingFee, tip: t, total };
}

/** A tip must be one of the store's tip options (or 0). */
export function cleanTip(raw, settings) {
  const v = money(raw || 0);
  if (!v) return 0;
  if (settings.tipEnabled === false) fail(400, 'TIP_DISABLED', 'Tips are not enabled.');
  if (!(settings.tipOptions || []).map(Number).includes(v) || v > 500) fail(400, 'INVALID_TIP', 'Please choose a tip from the options shown.');
  return v;
}
