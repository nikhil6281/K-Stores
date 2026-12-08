// COD collection ledger: worker summaries, cash handovers, UPI reconciliation, corrections, reports.
import { json, roleOf, ROLE_LABELS } from '../app.js';
import { fail, cleanText, requireKey, money, newId, parseRange, toCsv, istDateKey } from '../lib/util.js';
import { itemsOf } from '../lib/orders.js';

const vals = (o) => Object.entries(o || {}).map(([k, v]) => ({ _key: k, ...v }));
const sum = (arr, f) => money(arr.reduce((s, x) => s + Number(f(x) || 0), 0));

/** Effective collection after owner corrections. */
function effective(c, adjByOrder) {
  const adj = adjByOrder[c.orderKey] || [];
  return { ...c, cashEff: money(c.cash + sum(adj, a => a.cashDelta)), upiEff: money(c.upi + sum(adj, a => a.upiDelta)), adjustments: adj };
}

export async function workerSummary(ctx, uid, start, end, { includeRows = false } = {}) {
  const [colls, adjs, hos, recons] = await Promise.all([
    ctx.db.query('collections', { orderBy: 'workerUid', equalTo: uid }),
    ctx.db.query('ledgerAdjustments', { orderBy: 'workerUid', equalTo: uid }),
    ctx.db.query('cashHandovers', { orderBy: 'workerUid', equalTo: uid }),
    ctx.db.get('upiReconciliations')
  ]);
  return summarize(vals(colls), vals(adjs), vals(hos), recons || {}, start, end, includeRows);
}

function summarize(colls, adjs, hos, recons, start, end, includeRows) {
  const adjByOrder = {};
  for (const a of adjs) (adjByOrder[a.orderKey] = adjByOrder[a.orderKey] || []).push(a);
  const all = colls.map(c => effective(c, adjByOrder));
  const inRange = all.filter(c => c.deliveredAt >= start && c.deliveredAt < end).sort((a, b) => b.deliveredAt - a.deliveredAt);
  const upiState = (c) => (recons[c.orderKey]?.status) || 'pending';
  const confirmed = hos.filter(h => h.status === 'confirmed');
  const allCash = sum(all, c => c.cashEff);
  const allReceived = sum(confirmed, h => h.receivedAmount);
  const pendingHo = hos.find(h => h.status === 'requested') || null;
  const out = {
    period: {
      deliveries: inRange.length,
      totalDue: sum(inRange, c => c.amountDue),
      cash: sum(inRange, c => c.cashEff),
      upi: sum(inRange, c => c.upiEff),
      collected: sum(inRange, c => c.cashEff + c.upiEff),
      handedOver: sum(confirmed.filter(h => h.confirmedAt >= start && h.confirmedAt < end), h => h.receivedAmount),
      upiVerified: sum(inRange.filter(c => c.upiEff > 0 && upiState(c) === 'verified'), c => c.upiEff),
      upiPending: sum(inRange.filter(c => c.upiEff > 0 && upiState(c) === 'pending'), c => c.upiEff),
      upiFlagged: sum(inRange.filter(c => c.upiEff > 0 && upiState(c) === 'flagged'), c => c.upiEff),
      otpVerified: inRange.filter(c => c.otpVerified).length,
      differences: inRange.filter(c => Math.abs(c.difference || 0) > 0.009).length
    },
    cashInHand: money(allCash - allReceived),
    upiPendingAll: sum(all.filter(c => c.upiEff > 0 && upiState(c) === 'pending'), c => c.upiEff),
    upiFlaggedAll: sum(all.filter(c => c.upiEff > 0 && upiState(c) === 'flagged'), c => c.upiEff),
    pendingHandover: pendingHo ? { id: pendingHo._key, amount: pendingHo.declaredAmount, requestedAt: pendingHo.requestedAt } : null
  };
  if (includeRows) {
    out.rows = inRange.map(c => ({
      orderKey: c.orderKey, orderId: c.orderId, customerName: c.customerName, amountDue: c.amountDue, cash: c.cashEff, upi: c.upiEff,
      upiRef: c.upiRef, method: c.method, deliveredAt: c.deliveredAt, otpVerified: c.otpVerified, upiStatus: c.upiEff > 0 ? upiState(c) : 'na',
      difference: c.difference, differenceReason: c.differenceReason, adjusted: c.adjustments.length > 0
    }));
    out.handovers = hos.filter(h => (h.requestedAt >= start && h.requestedAt < end) || (h.confirmedAt >= start && h.confirmedAt < end) || h.status === 'requested')
      .sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0))
      .map(h => ({ id: h._key, status: h.status, declaredAmount: h.declaredAmount, receivedAmount: h.receivedAmount ?? null, difference: h.difference ?? null, requestedAt: h.requestedAt, confirmedAt: h.confirmedAt || null, confirmedByName: h.confirmedByName || null, note: h.note || '', adminNote: h.adminNote || '' }));
  }
  return out;
}

