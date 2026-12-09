// Owner / admin / manager endpoints: assignment, status control, delivery overrides, staff management, offers.
import { json, can, roleOf, STAFF_ROLES, ROLE_LABELS, ROLE_PERMS } from '../app.js';
import { fail, cleanText, requireKey, money, phone10, newId, sha256Hex } from '../lib/util.js';
import { loadOrder, orderUpdate, amountDue, canTransition, withContact, FINAL_STATUSES } from '../lib/orders.js';
import { recordDelivery, normalizeUpiRef } from './staff.js';
import { pushToStaff, pushToUser } from '../lib/notify.js';
import { customerIndex, rebuildCustomerIndex } from '../lib/customers.js';
import { ordersAround, teamPerformance } from '../lib/performance.js';
import { parseRange } from '../lib/util.js';
import { rateLimit } from '../lib/ratelimit.js';
import { ordersPlaced, salesSummary } from '../lib/sales.js';

async function ownerOrAdmin(ctx) {
  const a = await ctx.requirePerm('orders.manage');
  if (!['owner', 'admin'].includes(a.role)) fail(403, 'FORBIDDEN', 'Only the owner or an admin can do this.');
  return a;
}

/**
 * Old customer accounts for a phone number that can no longer sign in: matched by the number on the
 * profile (or the old phone-login account id), not staff, and with no email sign-in on the account.
 */
async function oldAccountsFor(ctx, p10) {
  const legacyUid = 'usr_p_' + (await sha256Hex(`91${p10}`)).slice(0, 20);
  const [users, staff, admins] = await Promise.all([ctx.db.get('users'), ctx.db.get('staff'), ctx.db.get('admins')]);
  const out = [];
  for (const [uid, u] of Object.entries(users || {})) {
    if (!u || (staff && staff[uid]) || (admins && admins[uid])) continue;
    if (uid !== legacyUid && phone10(u.profile?.phone) !== p10) continue;
    if (ctx.getAuthUser) {
      const au = await ctx.getAuthUser(uid).catch(() => null);
      if (au && au.email) continue; // can still sign in with Google or email
    }
    const orders = await ctx.db.query('orders', { orderBy: 'uid', equalTo: uid });
    const times = Object.values(orders).map(o => Date.parse(o.createdAt) || 0);
    out.push({ uid, name: u.profile?.name || '', createdAt: u.profile?.createdAt || null, addresses: Object.keys(u.addresses || {}).length, orders: times.length, lastOrderAt: times.length ? new Date(Math.max(...times)).toISOString() : null });
  }
  return out;
}

