// Notifications: customer push + in-app inbox, and staff push for the worker and admin panels.
// All texts are short and in English. A push only goes to devices that turned notifications on;
// the customer's inbox gets every order update either way.
import { newId } from './util.js';
import { roleOf, can } from '../app.js';

const MAX_TOKENS = 5;

/** Order updates, as [title, body(order)]. */
export const ORDER_TEXT = {
  placed: ['Order placed', (o) => `We got order #${o.id} (₹${o.total}). Pay by cash or UPI on delivery.`],
  accepted: ['Order accepted', (o) => `The store accepted order #${o.id}.`],
  packing: ['Packing your order', (o) => `Order #${o.id} is being packed.`],
  packed: ['Order packed', (o) => `Order #${o.id} is packed and will leave soon.`],
  out_for_delivery: ['Out for delivery', (o) => `Order #${o.id} is on the way.`],
  arrived: ['Delivery partner is here', (o) => `Open the app to see the delivery code for order #${o.id}.`],
  delivered: ['Delivered', (o) => `Order #${o.id} was delivered. Thank you!`],
  cancelled: ['Order cancelled', (o) => `Order #${o.id} was cancelled. Nothing to pay.`]
};

/** [key, token, app] for each stored device, newest first. */
function tokensOf(rec) {
  return Object.entries(rec || {})
    .map(([k, v]) => [k, typeof v === 'string' ? v : v && v.token, (v && v.app) || '', Number(v && (v.updatedAt && Date.parse(v.updatedAt) || v.updatedAt)) || 0])
    .filter(([, t]) => typeof t === 'string' && t)
    .sort((a, b) => b[3] - a[3]);
}

/** FCM says the device is gone (app removed, permission revoked, token rotated). */
async function isDeadToken(r) {
  if (!r) return false;
  if (r.status === 404) return true;
  if (r.status === 400 && typeof r.clone === 'function') {
    const t = await r.clone().text().catch(() => '');
    return /UNREGISTERED|registration token/i.test(t);
  }
  return false;
}

/** Sends one message to each device and removes devices FCM reports as gone. Returns the number sent. */
async function sendToDevices(ctx, entries, msg, basePath) {
  if (!ctx.sendPush) return 0;
  let sent = 0;
  const dead = {};
  for (const [k, t] of entries.slice(0, MAX_TOKENS)) {
    const r = await ctx.sendPush(t, msg).catch(() => null);
    if (r && r.ok !== false) sent++;
    else if (await isDeadToken(r)) dead[`${basePath}/${k}`] = null;
  }
  if (Object.keys(dead).length) await ctx.db.update(dead).catch(() => {});
  return sent;
}

/** Adds a message to a customer's in-app inbox. */
export const INBOX_MAX = 50;

export async function addToInbox(ctx, uid, n) {
  const rec = { title: String(n.title).slice(0, 80), body: String(n.body).slice(0, 240), type: n.type || 'general', url: n.url || './', at: ctx.nowMs, read: false };
  if (n.orderId) rec.orderId = String(n.orderId);
  await ctx.db.put(`users/${uid}/inbox/${newId('nt')}`, rec).catch(() => {});
}

/**
 * Notifies a customer. `kind` 'order' respects the order-updates switch, 'offer' needs the offers
 * switch on. The message also goes to the inbox (offers only when the customer opted in).
 */
export async function pushToUser(ctx, uid, msg, kind = 'order', { inbox = true } = {}) {
  if (!uid) return 0;
  const user = await ctx.db.get(`users/${uid}`);
  if (!user) return 0; // deleted account: never re-create it
  const prefs = user.notificationPreferences || {};
  if (kind === 'offer' && prefs.offersAndReminders !== true) return 0;
  if (inbox) {
    await addToInbox(ctx, uid, msg);
    // Keep the inbox small: the newest INBOX_MAX entries (ids sort by time).
    const keys = Object.keys(user.inbox || {}).sort();
    const drop = keys.slice(0, Math.max(0, keys.length + 1 - INBOX_MAX));
    if (drop.length) await ctx.db.update(Object.fromEntries(drop.map(k => [`users/${uid}/inbox/${k}`, null]))).catch(() => {});
  }
  if (kind === 'order' && prefs.orderUpdates === false) return 0;
  return sendToDevices(ctx, tokensOf(user.fcmTokens), msg, `users/${uid}/fcmTokens`);
}

/** A customer's order moved to `status`: inbox + push. */
export async function notifyOrder(ctx, order, status) {
  const m = ORDER_TEXT[status];
  if (!order || !order.uid || !m) return 0;
  return pushToUser(ctx, order.uid, {
    title: m[0], body: m[1](order), url: `./?order=${encodeURIComponent(order.id)}#orders`,
    orderId: order.id, tag: `sri-sai-order-${order.id}`, type: 'order_status_update'
  }, 'order');
}

/**
 * Pushes to staff devices registered in the worker or admin panel (staffTokens/{uid}/{key}).
 * who = { app: 'worker' | 'admin', perm, uids?, onlineOnly? }. Only active staff (or the owner) receive it.
 */
export async function pushToStaff(ctx, who, msg) {
  if (!ctx.sendPush) return 0;
  const [staff, admins, all] = await Promise.all([ctx.db.get('staff'), ctx.db.get('admins'), ctx.db.get('staffTokens')]);
  let sent = 0;
  for (const [uid, rec] of Object.entries(all || {})) {
    if (who.uids && !who.uids.includes(uid)) continue;
    const isOwner = admins?.[uid] === true;
    const s = staff?.[uid];
    if (!isOwner && !(s && s.active === true)) continue;
    if (who.perm && !can({ role: isOwner ? 'owner' : roleOf(s) }, who.perm)) continue;
    if (who.onlineOnly && !isOwner && s?.shift?.status !== 'online') continue;
    const entries = tokensOf(rec).filter(([, , app]) => !who.app || app === who.app);
    if (!entries.length) continue;
    const url = msg.url || (who.app === 'admin' ? './admin.html#orders' : './worker.html');
    sent += await sendToDevices(ctx, entries, { ...msg, url, type: msg.type || 'staff' }, `staffTokens/${uid}`);
  }
  return sent;
}

/** New order: available workers (online) and the admin panel. */
export async function notifyNewOrder(ctx, order) {
  const where = String(order.customer?.landmark || order.customer?.pin || '').slice(0, 40);
  const body = `#${order.id} · ₹${order.total}${where ? ' · ' + where : ''}`;
  await Promise.allSettled([
    pushToStaff(ctx, { app: 'worker', perm: 'staff.pack', onlineOnly: true }, { title: 'New order available', body, tag: 'sri-sai-pool', type: 'new_order' }),
    pushToStaff(ctx, { app: 'admin', perm: 'orders.manage' }, { title: 'New order', body, tag: `sri-sai-admin-${order.id}`, type: 'new_order' })
  ]);
}
