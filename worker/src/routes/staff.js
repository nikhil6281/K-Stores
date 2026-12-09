// Worker (packing / delivery staff) endpoints: claim, pack, dispatch, doorstep OTP, payment collection, handover.
import { json, can } from '../app.js';
import { fail, cleanText, requireKey, randomOtp6, randomHex, hmacHex, constantTimeEqual, money, newId, sealString, maskPhone, istDateKey, istDayBounds } from '../lib/util.js';
import { loadOrder, orderUpdate, itemsOf, amountDue, withContact, ACTIVE_STATUSES } from '../lib/orders.js';
import { workerSummary } from './finance.js';
import { noteDelivered } from '../lib/customers.js';
import { ordersAround, workerStats } from '../lib/performance.js';

export const OTP_TTL_MS = 15 * 60000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_LOCK_MS = 15 * 60000;
export const OTP_MAX_SENDS = 4;
export const OTP_RESEND_COOLDOWN_MS = 45000;

export function normalizeUpiRef(ref) {
  return String(ref || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function workerInfo(a) { return { uid: a.uid, name: a.name, role: a.role }; }

async function assigned(ctx, perm) {
  const a = await ctx.requirePerm(perm);
  const key = requireKey(ctx.body.pushKey, 'order');
  const order = await loadOrder(ctx, key);
  const isMine = order.claimedByUid === a.uid || order.claimedBy?.uid === a.uid;
  if (!isMine && !can(a, 'orders.manage')) fail(403, 'NOT_YOUR_ORDER', 'This order is assigned to another worker.');
  return { a, key, order };
}

export function staffRoutes(api) {
  api.post('/api/staff/heartbeat', async (ctx) => {
    const a = await ctx.requirePerm('staff.pack');
    await ctx.db.patch(`staff/${a.uid}/presence`, { lastSeenAt: ctx.nowMs, online: ctx.body.online !== false, currentTask: cleanText(ctx.body.currentTask, 40) || 'idle' });
    return json({ success: true, timestamp: ctx.nowMs });
  });

  api.post('/api/staff/shift', async (ctx) => {
    const a = await ctx.requirePerm('staff.pack');
    const go = ctx.body.status === 'online';
    const cur = a.staff?.shift;
    const paths = {};
    if (go && !(cur && cur.status === 'online')) {
      const id = newId('shf');
      paths[`staffShifts/${id}`] = { uid: a.uid, name: a.name, startedAt: ctx.nowMs, date: istDateKey(ctx.nowMs) };
      paths[`staff/${a.uid}/shift`] = { status: 'online', id, since: ctx.nowMs };
    } else if (!go && cur && cur.status === 'online') {
      if (cur.id) paths[`staffShifts/${cur.id}/endedAt`] = ctx.nowMs;
      paths[`staff/${a.uid}/shift`] = { status: 'offline', since: ctx.nowMs };
    }
    paths[`staff/${a.uid}/presence/online`] = go;
    paths[`staff/${a.uid}/presence/lastSeenAt`] = ctx.nowMs;
    await ctx.db.update(paths);
    return json({ success: true, status: go ? 'online' : 'offline' });
  });

  // Atomic claim: only one worker can win the race (conditional write on claimedByUid).
  api.post('/api/staff/claim-order', async (ctx) => {
    const a = await ctx.requirePerm('staff.pack');
    const key = requireKey(ctx.body.pushKey, 'order');
    const order = await loadOrder(ctx, key);
    if (!['placed', 'accepted', 'packed'].includes(order.status)) fail(409, 'INVALID_STATE', 'This order is no longer available.');
    if (order.status === 'packed' && !can(a, 'staff.deliver')) fail(403, 'FORBIDDEN', 'Only delivery staff can take packed orders.');
    const settings = (await ctx.db.get('settings')) || {};
    const maxActive = Number(settings.maxActiveOrdersPerWorker) || 3;
    const mine = await ctx.db.query('orders', { orderBy: 'claimedByUid', equalTo: a.uid });
    const activeCount = Object.values(mine).filter(o => ACTIVE_STATUSES.includes(o.status)).length;
    if (activeCount >= maxActive) fail(409, 'MAX_ACTIVE_EXCEEDED', `You already have ${activeCount} active orders (limit ${maxActive}). Complete one first.`);

    const { value, etag } = await ctx.db.getWithEtag(`orders/${key}/claimedByUid`);
    if (value && value !== a.uid) fail(409, 'ALREADY_CLAIMED', 'Another worker has already taken this order.');
    if (!value) {
      const r = await ctx.db.putIfMatch(`orders/${key}/claimedByUid`, a.uid, etag);
      if (!r.ok) fail(409, 'ALREADY_CLAIMED', 'Another worker took this order a moment ago.');
    }
    const fields = { claimedByUid: a.uid, claimedBy: workerInfo(a), claimedAt: new Date(ctx.nowMs).toISOString() };
    if (order.status === 'placed') fields.status = 'accepted';
    await ctx.db.update(orderUpdate(ctx, key, order, fields, 'claimed'));
    if (fields.status) await ctx.notifyCustomer(order, 'accepted');
    return json({ success: true, status: fields.status || order.status });
  });

  api.post('/api/staff/release-order', async (ctx) => {
    const { a, key, order } = await assigned(ctx, 'staff.pack');
    const reason = cleanText(ctx.body.reason, 200);
    if (reason.length < 3) fail(400, 'REASON_REQUIRED', 'Please tell us why you are releasing this order.');
    if (order.status === 'out_for_delivery' && !can(a, 'orders.manage')) fail(400, 'CANNOT_RELEASE', 'Orders already out for delivery can only be reassigned by the store.');
    const status = order.status === 'packing' ? 'accepted' : order.status;
    await ctx.db.update(orderUpdate(ctx, key, order, { claimedByUid: null, claimedBy: null, claimedAt: null, status }, { event: 'released', reason }));
    return json({ success: true });
  });

  // Packing checklist: item state per line index.
  api.post('/api/staff/order/packing-item', async (ctx) => {
    const { key, order } = await assigned(ctx, 'staff.pack');
    if (!['accepted', 'packing'].includes(order.status)) fail(409, 'INVALID_STATE', 'Packing is closed for this order.');
    const idx = Number(ctx.body.index);
    const items = itemsOf(order);
    if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) fail(400, 'INVALID_PARAM', 'Invalid item.');
    const state = ctx.body.state;
    if (!['packed', 'unavailable', 'pending'].includes(state)) fail(400, 'INVALID_PARAM', 'Invalid item state.');
    const unavailableItems = { ...(order.unavailableItems || {}) };
    if (state === 'unavailable') unavailableItems[idx] = true; else delete unavailableItems[idx];
    const next = { ...order, unavailableItems };
    const fields = {
      [`packingChecks/${idx}`]: state === 'packed' ? true : null,
      [`unavailableItems/${idx}`]: state === 'unavailable' ? true : null,
      amountDue: amountDue(next)
    };
    if (order.status === 'accepted') fields.status = 'packing';
    await withContact(ctx, order, fields);
    const paths = orderUpdate(ctx, key, order, fields, state === 'unavailable' ? { event: 'item_unavailable', item: items[idx].name } : null);
    await ctx.db.update(paths);
    if (fields.status) await ctx.notifyCustomer(order, 'packing');
    return json({ success: true, amountDue: fields.amountDue });
  });

  api.post('/api/staff/order/advance', async (ctx) => {
    const { a, key, order } = await assigned(ctx, 'staff.pack');
    const to = ctx.body.to;
    const fields = {};
    let event;
    if (to === 'packing' && order.status === 'accepted') {
      fields.status = 'packing'; event = 'packing_started';
    } else if (to === 'packed' && ['accepted', 'packing'].includes(order.status)) {
      const items = itemsOf(order);
      const checks = order.packingChecks || {}, un = order.unavailableItems || {};
      const missing = items.filter((_, i) => !checks[i] && !un[i]);
      if (missing.length) fail(409, 'CHECKLIST_INCOMPLETE', `Tick every item before marking packed (${missing.length} left).`);
      if (amountDue(order) <= 0) fail(409, 'NOTHING_TO_DELIVER', 'All items are unavailable. Ask the store to cancel this order.');
      fields.status = 'packed'; fields.packedBy = workerInfo(a); fields.packedAt = new Date(ctx.nowMs).toISOString(); fields.amountDue = amountDue(order);
      event = 'packed';
      if (!can(a, 'staff.deliver')) { fields.claimedByUid = null; fields.claimedBy = null; } // packer hands over to delivery pool
    } else if (to === 'out_for_delivery' && order.status === 'packed') {
      if (!can(a, 'staff.deliver')) fail(403, 'FORBIDDEN', 'Only delivery staff can start delivery.');
      fields.status = 'out_for_delivery'; fields.outForDeliveryAt = new Date(ctx.nowMs).toISOString();
      fields.deliveryBy = workerInfo(a); fields.arrivedAt = null; event = 'out_for_delivery';
    } else {
      fail(409, 'INVALID_TRANSITION', `This order cannot move from "${order.status}" to "${to}".`);
    }
    await withContact(ctx, order, fields);
    await ctx.db.update(orderUpdate(ctx, key, order, fields, event));
    await ctx.notifyCustomer({ ...order, ...fields }, fields.status);
    return json({ success: true, status: fields.status });
  });

  // Worker reached the customer: create the delivery code. It is shown only in the customer's app
  // (encrypted at rest, never returned to the worker, never sent by WhatsApp/SMS).
  api.post('/api/staff/order/reached', async (ctx) => {
    const { a, key, order } = await assigned(ctx, 'staff.deliver');
    if (order.status !== 'out_for_delivery') fail(409, 'INVALID_STATE', 'Start the delivery before marking arrival.');
    const rec = await ctx.db.get(`deliveryOtps/${key}`);
    if (rec && rec.lockedUntil > ctx.nowMs) fail(423, 'OTP_LOCKED', `Code entry is locked for ${Math.ceil((rec.lockedUntil - ctx.nowMs) / 60000)} min after wrong attempts. Call the store.`);
    if (rec && ctx.nowMs - (rec.lastSentAt || 0) < OTP_RESEND_COOLDOWN_MS) fail(429, 'RATE_LIMITED', `Please wait ${Math.ceil((OTP_RESEND_COOLDOWN_MS - (ctx.nowMs - rec.lastSentAt)) / 1000)} seconds before making a new code.`);
    if (!ctx.env.OTP_SEAL_KEY) fail(500, 'CONFIG', 'Delivery codes are not configured. Ask the owner to approve this delivery from admin.');
    const sends = (rec?.sends || 0) + 1;
    if (sends > OTP_MAX_SENDS) fail(429, 'MAX_RESENDS', 'Code resend limit reached. Ask the store owner to approve this delivery.');
    const code = randomOtp6();
    const salt = randomHex(16);
    const newRec = {
      hash: await hmacHex(salt, code), salt, expiresAt: ctx.nowMs + OTP_TTL_MS, attempts: 0, lockedUntil: 0,
      sends, lastSentAt: ctx.nowMs, workerUid: a.uid, createdAt: rec?.createdAt || ctx.nowMs
    };
    newRec.sealed = await sealString(ctx.env.OTP_SEAL_KEY, code);
    const fields = { arrivedAt: new Date(ctx.nowMs).toISOString(), 'deliveryOtp/sentAt': ctx.nowMs, 'deliveryOtp/sends': sends, 'deliveryOtp/channel': 'app' };
    const paths = orderUpdate(ctx, key, order, fields, sends === 1 ? 'arrived' : 'otp_resent');
    paths[`deliveryOtps/${key}`] = newRec;
    await ctx.db.update(paths);
    await ctx.notifyCustomer(order, 'arrived');
    return json({ success: true, channel: 'app', phoneMasked: maskPhone(order.customer.phone), expiresAt: newRec.expiresAt, sendsRemaining: OTP_MAX_SENDS - sends });
  });

  api.post('/api/staff/order/complete', completeDelivery);

  api.post('/api/staff/order/report-issue', async (ctx) => {
    const { a, key, order } = await assigned(ctx, 'staff.deliver');
    const reason = cleanText(ctx.body.reason, 200);
    if (reason.length < 3) fail(400, 'REASON_REQUIRED', 'Please describe the problem.');
    if (!['packed', 'out_for_delivery'].includes(order.status)) fail(409, 'INVALID_STATE', 'Issues can be reported for orders being delivered.');
    await ctx.db.update(orderUpdate(ctx, key, order, { deliveryIssue: { reason, at: ctx.nowMs, by: a.name, byUid: a.uid, open: true } }, { event: 'delivery_issue', reason }));
    await ctx.alert('delivery_issue', `Order #${order.id}: ${reason}`, { orderKey: key, orderId: order.id, workerUid: a.uid });
    return json({ success: true });
  });

  api.get('/api/staff/summary', async (ctx) => {
    const a = await ctx.requirePerm('staff.pack');
    const date = ctx.url.searchParams.get('date') || istDateKey(ctx.nowMs);
    const [start, end] = istDayBounds(date);
    const [money_, work] = await Promise.all([workerSummary(ctx, a.uid, start, end, { includeRows: true }), ordersAround(ctx, start, end).then(os => workerStats(os, a.uid, start, end))]);
    return json({ success: true, date, ...money_, work });
  });

  api.post('/api/staff/handover-request', async (ctx) => {
    const a = await ctx.requirePerm('staff.deliver');
    const amount = money(ctx.body.amount);
    if (!(amount > 0) || amount > 1000000) fail(400, 'INVALID_AMOUNT', 'Enter the cash amount you are handing over.');
    const pending = await ctx.db.query('cashHandovers', { orderBy: 'workerUid', equalTo: a.uid });
    if (Object.values(pending).some(h => h.status === 'requested')) fail(409, 'PENDING_EXISTS', 'You already have a handover waiting for confirmation.');
    const s = await workerSummary(ctx, a.uid, 0, ctx.nowMs + 1);
    if (amount > s.cashInHand + 0.001) fail(400, 'EXCEEDS_CASH', `You can hand over at most ₹${s.cashInHand} (cash currently with you).`);
    const id = newId('ho');
    await ctx.db.put(`cashHandovers/${id}`, {
      workerUid: a.uid, workerName: a.name, declaredAmount: amount, status: 'requested',
      requestedAt: ctx.nowMs, note: cleanText(ctx.body.note, 200), shiftId: a.staff?.shift?.id || null
    });
    await ctx.alert('handover_requested', `${a.name} wants to hand over ₹${amount} cash.`, { workerUid: a.uid, handoverId: id });
    return json({ success: true, id });
  });
}

/**
 * Completes a delivery: verifies the doorstep OTP and records the payment collected in one step.
 * The collection ledger entry is keyed by order, so an order can never be counted twice.
 */
async function completeDelivery(ctx) {
  const { a, key, order } = await assigned(ctx, 'staff.deliver');
  if (order.status === 'delivered') {
    const existing = await ctx.db.get(`collections/${key}`);
    return json({ success: true, alreadyDelivered: true, collection: existing });
  }
  if (order.status !== 'out_for_delivery') fail(409, 'INVALID_STATE', 'This order is not out for delivery.');
  if (!order.arrivedAt) fail(409, 'NOT_ARRIVED', 'Tap "I have reached customer" first to send the delivery code.');

  // ---- Validate payment details first (no OTP attempt is consumed by a typo in the amount) ----
  const due = amountDue(order);
  const p = ctx.body.payment || {};
  const method = p.method;
  if (!['cash', 'upi', 'split'].includes(method)) fail(400, 'INVALID_PAYMENT', 'Choose how the customer paid: Cash, UPI or both.');
  const cash = money(method === 'upi' ? 0 : (method === 'cash' ? p.cashAmount ?? p.amount : p.cashAmount));
  const upi = money(method === 'cash' ? 0 : (method === 'upi' ? p.upiAmount ?? p.amount : p.upiAmount));
  if (cash < 0 || upi < 0 || !Number.isFinite(cash) || !Number.isFinite(upi)) fail(400, 'INVALID_AMOUNT', 'Amounts cannot be negative.');
  if (method === 'split' && (cash <= 0 || upi <= 0)) fail(400, 'INVALID_AMOUNT', 'For split payment enter both cash and UPI amounts.');
  const collected = money(cash + upi);
  const upiRef = normalizeUpiRef(p.upiRef);
  // The UPI reference is optional (the owner matches UPI payments in the bank app by amount and time);
  // when given it must look like a real reference and may not be reused on another order.
  if (upi > 0 && upiRef && !/^[A-Z0-9]{8,35}$/.test(upiRef)) fail(400, 'INVALID_UPI_REF', 'The UPI reference looks wrong. Check it on the customer\'s payment screen, or leave it empty.');
  // Cash handed over by the customer and change returned (for the worker's cash count).
  let cashTendered = null, changeGiven = null;
  if (cash > 0 && p.cashTendered !== undefined && p.cashTendered !== null && p.cashTendered !== '') {
    cashTendered = money(p.cashTendered);
    if (!Number.isFinite(cashTendered) || cashTendered < cash) fail(400, 'INVALID_AMOUNT', 'Cash given by the customer cannot be less than the cash kept.');
    if (cashTendered > cash + 2000) fail(400, 'INVALID_AMOUNT', 'Cash given by the customer looks wrong. Please check.');
    changeGiven = money(cashTendered - cash);
  }
  const shortReason = cleanText(p.differenceReason, 200);
  if (Math.abs(collected - due) > 0.009 && shortReason.length < 5) {
    fail(400, 'AMOUNT_MISMATCH', `Amount due is ₹${due} but you entered ₹${collected}. Enter the correct amount or explain the difference.`, { amountDue: due });
  }
  if (collected > due * 2 + 100) fail(400, 'AMOUNT_MISMATCH', 'Collected amount looks wrong. Please check.');
  if (upi > 0 && upiRef) {
    const used = await ctx.db.get(`upiRefs/${upiRef}`);
    if (used && used.orderKey !== key) fail(409, 'DUPLICATE_UPI_REF', 'This UPI reference number was already used for another order. Check the customer\'s payment screen.');
  }

  // ---- Verify OTP (hash, expiry, attempts, lock) ----
  const otp = String(ctx.body.otp || '').trim();
  if (!/^\d{6}$/.test(otp)) fail(400, 'INVALID_FORMAT', 'Enter the 6-digit code the customer received.');
  const { value: rec, etag } = await ctx.db.getWithEtag(`deliveryOtps/${key}`);
  if (!rec) fail(400, 'NO_CODE', 'No delivery code is active. Tap "Resend code".');
  if (rec.lockedUntil > ctx.nowMs) fail(423, 'OTP_LOCKED', `Too many wrong codes. Locked for ${Math.ceil((rec.lockedUntil - ctx.nowMs) / 60000)} min. The store owner has been alerted.`);
  if (ctx.nowMs > rec.expiresAt) fail(400, 'OTP_EXPIRED', 'The code has expired. Tap "Resend code".');
  if (!constantTimeEqual(await hmacHex(rec.salt, otp), rec.hash)) {
    const attempts = (rec.attempts || 0) + 1;
    const locked = attempts >= OTP_MAX_ATTEMPTS;
    const upd = await ctx.db.putIfMatch(`deliveryOtps/${key}`, { ...rec, attempts: locked ? 0 : attempts, lockedUntil: locked ? ctx.nowMs + OTP_LOCK_MS : 0 }, etag);
    if (!upd.ok) fail(409, 'RETRY', 'Please try again.');
    await ctx.db.put(`orders/${key}/deliveryOtp/failedAttempts`, (order.deliveryOtp?.failedAttempts || 0) + 1);
    if (locked) {
      await ctx.audit('DELIVERY_OTP_LOCKED', { orderId: order.id, orderKey: key, staffUid: a.uid });
      await ctx.alert('otp_locked', `⚠️ ${OTP_MAX_ATTEMPTS} wrong delivery codes entered by ${a.name} for order #${order.id}. Verification locked for 15 min.`, { severity: 'high', orderKey: key, orderId: order.id, workerUid: a.uid });
      fail(423, 'OTP_LOCKED', 'Too many wrong codes. Code entry is locked for 15 minutes and the store owner has been alerted.');
    }
    fail(400, 'INVALID_OTP', `Wrong code. ${OTP_MAX_ATTEMPTS - attempts} attempt(s) left.`, { attemptsLeft: OTP_MAX_ATTEMPTS - attempts });
  }
  // Single use: consume the code before recording anything (conditional on it being unchanged).
  const consumed = await ctx.db.putIfMatch(`deliveryOtps/${key}`, null, etag);
  if (!consumed.ok) fail(409, 'RETRY', 'This code was just used or changed. Please refresh.');

  return json(await recordDelivery(ctx, { key, order, worker: workerInfo(a), cash, upi, upiRef, due, method, differenceReason: shortReason, otpVerified: true, cashTendered, changeGiven }));
}

/** Shared by worker completion and owner override. Writes the immutable ledger entry + delivered status. */
export async function recordDelivery(ctx, { key, order, worker, cash, upi, upiRef, due, method, differenceReason, otpVerified, override, cashTendered = null, changeGiven = null }) {
  const nowIso = new Date(ctx.nowMs).toISOString();
  // Reserve the UPI reference globally (duplicate references are rejected).
  if (upi > 0 && upiRef) {
    const ok = await ctx.db.createIfAbsent(`upiRefs/${upiRef}`, { orderKey: key, orderId: order.id, workerUid: worker.uid, amount: upi, at: ctx.nowMs });
    if (!ok) {
      const prev = await ctx.db.get(`upiRefs/${upiRef}`);
      if (!prev || prev.orderKey !== key) {
        await ctx.alert('duplicate_upi_ref', `Duplicate UPI reference ${upiRef} used for order #${order.id} by ${worker.name} (already used on order #${prev?.orderId}).`, { severity: 'high', orderKey: key, workerUid: worker.uid });
        fail(409, 'DUPLICATE_UPI_REF', 'This UPI reference number was already used for another order. Check the customer\'s payment screen.');
      }
    }
  }
  const entry = {
    orderKey: key, orderId: order.id, workerUid: worker.uid, workerName: worker.name,
    customerName: order.customer?.name || '', orderTotal: Number(order.total || 0), amountDue: due,
    collected: money(cash + upi), cash, upi, upiRef: upi > 0 && upiRef ? upiRef : null, method, cashTendered, changeGiven,
    difference: money(cash + upi - due), differenceReason: differenceReason || null,
    otpVerified, override: override || null,
    deliveredAt: ctx.nowMs, deliveredAtIso: nowIso, date: istDate(ctx.nowMs),
    shiftId: (worker.uid === ctx.actor?.uid ? ctx.actor?.staff?.shift?.id : null) || null,
    recordedBy: ctx.actor?.uid || worker.uid, upiStatus: upi > 0 ? 'pending' : 'na'
  };
  const created = await ctx.db.createIfAbsent(`collections/${key}`, entry);
  if (!created) {
    const existing = await ctx.db.get(`collections/${key}`);
    return { success: true, alreadyDelivered: true, collection: existing };
  }
  const fields = {
    status: 'delivered', deliveredAt: nowIso, deliveredAtMs: ctx.nowMs, deliveredByUid: worker.uid, deliveredByName: worker.name,
    otpVerified, paymentStatus: 'cod_collected', codCollected: entry.collected, codCollectedAt: nowIso,
    paymentCollection: { method, cash, upi, upiRef: entry.upiRef, cashTendered, changeGiven, collected: entry.collected, recordedAt: ctx.nowMs },
    deliveryIssue: order.deliveryIssue ? { ...order.deliveryIssue, open: false } : null,
    ...(override ? { deliveredWithoutOtp: true, overrideReason: override.reason } : {})
  };
  await ctx.db.update(orderUpdate(ctx, key, order, fields, { event: otpVerified ? 'delivered_otp_verified' : 'delivered_owner_override', collected: entry.collected, method }));
  await ctx.audit(otpVerified ? 'DELIVERY_COMPLETED' : 'DELIVERY_OVERRIDE_WITHOUT_OTP', { orderId: order.id, orderKey: key, staffUid: worker.uid, amount: entry.collected, cash, upi, reason: override?.reason || null });
  if (Math.abs(entry.difference) > 0.009) {
    await ctx.alert('collection_difference', `Order #${order.id}: collected ₹${entry.collected} vs due ₹${due} (${differenceReason}).`, { orderKey: key, workerUid: worker.uid });
  }
  await ctx.notifyCustomer(order, 'delivered');
  await ctx.later(() => noteDelivered(ctx, order.uid, entry.collected));
  return { success: true, orderId: order.id, collection: entry };
}

function istDate(ms) { return istDateKey(ms); }
