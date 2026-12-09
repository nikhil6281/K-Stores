// Order state machine and shared order helpers.
import { fail, money, newId, phone10, cleanText } from './util.js';

export const ACTIVE_STATUSES = ['placed', 'accepted', 'packing', 'packed', 'out_for_delivery'];
export const CUSTOMER_CANCELLABLE = ['pending_confirmation', 'placed', 'accepted']; // not once packing has started
export const FINAL_STATUSES = ['delivered', 'cancelled', 'expired'];

/** Allowed forward transitions (server-enforced). */
export const TRANSITIONS = {
  placed: ['accepted'],
  accepted: ['packing'],
  packing: ['packed'],
  packed: ['out_for_delivery'],
  out_for_delivery: ['delivered', 'packed'] // 'packed' = returned to store after a failed attempt
};

/**
 * The customer can call the worker handling the order only while it is being packed, is packed or is
 * out for delivery (owner's decision). The worker's name and phone are copied from their staff record
 * then, and removed from the order as soon as it leaves those steps or changes hands.
 */
export const CONTACT_STATUSES = ['packing', 'packed', 'out_for_delivery'];
const handlerUid = (o) => (o.status === 'out_for_delivery' ? (o.deliveryBy?.uid || o.claimedByUid) : o.claimedByUid) || null;

/** Adds workerContact to `fields` when the order will need it (call before orderUpdate). */
export async function withContact(ctx, order, fields) {
  const next = { ...order, ...fields };
  const uid = CONTACT_STATUSES.includes(next.status) ? handlerUid(next) : null;
  if (!uid || order.workerContact?.uid === uid) return fields;
  const s = uid === ctx.actor?.uid && ctx.actor.staff ? ctx.actor.staff : await ctx.db.get(`staff/${uid}`);
  const phone = phone10(s?.phone);
  fields.workerContact = { uid, name: cleanText(s?.name, 60) || 'Delivery partner', ...(phone ? { phone } : {}) };
  return fields;
}

export async function loadOrder(ctx, key) {
  const o = await ctx.db.get(`orders/${key}`);
  if (!o || typeof o !== 'object') fail(404, 'NOT_FOUND', 'Order not found');
  return o;
}

export function itemsOf(order) {
  return Array.isArray(order.items) ? order.items : Object.values(order.items || {});
}

/** Amount the customer owes at the door: available items, minus the coupon, plus delivery, handling fee and tip. */
export function amountDue(order) {
  if (order.paymentMethod && order.paymentMethod !== 'cod') return 0; // legacy prepaid orders
  const unavailable = order.unavailableItems || {};
  let sub = 0;
  itemsOf(order).forEach((it, i) => { if (!unavailable[i]) sub += Number(it.price) * Number(it.quantity); });
  if (sub <= 0) return 0;
  // A percent coupon follows what is actually delivered; a flat coupon keeps its amount (never more than the items).
  let discount = Number(order.discount || 0);
  if (order.couponType === 'percent' && Number(order.couponPercent) > 0) {
    discount = money(sub * Number(order.couponPercent) / 100);
    if (Number(order.couponMaxDiscount) > 0) discount = Math.min(discount, Number(order.couponMaxDiscount));
  }
  discount = Math.min(discount, sub);
  return money(sub - discount + Number(order.deliveryFee || 0) + Number(order.handlingFee || 0) + Number(order.tip || 0));
}

export function poolEntry(order, key) {
  const items = itemsOf(order);
  const addr = String(order.customer?.address || '');
  const pin = (addr.match(/\b5\d{5}\b/) || [''])[0];
  return {
    key,
    id: order.id,
    status: order.status,
    createdAt: order.createdAt,
    createdAtMs: Date.parse(order.createdAt) || 0,
    itemCount: items.reduce((s, it) => s + Number(it.quantity || 0), 0),
    lineCount: items.length,
    total: Number(order.amountDue ?? order.total ?? 0),
    area: String(order.customer?.landmark || pin || '').slice(0, 40),
    scheduledSlot: order.customer?.scheduledSlot || null,
    packedBy: order.packedBy?.name || null
  };
}

/**
 * Builds a multi-path update for orders/{key}: applies `fields`, appends a timeline event and keeps
 * orderPool/{key} in sync. `next` is the merged order used to decide pool membership.
 */
export function orderUpdate(ctx, key, order, fields, event) {
  const paths = {};
  for (const [k, v] of Object.entries(fields)) paths[`orders/${key}/${k}`] = v;
  paths[`orders/${key}/updatedAt`] = new Date(ctx.nowMs).toISOString();
  const next = { ...order, ...fields };
  if (fields.status) paths[`orders/${key}/timeline/${fields.status}`] = ctx.nowMs;
  if (event) {
    const a = ctx.actor || {};
    paths[`orders/${key}/events/${newId('ev')}`] = {
      event, timestamp: new Date(ctx.nowMs).toISOString(), at: ctx.nowMs,
      actor: a.name || (ctx.user ? 'Customer' : 'System'), role: a.role || (ctx.user ? 'customer' : 'system'), uid: a.uid || ctx.user?.uid || 'system',
      ...(typeof event === 'string' ? { event } : event)
    };
  }
  // Worker contact: kept only for the worker handling a packing / packed / out-for-delivery order.
  const want = CONTACT_STATUSES.includes(next.status) ? handlerUid(next) : null;
  if (!want || next.workerContact?.uid !== want) paths[`orders/${key}/workerContact`] = null;
  const inPool = ['placed', 'accepted', 'packed'].includes(next.status) && !next.claimedByUid;
  paths[`orderPool/${key}`] = inPool ? poolEntry(next, key) : null;
  return paths;
}

export function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

/** Restores stock for products that track quantity (used on cancellation before dispatch). */
export async function restoreStock(ctx, order) {
  for (const it of itemsOf(order)) {
    if (!it.stockTracked) continue;
    const path = it.stockPath || 'stockQty';
    await ctx.db.transaction(`products/${it.id}/${path}`, (q) => (typeof q === 'number' ? q + Number(it.quantity) : undefined)).catch(() => {});
    if (path === 'stockQty') await ctx.db.put(`products/${it.id}/inStock`, true).catch(() => {});
  }
}