export function adminRoutes(api) {
  const assign = async (ctx) => {
    const a = await ctx.requirePerm('orders.manage');
    const key = requireKey(ctx.body.pushKey, 'order');
    const target = requireKey(ctx.body.staffUid || ctx.body.targetStaffUid, 'worker');
    const order = await loadOrder(ctx, key);
    if (FINAL_STATUSES.includes(order.status) || order.status === 'pending_confirmation') fail(409, 'INVALID_STATE', 'This order cannot be assigned.');
    const s = await ctx.db.get(`staff/${target}`);
    if (!s || s.active !== true || s.linkedUid) fail(400, 'INVALID_STAFF', 'Choose an active worker.');
    const role = roleOf(s);
    if (!['delivery', 'packer'].includes(role)) fail(400, 'INVALID_STAFF', 'Orders can be assigned to delivery or packing staff only.');
    if (['packed', 'out_for_delivery'].includes(order.status) && role !== 'delivery') fail(400, 'INVALID_STAFF', 'Packed orders must go to a delivery worker.');
    const worker = { uid: target, name: s.name || 'Staff', role };
    const fields = { claimedByUid: target, claimedBy: worker, claimedAt: new Date(ctx.nowMs).toISOString(), assignedBy: a.name };
    if (order.status === 'placed') fields.status = 'accepted';
    if (order.status === 'out_for_delivery') { fields.deliveryBy = worker; fields.arrivedAt = null; }
    await withContact(ctx, order, fields);
    const paths = orderUpdate(ctx, key, order, fields, { event: 'assigned', to: worker.name, from: order.claimedBy?.name || null, reason: cleanText(ctx.body.reason, 200) || null });
    if (order.status === 'out_for_delivery') paths[`deliveryOtps/${key}`] = null; // new worker must re-trigger the code
    await ctx.db.update(paths);
    await ctx.audit('ORDER_ASSIGNED', { orderId: order.id, orderKey: key, staffUid: target, details: `${order.claimedBy?.name || 'Unassigned'} → ${worker.name}` });
    if (fields.status) await ctx.notifyCustomer(order, 'accepted');
    const where = String(order.customer?.landmark || order.customer?.pin || '').slice(0, 40);
    await ctx.later(() => pushToStaff(ctx, { app: 'worker', uids: [target] }, { title: 'Order assigned to you', body: `#${order.id} · ₹${order.amountDue ?? order.total}${where ? ' · ' + where : ''}`, tag: `sri-sai-assigned-${order.id}`, type: 'order_assigned' }));
    return json({ success: true });
  };
  api.post('/api/admin/order/assign', assign);
  api.post('/api/admin/reassign-order', assign);

  api.post('/api/admin/release-to-pool', async (ctx) => {
    await ctx.requirePerm('orders.manage');
    const key = requireKey(ctx.body.pushKey, 'order');
    const order = await loadOrder(ctx, key);
    if (FINAL_STATUSES.includes(order.status)) fail(409, 'INVALID_STATE', 'Order is already completed.');
    const status = order.status === 'packing' ? 'accepted' : (order.status === 'out_for_delivery' ? 'packed' : order.status);
    const paths = orderUpdate(ctx, key, order, { claimedByUid: null, claimedBy: null, claimedAt: null, status, arrivedAt: null }, { event: 'released_by_store', reason: cleanText(ctx.body.reason, 200) || null });
    paths[`deliveryOtps/${key}`] = null;
    await ctx.db.update(paths);
    await ctx.audit('ORDER_RELEASED_BY_ADMIN', { orderId: order.id, orderKey: key, details: cleanText(ctx.body.reason, 200) });
    return json({ success: true });
  });

  // Owner-side status progression (e.g. when the store packs without the worker app).
  const statusUpdate = async (ctx) => {
    await ctx.requirePerm('orders.manage');
    const key = requireKey(ctx.body.pushKey, 'order');
    const to = ctx.body.newStatus || ctx.body.status;
    const order = await loadOrder(ctx, key);
    if (to === 'delivered') fail(400, 'USE_DELIVERY_FLOW', 'Deliveries are completed with the customer OTP. Use "Approve delivery without OTP" only if the customer cannot receive the code.');
    if (order.paymentMethod === 'online_razorpay' && order.paymentStatus !== 'paid') fail(409, 'BLOCKED_UNPAID', 'This legacy online order was never paid.');
    if (!canTransition(order.status, to)) fail(409, 'INVALID_TRANSITION', `Cannot move order from ${order.status} to ${to}.`);
    const fields = { status: to };
    if (to === 'packed') fields.amountDue = amountDue(order);
    if (to === 'packed' && order.status === 'out_for_delivery') fields.arrivedAt = null;
    await withContact(ctx, order, fields);
    const paths = orderUpdate(ctx, key, order, fields, { event: `status_${to}`, by: 'store' });
    if (to === 'packed') paths[`deliveryOtps/${key}`] = null;
    await ctx.db.update(paths);
    await ctx.audit(`STATUS_${to.toUpperCase()}`, { orderId: order.id, orderKey: key, details: `${order.status} → ${to}` });
    await ctx.notifyCustomer({ ...order, ...fields }, to);
    return json({ success: true, status: to });
  };
  api.post('/api/admin/order/status', statusUpdate);
  api.post('/api/admin/update-order', statusUpdate);

  // Customer did not receive the OTP: owner approves delivery with a documented reason (full audit trail).
  const override = async (ctx) => {
    const a = await ctx.requirePerm('orders.manage');
    if (!['owner', 'admin'].includes(a.role)) fail(403, 'FORBIDDEN', 'Only the owner or an admin can approve delivery without OTP.');
    const key = requireKey(ctx.body.orderPushKey || ctx.body.pushKey, 'order');
    const reason = cleanText(ctx.body.reason, 300);
    if (reason.length < 10) fail(400, 'REASON_REQUIRED', 'Explain why the OTP could not be used and how the delivery was confirmed (at least 10 characters).');
    const order = await loadOrder(ctx, key);
    if (order.status !== 'out_for_delivery') fail(409, 'INVALID_STATE', 'Only orders that are out for delivery can be approved.');
    const workerUid = order.claimedByUid || order.deliveryBy?.uid;
    if (!workerUid) fail(409, 'NO_WORKER', 'Assign the delivery worker first.');
    const ws = await ctx.db.get(`staff/${workerUid}`);
    const p = ctx.body.payment || {};
    if (!['cash', 'upi', 'split'].includes(p.method)) fail(400, 'INVALID_PAYMENT', 'Record how the customer paid.');
    const cash = money(p.method === 'upi' ? 0 : p.cashAmount), upi = money(p.method === 'cash' ? 0 : p.upiAmount);
    const upiRef = normalizeUpiRef(p.upiRef);
    if (upi > 0 && upiRef && !/^[A-Z0-9]{8,35}$/.test(upiRef)) fail(400, 'INVALID_UPI_REF', 'The UPI reference looks wrong. Check it, or leave it empty.');
    const due = amountDue(order);
    const diffReason = cleanText(p.differenceReason, 200);
    if (Math.abs(cash + upi - due) > 0.009 && diffReason.length < 5) fail(400, 'AMOUNT_MISMATCH', `Amount due is ₹${due}. Explain the difference.`, { amountDue: due });
    const result = await recordDelivery(ctx, {
      key, order, worker: { uid: workerUid, name: ws?.name || order.claimedBy?.name || 'Staff', role: roleOf(ws) },
      cash, upi, upiRef, due, method: p.method, differenceReason: diffReason, otpVerified: false,
      override: { by: a.uid, byName: a.name, reason, at: ctx.nowMs }
    });
    await ctx.db.update({ [`deliveryOtps/${key}`]: null });
    return json(result);
  };
  api.post('/api/admin/order/deliver-override', override);
  api.post('/api/admin/deliver-without-otp', override);

  api.post('/api/admin/order/resolve-issue', async (ctx) => {
    await ctx.requirePerm('orders.manage');
    const key = requireKey(ctx.body.pushKey, 'order');
    const order = await loadOrder(ctx, key);
    const note = cleanText(ctx.body.note, 200);
    if (!order.deliveryIssue) fail(409, 'NO_ISSUE', 'No open issue on this order.');
    await ctx.db.update(orderUpdate(ctx, key, order, { 'deliveryIssue/open': false, 'deliveryIssue/resolution': note || 'Resolved', 'deliveryIssue/resolvedAt': ctx.nowMs }, { event: 'issue_resolved', note }));
    await ctx.audit('DELIVERY_ISSUE_RESOLVED', { orderId: order.id, orderKey: key, details: note });
    return json({ success: true });
  });

  api.post('/api/admin/reissue-delivery-otp', async (ctx) => {
    await ctx.requirePerm('orders.manage');
    const key = requireKey(ctx.body.orderPushKey || ctx.body.pushKey, 'order');
    const order = await loadOrder(ctx, key);
    if (order.status !== 'out_for_delivery') fail(409, 'INVALID_STATE', 'Order is not out for delivery.');
    // Clear lock/limits; the worker then taps "Resend code". The code itself is never shown to staff.
    await ctx.db.update({ [`deliveryOtps/${key}`]: null, [`orders/${key}/arrivedAt`]: null });
    await ctx.audit('DELIVERY_OTP_RESET', { orderId: order.id, orderKey: key });
    return json({ success: true, message: 'Code reset. Ask the worker to tap "I have reached customer" again to send a fresh code.' });
  });

  // ---- Staff management (server-validated so no one can grant themselves a higher role) ----
  api.post('/api/admin/staff/save', async (ctx) => {
    const a = await ctx.requirePerm('staff.manage');
    const b = ctx.body;
    const roleKey = b.roleKey;
    if (!STAFF_ROLES.includes(roleKey)) fail(400, 'INVALID_ROLE', 'Choose a valid role.');
    if (roleKey === 'admin' && a.role !== 'owner') fail(403, 'FORBIDDEN', 'Only the owner can create admins.');
    const name = cleanText(b.name, 60);
    if (name.length < 2) fail(400, 'INVALID_NAME', 'Enter the staff member\'s name.');
    const email = cleanText(b.email, 120).toLowerCase();
    const p10 = b.phone ? phone10(b.phone) : '';
    if (b.phone && !p10) fail(400, 'INVALID_PHONE', 'Enter a valid 10-digit mobile number.');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'INVALID_EMAIL', 'Enter a valid email.');
    if (!email) fail(400, 'EMAIL_REQUIRED', 'Enter the staff member\'s Google account email (they sign in with Continue with Google).');
    let uid = b.uid ? requireKey(b.uid, 'staff id') : null;
    if (uid) {
      const existing = await ctx.db.get(`staff/${uid}`);
      if (!existing) fail(404, 'NOT_FOUND', 'Staff member not found.');
      if (roleOf(existing) === 'admin' && a.role !== 'owner') fail(403, 'FORBIDDEN', 'Only the owner can edit admins.');
      if (uid === a.uid) fail(403, 'FORBIDDEN', 'You cannot change your own role or status.');
    } else {
      uid = `staff_inv_${newId('s').slice(2)}`;
    }
    if (await ctx.db.get(`admins/${uid}`)) fail(403, 'FORBIDDEN', 'Owner accounts are managed separately.');
    await ctx.db.patch(`staff/${uid}`, {
      name, email, phone: p10 || '', roleKey, role: ROLE_LABELS[roleKey], active: b.active !== false,
      updatedAt: new Date(ctx.nowMs).toISOString(), updatedBy: a.name
    });
    await ctx.audit('STAFF_SAVED', { staffUid: uid, details: `${name} as ${roleKey}, active=${b.active !== false}` });
    return json({ success: true, uid });
  });

  api.post('/api/admin/staff/set-active', async (ctx) => {
    const a = await ctx.requirePerm('staff.manage');
    const uid = requireKey(ctx.body.uid, 'staff id');
    if (uid === a.uid) fail(403, 'FORBIDDEN', 'You cannot disable yourself.');
    const s = await ctx.db.get(`staff/${uid}`);
    if (!s) fail(404, 'NOT_FOUND', 'Staff member not found.');
    if (roleOf(s) === 'admin' && a.role !== 'owner') fail(403, 'FORBIDDEN', 'Only the owner can change admins.');
    await ctx.db.patch(`staff/${uid}`, { active: ctx.body.active === true, updatedAt: new Date(ctx.nowMs).toISOString(), updatedBy: a.name });
    await ctx.audit(ctx.body.active === true ? 'STAFF_ENABLED' : 'STAFF_DISABLED', { staffUid: uid });
    return json({ success: true });
  });

  // Owner messages to workers
  api.post('/api/admin/staff/message', async (ctx) => {
    const a = await ctx.requirePerm('orders.manage');
    const text = cleanText(ctx.body.text, 500);
    if (text.length < 2) fail(400, 'INVALID_PARAM', 'Message is empty.');
    const to = ctx.body.to && ctx.body.to !== 'all' ? requireKey(ctx.body.to, 'worker') : 'all';
    const id = newId('msg');
    await ctx.db.put(`staffMessages/${id}`, { text, to, at: ctx.nowMs, byName: a.name });
    return json({ success: true, id });
  });

  // Legacy client hook — notifications are now sent by the server on each transition.
  api.post('/api/notify-order-status', async (ctx) => {
    await ctx.requirePerm('staff.pack');
    return json({ success: true, deprecated: true });
  });

  // Old phone-only customer accounts (phone / PIN / WhatsApp sign-in, removed) cannot sign in any more.
  // After the customer signs in with Google or email, the owner moves their old addresses and order
  // history into the new account.
  api.post('/api/admin/customer/find-old-accounts', async (ctx) => {
    await ownerOrAdmin(ctx);
    const p10 = phone10(ctx.body.phone);
    if (!p10) fail(400, 'INVALID_PHONE', 'Enter the customer\'s 10-digit mobile number.');
    return json({ success: true, accounts: await oldAccountsFor(ctx, p10) });
  });

  api.post('/api/admin/customer/link-old-account', async (ctx) => {
    await ownerOrAdmin(ctx);
    const p10 = phone10(ctx.body.phone);
    if (!p10) fail(400, 'INVALID_PHONE', 'Enter the customer\'s 10-digit mobile number.');
    const oldUid = requireKey(ctx.body.oldUid, 'oldUid');
    const email = cleanText(ctx.body.email, 120).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) fail(400, 'INVALID_EMAIL', 'Enter the customer\'s Google account email.');
    const reason = cleanText(ctx.body.reason, 200);
    if (reason.length < 3) fail(400, 'REASON_REQUIRED', 'Enter a short reason for the audit log.');
    const old = (await oldAccountsFor(ctx, p10)).find(a => a.uid === oldUid);
    if (!old) fail(404, 'OLD_ACCOUNT_NOT_FOUND', 'No old phone account with this number was found.');
    const targetUid = ctx.findUserByEmail ? await ctx.findUserByEmail(email) : null;
    if (!targetUid) fail(404, 'NEW_ACCOUNT_NOT_FOUND', 'No account uses this email yet. Ask the customer to sign in once with Continue with Google, then try again.');
    if (targetUid === oldUid) fail(400, 'SAME_ACCOUNT', 'That is the same account.');

    const [oldUser, target, orders] = await Promise.all([
      ctx.db.get(`users/${oldUid}`), ctx.db.get(`users/${targetUid}`),
      ctx.db.query('orders', { orderBy: 'uid', equalTo: oldUid })
    ]);
    const o = oldUser || {}, t = target || {};
    const paths = {};
    const tAddr = t.addresses || {};
    const hasDefault = Object.values(tAddr).some(a => a && a.isDefault === true);
    let addresses = 0;
    for (const [id, addr] of Object.entries(o.addresses || {})) {
      if (!addr || typeof addr.address !== 'string') continue;
      const key = tAddr[id] ? newId('adr') : id;
      paths[`users/${targetUid}/addresses/${key}`] = { ...addr, isDefault: hasDefault ? false : addr.isDefault === true };
      addresses++;
    }
    const op = o.profile || {}, tp = t.profile || {};
    if (!tp.name && op.name) paths[`users/${targetUid}/profile/name`] = op.name;
    if (!tp.phone) paths[`users/${targetUid}/profile/phone`] = p10;
    if (!t.notificationPreferences && o.notificationPreferences) paths[`users/${targetUid}/notificationPreferences`] = o.notificationPreferences;
    for (const k of Object.keys(orders)) {
      paths[`orders/${k}/uid`] = targetUid;
      paths[`orders/${k}/userEmail`] = email;
      paths[`orders/${k}/previousUid`] = oldUid;
    }
    paths[`users/${targetUid}/profile/linkedOldAccounts/${oldUid}`] = new Date(ctx.nowMs).toISOString();
    paths[`users/${oldUid}`] = null;
    paths[`orderRequests/${oldUid}`] = null;
    await ctx.db.update(paths);
    if (ctx.deleteAuthUser) await ctx.deleteAuthUser(oldUid).catch(e => console.warn('[link] old auth user', e.message));
    await ctx.audit('CUSTOMER_ACCOUNT_LINKED', { details: `Old phone account ••${p10.slice(-4)} (${oldUid}) → ${targetUid}: ${addresses} address(es), ${Object.keys(orders).length} order(s)`, reason });
    return json({ success: true, targetUid, addresses, orders: Object.keys(orders).length });
  });

  api.post('/api/admin/send-offer', async (ctx) => {
    const a = await ctx.requirePerm('orders.manage');
    if (!['owner', 'admin'].includes(a.role)) fail(403, 'FORBIDDEN', 'Only the owner can broadcast offers.');
    const title = cleanText(ctx.body.title, 60), message = cleanText(ctx.body.message, 180);
    if (!title || !message) fail(400, 'MISSING_FIELDS', 'Title and message are required.');
    const users = (await ctx.db.get('users')) || {};
    let sent = 0, skipped = 0;
    const offerId = newId('off');
    for (const [uid, u] of Object.entries(users)) {
      if (u?.notificationPreferences?.offersAndReminders !== true) { skipped++; continue; } // offers are opt-in only
      const hist = Object.values(u?.offerHistory || {});
      if (hist.filter(h => ctx.nowMs - Date.parse(h.sentAt) < 7 * 86400000).length >= 3) { skipped++; continue; }
      // Opted-in customers get the offer in their inbox; `sent` counts the ones a push reached.
      const pushed = await pushToUser(ctx, uid, { title, body: message, url: `./?n=${offerId}`, offerId, tag: 'sri-sai-offer', type: 'sales_offer' }, 'offer');
      if (pushed > 0) sent++; else skipped++;
      await ctx.db.put(`users/${uid}/offerHistory/${offerId}`, { offerId, title, sentAt: new Date(ctx.nowMs).toISOString(), type: 'owner_broadcast' });
    }
    await ctx.audit('OFFER_BROADCAST', { details: `${title} — sent ${sent}` });
    return json({ success: true, sentCount: sent, skippedCount: skipped });
  });

  // ---- Customers (owner / admin / manager) ----
  const CUSTOMER_SORTS = { recent: (a, b) => (b.lastOrderAt || b.joinedAt || 0) - (a.lastOrderAt || a.joinedAt || 0), orders: (a, b) => b.orders - a.orders || b.spent - a.spent, spent: (a, b) => b.spent - a.spent || b.orders - a.orders, new: (a, b) => (b.joinedAt || 0) - (a.joinedAt || 0) };
  api.get('/api/admin/customers', async (ctx) => {
    await ctx.requirePerm('customers.read');
    const q = cleanText(ctx.url.searchParams.get('q'), 60).toLowerCase();
    const digits = q.replace(/\D/g, '');
    const sort = CUSTOMER_SORTS[ctx.url.searchParams.get('sort')] ? ctx.url.searchParams.get('sort') : 'recent';
    const limit = Math.min(Math.max(Number(ctx.url.searchParams.get('limit')) || 50, 1), 200);
    const offset = Math.max(Number(ctx.url.searchParams.get('offset')) || 0, 0);
    const [idx, staff, admins] = await Promise.all([customerIndex(ctx), ctx.db.get('staff'), ctx.db.get('admins')]);
    let rows = Object.entries(idx).filter(([, c]) => c && typeof c === 'object').map(([uid, c]) => ({ uid, name: c.name || '', email: c.email || '', phone: c.phone || '', joinedAt: c.joinedAt || null, lastLoginAt: c.lastLoginAt || null, lastOrderAt: c.lastOrderAt || null, orders: c.orders || 0, delivered: c.delivered || 0, spent: c.spent || 0, staff: !!((staff && staff[uid]) || (admins && admins[uid])) }));
    const totals = { customers: rows.length, ordered: rows.filter(r => r.orders > 0).length, repeat: rows.filter(r => r.delivered >= 2).length };
    if (q) rows = rows.filter(r => r.name.toLowerCase().includes(q) || r.email.includes(q) || (digits.length >= 3 && String(r.phone).includes(digits)));
    rows.sort(CUSTOMER_SORTS[sort]);
    const meta = await ctx.db.get('meta/customerIndex');
    return json({ success: true, totals, total: rows.length, offset, customers: rows.slice(offset, offset + limit), builtAt: meta?.builtAt || null });
  });

  api.get('/api/admin/customer', async (ctx) => {
    await ctx.requirePerm('customers.read');
    const uid = requireKey(ctx.url.searchParams.get('uid'), 'uid');
    const [user, idx, orders] = await Promise.all([
      ctx.db.get(`users/${uid}`), ctx.db.get(`customerIndex/${uid}`),
      ctx.db.query('orders', { orderBy: 'uid', equalTo: uid })
    ]);
    if (!user && !idx && !Object.keys(orders).length) fail(404, 'NOT_FOUND', 'Customer not found.');
    const p = user?.profile || {};
    const addresses = Object.entries(user?.addresses || {}).filter(([, a]) => a && typeof a === 'object').map(([id, a]) => ({ id, tag: a.tag || 'home', name: a.name || '', phone: a.phone || '', address: a.address || '', landmark: a.landmark || '', pin: a.pin || '', isDefault: a.isDefault === true, geo: a.geo && Number.isFinite(Number(a.geo.lat)) && Number.isFinite(Number(a.geo.lng)) ? { lat: Number(a.geo.lat), lng: Number(a.geo.lng) } : null }));
    const list = Object.entries(orders).filter(([, o]) => o && typeof o === 'object').map(([k, o]) => ({ key: k, id: o.id || k, status: o.status, total: money(Number(o.total) || 0), items: Array.isArray(o.items) ? o.items.reduce((s, i) => s + (Number(i.quantity) || 0), 0) : 0, createdAt: Number(o.createdAtMs) || Date.parse(o.createdAt || '') || 0, worker: o.deliveredByName || o.claimedBy?.name || null, stars: o.rating?.stars || null }))
      .sort((a, b) => b.createdAt - a.createdAt);
    const delivered = list.filter(o => o.status === 'delivered');
    return json({ success: true, customer: {
      uid, name: p.name || idx?.name || '', email: p.email || idx?.email || '', phone: idx?.phone || addresses.find(a => a.isDefault)?.phone || addresses[0]?.phone || '',
      joinedAt: Date.parse(p.createdAt || '') || idx?.joinedAt || null, lastLoginAt: Date.parse(p.lastLoginAt || '') || idx?.lastLoginAt || null, loginMethod: p.loginMethod || null,
      offers: user?.notificationPreferences?.offersAndReminders === true, devices: Object.keys(user?.fcmTokens || {}).length, wishlist: Object.keys(user?.wishlist || {}).length,
      addresses, orders: list.slice(0, 100), orderCount: list.length,
      stats: { orders: list.length, delivered: delivered.length, cancelled: list.filter(o => o.status === 'cancelled').length, spent: money(delivered.reduce((s, o) => s + o.total, 0)), avgOrder: delivered.length ? money(delivered.reduce((s, o) => s + o.total, 0) / delivered.length) : 0 }
    } });
  });

  api.post('/api/admin/customers/rebuild', async (ctx) => {
    await ownerOrAdmin(ctx);
    await rateLimit(ctx, 'customer-rebuild', ctx.actor.uid, 6, 3600);
    const idx = await rebuildCustomerIndex(ctx);
    await ctx.audit('CUSTOMER_LIST_RECOUNTED', { details: `${Object.keys(idx).length} customers` });
    return json({ success: true, count: Object.keys(idx).length });
  });

  // ---- Dashboard sales ----
  api.get('/api/admin/sales', async (ctx) => {
    const a = await ctx.loadActor();
    if (!a || !(can(a, 'reports') || can(a, 'finance.read'))) fail(403, 'FORBIDDEN', 'You do not have permission for this action.');
    const { from, to, start, end } = parseRange(ctx.url, ctx.nowMs);
    if (end - start > 93 * 86400000) fail(400, 'INVALID_RANGE', 'Choose up to 3 months.');
    return json({ success: true, from, to, ...salesSummary(await ordersPlaced(ctx, start, end), start, end) });
  });

  // ---- Worker performance ----
  api.get('/api/admin/staff/performance', async (ctx) => {
    const a = await ctx.loadActor();
    if (!a || !(can(a, 'reports') || can(a, 'staff.manage'))) fail(403, 'FORBIDDEN', 'You do not have permission for this action.');
    const { from, to, start, end } = parseRange(ctx.url, ctx.nowMs);
    if (end - start > 93 * 86400000) fail(400, 'INVALID_RANGE', 'Choose up to 3 months.');
    const [orders, staffRaw] = await Promise.all([ordersAround(ctx, start, end), ctx.db.get('staff')]);
    const staff = Object.fromEntries(Object.entries(staffRaw || {}).map(([k, s]) => [k, s && typeof s === 'object' ? { ...s, roleKey: roleOf(s) } : s]));
    const workers = teamPerformance(orders, staff, start, end);
    return json({ success: true, from, to, workers, totals: { delivered: workers.reduce((s, w) => s + w.delivered, 0), packed: workers.reduce((s, w) => s + w.packed, 0) } });
  });

  api.get('/api/admin/me', async (ctx) => {
    const a = await ctx.loadActor();
    if (!a || !can(a, 'orders.read')) fail(403, 'FORBIDDEN', 'This account does not have admin access.');
    return json({ success: true, uid: a.uid, name: a.name, role: a.role, roleLabel: ROLE_LABELS[a.role], permissions: ROLE_PERMS[a.role] });
  });
}