async function loadLedger(ctx) {
  const [colls, adjs, hos, recons, staff] = await Promise.all([
    ctx.db.get('collections'), ctx.db.get('ledgerAdjustments'), ctx.db.get('cashHandovers'), ctx.db.get('upiReconciliations'), ctx.db.get('staff')
  ]);
  return { colls: vals(colls), adjs: vals(adjs), hos: vals(hos), recons: recons || {}, staff: staff || {} };
}

export function financeRoutes(api) {
  api.get('/api/admin/finance/summary', async (ctx) => {
    await ctx.requirePerm('finance.read');
    const { from, to, start, end } = parseRange(ctx.url, ctx.nowMs);
    const L = await loadLedger(ctx);
    const only = ctx.url.searchParams.get('workerUid');
    const uids = new Set([...Object.entries(L.staff).filter(([k, s]) => s && !s.linkedUid && !k.startsWith('staff_inv_')).map(([k]) => k), ...L.colls.map(c => c.workerUid), ...L.hos.map(h => h.workerUid)]);
    const workers = [];
    for (const uid of uids) {
      if (only && uid !== only) continue;
      const s = L.staff[uid] || {};
      const summary = summarize(L.colls.filter(c => c.workerUid === uid), L.adjs.filter(a => a.workerUid === uid), L.hos.filter(h => h.workerUid === uid), L.recons, start, end, !!only);
      workers.push({ uid, name: s.name || L.colls.find(c => c.workerUid === uid)?.workerName || 'Staff', phone: s.phone || '', role: roleOf(s), roleLabel: ROLE_LABELS[roleOf(s)], active: s.active === true, shift: s.shift || null, presence: s.presence || null, ...summary });
    }
    workers.sort((a, b) => b.period.collected - a.period.collected || a.name.localeCompare(b.name));
    const totals = summarize(L.colls, L.adjs, L.hos, L.recons, start, end, false);
    const pendingHandovers = L.hos.filter(h => h.status === 'requested').map(h => ({ id: h._key, workerUid: h.workerUid, workerName: h.workerName, declaredAmount: h.declaredAmount, requestedAt: h.requestedAt, note: h.note || '' }));
    return json({ success: true, from, to, totals, workers, pendingHandovers });
  });

  api.get('/api/admin/finance/upi', async (ctx) => {
    await ctx.requirePerm('finance.read');
    const { from, to, start, end } = parseRange(ctx.url, ctx.nowMs);
    const status = ctx.url.searchParams.get('status') || 'all';
    const L = await loadLedger(ctx);
    const adjByOrder = {};
    for (const a of L.adjs) (adjByOrder[a.orderKey] = adjByOrder[a.orderKey] || []).push(a);
    const rows = L.colls.map(c => effective(c, adjByOrder)).filter(c => c.upiEff > 0)
      // Pending and flagged payments are listed regardless of date so nothing is forgotten.
      .filter(c => (status === 'pending' || status === 'flagged') ? (L.recons[c.orderKey]?.status || 'pending') === status : (c.deliveredAt >= start && c.deliveredAt < end))
      .map(c => ({ orderKey: c.orderKey, orderId: c.orderId, workerUid: c.workerUid, workerName: c.workerName, amount: c.upiEff, upiRef: c.upiRef, collectedAt: c.deliveredAt, status: L.recons[c.orderKey]?.status || 'pending', note: L.recons[c.orderKey]?.note || '', reconciledBy: L.recons[c.orderKey]?.byName || null, reconciledAt: L.recons[c.orderKey]?.at || null }))
      .sort((a, b) => b.collectedAt - a.collectedAt);
    return json({ success: true, from, to, rows });
  });

  api.post('/api/admin/handover/confirm', async (ctx) => {
    const a = await ctx.requirePerm('finance.confirm');
    const id = requireKey(ctx.body.id, 'handover');
    const received = money(ctx.body.receivedAmount);
    const note = cleanText(ctx.body.note, 200);
    if (!(received >= 0) || received > 1000000) fail(400, 'INVALID_AMOUNT', 'Enter the amount you counted.');
    const pre = await ctx.db.get(`cashHandovers/${id}`);
    if (pre && pre.status === 'requested' && Math.abs(received - pre.declaredAmount) > 0.009 && note.length < 3) {
      fail(400, 'REASON_REQUIRED', `Counted ₹${received} differs from declared ₹${pre.declaredAmount}. Add a note explaining the difference.`);
    }
    let mismatch = false;
    const r = await ctx.db.transaction(`cashHandovers/${id}`, (h) => {
      if (!h || h.status !== 'requested') return undefined;
      if (h.workerUid === a.uid) return undefined;
      const diff = money(received - h.declaredAmount);
      mismatch = Math.abs(diff) > 0.009;
      return { ...h, status: 'confirmed', receivedAmount: received, difference: diff, confirmedAt: ctx.nowMs, confirmedBy: a.uid, confirmedByName: a.name, adminNote: note };
    });
    if (!r.committed) {
      if (r.value && r.value.workerUid === a.uid) fail(403, 'FORBIDDEN', 'You cannot confirm your own handover.');
      fail(409, 'INVALID_STATE', 'This handover is no longer waiting for confirmation.');
    }
    await ctx.audit('CASH_HANDOVER_CONFIRMED', { staffUid: r.value.workerUid, amount: received, declared: r.value.declaredAmount, handoverId: id, details: note });
    if (mismatch) await ctx.alert('handover_mismatch', `Cash handover mismatch for ${r.value.workerName}: declared ₹${r.value.declaredAmount}, counted ₹${received}.`, { severity: 'high', workerUid: r.value.workerUid, handoverId: id });
    return json({ success: true, handover: r.value });
  });

  api.post('/api/admin/handover/reject', async (ctx) => {
    const a = await ctx.requirePerm('finance.confirm');
    const id = requireKey(ctx.body.id, 'handover');
    const note = cleanText(ctx.body.note, 200);
    if (note.length < 3) fail(400, 'REASON_REQUIRED', 'Please give a reason.');
    const r = await ctx.db.transaction(`cashHandovers/${id}`, (h) => (h && h.status === 'requested' ? { ...h, status: 'rejected', rejectedAt: ctx.nowMs, confirmedBy: a.uid, confirmedByName: a.name, adminNote: note } : undefined));
    if (!r.committed) fail(409, 'INVALID_STATE', 'This handover is no longer waiting for confirmation.');
    await ctx.audit('CASH_HANDOVER_REJECTED', { staffUid: r.value.workerUid, handoverId: id, details: note });
    return json({ success: true });
  });

  const recordHandover = async (ctx) => {
    const a = await ctx.requirePerm('finance.confirm');
    const workerUid = requireKey(ctx.body.workerUid || ctx.body.staffUid, 'worker');
    const received = money(ctx.body.receivedAmount ?? ctx.body.amount);
    if (!(received > 0) || received > 1000000) fail(400, 'INVALID_AMOUNT', 'Enter the amount you counted.');
    if (workerUid === a.uid) fail(403, 'FORBIDDEN', 'You cannot record your own handover.');
    const staff = await ctx.db.get(`staff/${workerUid}`);
    if (!staff) fail(404, 'NOT_FOUND', 'Worker not found.');
    const id = newId('ho');
    const rec = { workerUid, workerName: staff.name || 'Staff', declaredAmount: received, receivedAmount: received, difference: 0, status: 'confirmed', requestedAt: ctx.nowMs, confirmedAt: ctx.nowMs, confirmedBy: a.uid, confirmedByName: a.name, adminNote: cleanText(ctx.body.note || ctx.body.notes, 200), direct: true };
    await ctx.db.put(`cashHandovers/${id}`, rec);
    await ctx.audit('CASH_HANDOVER_RECORDED', { staffUid: workerUid, amount: received, handoverId: id });
    return json({ success: true, id, reconId: id });
  };
  api.post('/api/admin/handover/record', recordHandover);
  api.post('/api/admin/cash-reconciliation', recordHandover); // legacy path

  api.post('/api/admin/upi/reconcile', async (ctx) => {
    const a = await ctx.requirePerm('finance.confirm');
    const key = requireKey(ctx.body.orderKey, 'order');
    const status = ctx.body.status;
    if (!['verified', 'flagged', 'pending'].includes(status)) fail(400, 'INVALID_PARAM', 'Status must be verified, flagged or pending.');
    const note = cleanText(ctx.body.note, 200);
    if (status !== 'verified' && note.length < 3) fail(400, 'REASON_REQUIRED', 'Please add a note explaining the flag.');
    const c = await ctx.db.get(`collections/${key}`);
    if (!c || !(c.upi > 0)) fail(404, 'NOT_FOUND', 'No UPI collection found for this order.');
    const prev = await ctx.db.get(`upiReconciliations/${key}`);
    const hid = newId('h');
    await ctx.db.update({
      [`upiReconciliations/${key}/status`]: status, [`upiReconciliations/${key}/note`]: note, [`upiReconciliations/${key}/by`]: a.uid,
      [`upiReconciliations/${key}/byName`]: a.name, [`upiReconciliations/${key}/at`]: ctx.nowMs, [`upiReconciliations/${key}/workerUid`]: c.workerUid,
      [`upiReconciliations/${key}/history/${hid}`]: { from: prev?.status || 'pending', to: status, by: a.name, at: ctx.nowMs, note }
    });
    await ctx.audit(`UPI_${status.toUpperCase()}`, { orderId: c.orderId, orderKey: key, staffUid: c.workerUid, amount: c.upi, details: note });
    if (status === 'flagged') await ctx.alert('upi_flagged', `UPI ₹${c.upi}${c.upiRef ? ` (ref ${c.upiRef})` : ''} on order #${c.orderId} by ${c.workerName} was flagged: ${note}`, { severity: 'high', orderKey: key, workerUid: c.workerUid });
    return json({ success: true });
  });

  api.post('/api/admin/ledger/adjust', async (ctx) => {
    const a = await ctx.requirePerm('finance.adjust');
    const key = requireKey(ctx.body.orderKey, 'order');
    const cashDelta = money(ctx.body.cashDelta), upiDelta = money(ctx.body.upiDelta);
    const reason = cleanText(ctx.body.reason, 300);
    if (!cashDelta && !upiDelta) fail(400, 'INVALID_AMOUNT', 'Enter a cash or UPI correction amount.');
    if (Math.abs(cashDelta) > 100000 || Math.abs(upiDelta) > 100000) fail(400, 'INVALID_AMOUNT', 'Correction amount is too large.');
    if (reason.length < 10) fail(400, 'REASON_REQUIRED', 'Explain the correction (at least 10 characters).');
    const c = await ctx.db.get(`collections/${key}`);
    if (!c) fail(404, 'NOT_FOUND', 'No collection record for this order.');
    if (c.cash + cashDelta < -0.009 || c.upi + upiDelta < -0.009) fail(400, 'INVALID_AMOUNT', 'Correction would make the amount negative.');
    const id = newId('adj');
    await ctx.db.put(`ledgerAdjustments/${id}`, { orderKey: key, orderId: c.orderId, workerUid: c.workerUid, cashDelta, upiDelta, reason, by: a.uid, byName: a.name, byRole: a.role, at: ctx.nowMs });
    await ctx.audit('LEDGER_ADJUSTMENT', { orderId: c.orderId, orderKey: key, staffUid: c.workerUid, cashDelta, upiDelta, details: reason });
    return json({ success: true, id });
  });

  api.get('/api/admin/reports', reports);
}

