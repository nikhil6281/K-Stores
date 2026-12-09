// Customer list for the admin panel. One small record per customer at customerIndex/{uid}
// ({name, email, phone, joinedAt, lastLoginAt, orders, delivered, spent, lastOrderAt}), kept up to date
// by the API so the list never has to read every customer's cart, inbox and addresses.
// Built once from existing data the first time it is needed (adds data only; nothing is changed or removed).
import { money } from './util.js';

export const INDEX_VERSION = 1;
const ACTIVE_OR_DONE = (o) => o && o.status !== 'payment_pending';

async function touch(ctx, uid, fn) {
  if (!uid) return;
  try { await ctx.db.transaction(`customerIndex/${uid}`, fn); } catch (e) { console.warn('[customers]', e.message); }
}

/** Sign-in / profile sync. */
export function noteProfile(ctx, uid, p) {
  return touch(ctx, uid, (cur) => {
    const c = cur || {};
    return { ...c, ...(p.name ? { name: p.name } : {}), ...(p.email ? { email: p.email } : {}), joinedAt: c.joinedAt || p.createdAt || ctx.nowMs, lastLoginAt: ctx.nowMs, orders: c.orders || 0, delivered: c.delivered || 0, spent: c.spent || 0 };
  });
}

/** A new order was placed. */
export function noteOrder(ctx, uid, order) {
  return touch(ctx, uid, (cur) => {
    const c = cur || {};
    return { ...c, name: c.name || order.customer?.name || null, phone: order.customer?.phone || c.phone || null, joinedAt: c.joinedAt || ctx.nowMs, orders: (c.orders || 0) + 1, lastOrderAt: ctx.nowMs, delivered: c.delivered || 0, spent: c.spent || 0 };
  });
}

/** An order was delivered and paid. A deleted account is never re-created. */
export function noteDelivered(ctx, uid, collected) {
  return touch(ctx, uid, (cur) => (cur ? { ...cur, delivered: (cur.delivered || 0) + 1, spent: money((cur.spent || 0) + (Number(collected) || 0)) } : undefined));
}

/** Builds the whole index from users and orders. Used once (and by "Recount" in the admin panel). */
export async function rebuildCustomerIndex(ctx) {
  const [users, orders] = await Promise.all([ctx.db.get('users'), ctx.db.get('orders')]);
  const idx = {};
  for (const [uid, u] of Object.entries(users || {})) {
    if (!u || typeof u !== 'object') continue;
    const p = u.profile || {};
    const addr = Object.values(u.addresses || {}).find(a => a && a.isDefault) || Object.values(u.addresses || {})[0];
    idx[uid] = { name: p.name || addr?.name || null, email: p.email || null, phone: addr?.phone || null, joinedAt: Date.parse(p.createdAt || '') || null, lastLoginAt: Date.parse(p.lastLoginAt || '') || null, orders: 0, delivered: 0, spent: 0 };
  }
  for (const o of Object.values(orders || {})) {
    if (!ACTIVE_OR_DONE(o) || !o.uid || o.customerAccountDeleted) continue;
    const c = idx[o.uid] || (idx[o.uid] = { name: o.customer?.name || null, email: o.userEmail || null, phone: null, joinedAt: null, lastLoginAt: null, orders: 0, delivered: 0, spent: 0 });
    const at = Number(o.createdAtMs) || Date.parse(o.createdAt || '') || 0;
    c.orders++;
    if (at >= (c.lastOrderAt || 0)) { c.lastOrderAt = at; c.phone = o.customer?.phone || c.phone; c.name = c.name || o.customer?.name || null; }
    if (o.status === 'delivered') { c.delivered++; c.spent = money(c.spent + (Number(o.paymentCollection?.collected ?? o.codCollected ?? o.amountDue ?? o.total) || 0)); }
    if (!c.joinedAt || (at && at < c.joinedAt)) c.joinedAt = at || c.joinedAt;
  }
  for (const c of Object.values(idx)) for (const k of Object.keys(c)) if (c[k] === null) delete c[k];
  await ctx.db.put('customerIndex', idx);
  await ctx.db.put('meta/customerIndex', { version: INDEX_VERSION, builtAt: ctx.nowMs, count: Object.keys(idx).length });
  return idx;
}

/** The index, built first if it has never been built. */
export async function customerIndex(ctx) {
  const meta = await ctx.db.get('meta/customerIndex');
  if (!meta || meta.version !== INDEX_VERSION) return rebuildCustomerIndex(ctx);
  return (await ctx.db.get('customerIndex')) || {};
}