async function reports(ctx) {
  await ctx.requirePerm('reports');
  const type = ctx.url.searchParams.get('type');
  const { from, to, start, end } = parseRange(ctx.url, ctx.nowMs);
  const isoStart = new Date(start).toISOString(), isoEnd = new Date(end - 1).toISOString();
  const ist = (ms) => (ms ? new Date(ms + 330 * 60000).toISOString().replace('T', ' ').slice(0, 16) : '');
  let headers, rows;

  if (['sales', 'orders', 'cancelled'].includes(type)) {
    const orders = vals(await ctx.db.query('orders', { orderBy: 'createdAt', startAt: isoStart, endAt: isoEnd }));
    if (type === 'sales') {
      const byDay = {};
      for (const o of orders) {
        const d = istDateKey(Date.parse(o.createdAt));
        const r = byDay[d] = byDay[d] || { orders: 0, delivered: 0, cancelled: 0, value: 0, deliveredValue: 0, collected: 0 };
        r.orders++; r.value += Number(o.total || 0);
        if (o.status === 'delivered') { r.delivered++; r.deliveredValue += Number(o.amountDue ?? o.total ?? 0); r.collected += Number(o.codCollected || 0); }
        if (o.status === 'cancelled' || o.status === 'expired') r.cancelled++;
      }
      headers = ['Date', 'Orders', 'Delivered', 'Cancelled/Expired', 'Order value (₹)', 'Delivered value (₹)', 'Collected (₹)'];
      rows = Object.keys(byDay).sort().map(d => [d, byDay[d].orders, byDay[d].delivered, byDay[d].cancelled, money(byDay[d].value), money(byDay[d].deliveredValue), money(byDay[d].collected)]);
    } else {
      const list = type === 'cancelled' ? orders.filter(o => o.status === 'cancelled' || o.status === 'expired') : orders;
      headers = ['Order ID', 'Placed (IST)', 'Status', 'Area/PIN', 'Items', 'Subtotal', 'Delivery fee', 'Total', 'Amount due', 'Payment', 'Collected', 'Worker', 'Cancel reason'];
      rows = list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).map(o => [
        o.id, ist(Date.parse(o.createdAt)), o.status, o.customer?.pin || o.customer?.landmark || '', itemsOf(o).length, o.subtotal, o.deliveryFee, o.total, o.amountDue ?? o.total,
        o.paymentMethod === 'cod' ? 'Pay on delivery' : `Legacy ${o.paymentMethod || ''}`, o.codCollected ?? '', o.deliveredByName || o.claimedBy?.name || '', o.cancelReason || ''
      ]);
    }
  } else if (['collections', 'workers', 'upi', 'discrepancies', 'handovers'].includes(type)) {
    const L = await loadLedger(ctx);
    const adjByOrder = {};
    for (const a of L.adjs) (adjByOrder[a.orderKey] = adjByOrder[a.orderKey] || []).push(a);
    const colls = L.colls.map(c => effective(c, adjByOrder)).filter(c => c.deliveredAt >= start && c.deliveredAt < end).sort((a, b) => a.deliveredAt - b.deliveredAt);
    const upiSt = (c) => (c.upiEff > 0 ? (L.recons[c.orderKey]?.status || 'pending') : '');
    if (type === 'collections') {
      headers = ['Delivered (IST)', 'Order ID', 'Worker', 'Amount due', 'Cash', 'UPI', 'Total collected', 'UPI ref', 'UPI status', 'OTP verified', 'Difference', 'Difference reason', 'Corrected'];
      rows = colls.map(c => [ist(c.deliveredAt), c.orderId, c.workerName, c.amountDue, c.cashEff, c.upiEff, money(c.cashEff + c.upiEff), c.upiRef || '', upiSt(c), c.otpVerified ? 'Yes' : 'No (owner override)', c.difference, c.differenceReason || '', c.adjustments.length ? 'Yes' : '']);
    } else if (type === 'upi') {
      headers = ['Collected (IST)', 'Order ID', 'Worker', 'UPI amount', 'UPI ref', 'Status', 'Reconciled by', 'Note'];
      rows = colls.filter(c => c.upiEff > 0).map(c => [ist(c.deliveredAt), c.orderId, c.workerName, c.upiEff, c.upiRef || '', upiSt(c), L.recons[c.orderKey]?.byName || '', L.recons[c.orderKey]?.note || '']);
    } else if (type === 'discrepancies') {
      headers = ['Date (IST)', 'Type', 'Order / Handover', 'Worker', 'Amount', 'Details'];
      rows = [
        ...colls.filter(c => Math.abs(c.difference || 0) > 0.009).map(c => [ist(c.deliveredAt), 'Collection differs from amount due', c.orderId, c.workerName, c.difference, c.differenceReason || '']),
        ...colls.filter(c => upiSt(c) === 'flagged').map(c => [ist(c.deliveredAt), 'UPI flagged', c.orderId, c.workerName, c.upiEff, L.recons[c.orderKey]?.note || '']),
        ...colls.filter(c => !c.otpVerified).map(c => [ist(c.deliveredAt), 'Delivered without OTP (owner override)', c.orderId, c.workerName, money(c.cashEff + c.upiEff), c.override?.reason || '']),
        ...L.hos.filter(h => h.status === 'confirmed' && Math.abs(h.difference || 0) > 0.009 && h.confirmedAt >= start && h.confirmedAt < end).map(h => [ist(h.confirmedAt), 'Cash handover mismatch', h._key, h.workerName, h.difference, `Declared ₹${h.declaredAmount}, counted ₹${h.receivedAmount}. ${h.adminNote || ''}`]),
        ...L.adjs.filter(a => a.at >= start && a.at < end).map(a => [ist(a.at), 'Ledger correction', a.orderId, L.staff[a.workerUid]?.name || a.workerUid, `cash ${a.cashDelta} / upi ${a.upiDelta}`, `${a.reason} (by ${a.byName})`])
      ];
    } else if (type === 'handovers') {
      headers = ['Requested (IST)', 'Worker', 'Declared', 'Counted', 'Difference', 'Status', 'Confirmed by', 'Confirmed (IST)', 'Note'];
      rows = L.hos.filter(h => (h.requestedAt >= start && h.requestedAt < end)).sort((a, b) => a.requestedAt - b.requestedAt)
        .map(h => [ist(h.requestedAt), h.workerName, h.declaredAmount, h.receivedAmount ?? '', h.difference ?? '', h.status, h.confirmedByName || '', ist(h.confirmedAt), h.adminNote || h.note || '']);
    } else {
      headers = ['Worker', 'Role', 'Deliveries', 'Amount due', 'Cash', 'UPI', 'Total collected', 'Cash handed over (period)', 'Cash with worker (now)', 'UPI pending verification', 'UPI flagged'];
      const uids = [...new Set(L.colls.map(c => c.workerUid))];
      rows = uids.map(uid => {
        const s = summarize(L.colls.filter(c => c.workerUid === uid), L.adjs.filter(a => a.workerUid === uid), L.hos.filter(h => h.workerUid === uid), L.recons, start, end, false);
        const st = L.staff[uid] || {};
        return [st.name || L.colls.find(c => c.workerUid === uid).workerName, ROLE_LABELS[roleOf(st)], s.period.deliveries, s.period.totalDue, s.period.cash, s.period.upi, s.period.collected, s.period.handedOver, s.cashInHand, s.upiPendingAll, s.upiFlaggedAll];
      });
    }
  } else if (type === 'inventory') {
    const [products, cats] = await Promise.all([ctx.db.get('products'), ctx.db.get('categories')]);
    headers = ['Product ID', 'Name', 'Telugu name', 'Category', 'Unit', 'Price', 'MRP', 'In stock', 'Stock qty'];
    rows = Object.entries(products || {}).map(([id, p]) => [id, p.name, p.nameTe || '', cats?.[p.categoryId || p.category]?.name || p.categoryId || p.category || '', p.unit || '', p.price, p.mrp ?? '', p.inStock === false ? 'No' : 'Yes', typeof p.stockQty === 'number' ? p.stockQty : '']);
  } else {
    fail(400, 'INVALID_PARAM', 'Unknown report type.');
  }
  await ctx.audit('REPORT_EXPORTED', { details: `${type} ${from}..${to}` });
  return new Response(toCsv(headers, rows), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="srisai-${type}-${from}_to_${to}.csv"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  });
}
