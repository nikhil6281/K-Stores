// Cron (every 5 minutes): expire unconfirmed orders, purge stale rate-limit records, drop old GPS points,
// tell customers who tapped "Notify me" when a product is back in stock, and warn the store about
// orders that no worker has taken for more than 5 minutes.
import { restoreStock, orderUpdate } from '../lib/orders.js';
import { pushToUser, pushToStaff } from '../lib/notify.js';

export const UNCLAIMED_MS = 5 * 60000;

export async function runScheduled(ctx) {
  const now = ctx.nowMs;
  const jobs = [];
  // 1. Unconfirmed orders older than 15 minutes expire (and release reserved stock).
  jobs.push((async () => {
    const pending = await ctx.db.query('orders', { orderBy: 'status', equalTo: 'pending_confirmation' });
    for (const [k, o] of Object.entries(pending)) {
      if (now - (Date.parse(o.createdAt) || now) < 15 * 60000) continue;
      const paths = orderUpdate(ctx, k, o, { status: 'expired', cancelReason: 'Order was not confirmed within 15 minutes' }, 'expired_unconfirmed');
      paths[`orderConfirmationOtps/${k}`] = null;
      await ctx.db.update(paths);
      await restoreStock(ctx, o);
    }
  })());
  // 2. Expired rate-limit records.
  jobs.push((async () => {
    const recs = await ctx.db.query('rateLimits', { orderBy: 'exp', endAt: now - 3600000, limitToFirst: 200 });
    const paths = {};
    for (const k of Object.keys(recs)) paths[`rateLimits/${k}`] = null;
    if (Object.keys(paths).length) await ctx.db.update(paths);
  })());
  // 3. Precise GPS is kept for 30 days after delivery only.
  jobs.push((async () => {
    const cutoff = now - 30 * 86400000;
    const old = await ctx.db.query('orders', { orderBy: 'deliveredAtMs', endAt: cutoff, limitToFirst: 300 });
    const paths = {};
    for (const [k, o] of Object.entries(old)) if (o.customer && o.customer.geo) paths[`orders/${k}/customer/geo`] = null;
    if (Object.keys(paths).length) await ctx.db.update(paths);
  })());
  // 4. Back in stock: notify customers who asked, then clear their request.
  jobs.push((async () => {
    const alerts = await ctx.db.get('stockAlerts');
    for (const [pid, uids] of Object.entries(alerts || {})) {
      const p = await ctx.db.get(`products/${pid}`);
      const paths = {};
      if (!p || p.archived === true) {
        for (const uid of Object.keys(uids || {})) { paths[`stockAlerts/${pid}/${uid}`] = null; paths[`users/${uid}/stockAlerts/${pid}`] = null; }
      } else {
        const anyVariant = Object.values(p.variants || {}).some(v => v && v.active !== false && !(typeof v.stockQty === 'number' && v.stockQty <= 0));
        const inStock = p.inStock !== false && !(typeof p.stockQty === 'number' && p.stockQty <= 0) && (p.variants ? anyVariant : true);
        if (!inStock) continue;
        for (const [uid, at] of Object.entries(uids || {})) {
          if (now - Number(at) > 30 * 86400000) { paths[`stockAlerts/${pid}/${uid}`] = null; paths[`users/${uid}/stockAlerts/${pid}`] = null; continue; }
          await pushToUser(ctx, uid, { title: 'Back in stock', body: `${p.name || 'Your item'} is available again.`, url: `./?product=${encodeURIComponent(pid)}`, tag: `sri-sai-stock-${pid}`, type: 'back_in_stock' }, 'order');
          paths[`stockAlerts/${pid}/${uid}`] = null; paths[`users/${uid}/stockAlerts/${pid}`] = null;
        }
      }
      if (Object.keys(paths).length) await ctx.db.update(paths);
    }
  })());
  // 5. Orders waiting for a worker for more than 5 minutes (new, or packed and waiting for delivery):
  //    one alert per order and step, shown in the admin panel and pushed to it.
  jobs.push((async () => {
    const pool = (await ctx.db.get('orderPool')) || {};
    const late = [];
    for (const [k, e] of Object.entries(pool)) {
      if (!e || !['placed', 'packed'].includes(e.status)) continue;
      if (e.status === 'placed' && now - (Number(e.createdAtMs) || now) < UNCLAIMED_MS) continue;
      const o = await ctx.db.get(`orders/${k}`);
      if (!o || o.status !== e.status || o.claimedByUid || o.unclaimedAlert?.[o.status]) continue;
      const since = o.status === 'packed' ? (Number(o.timeline?.packed) || Date.parse(o.packedAt) || now) : (Number(o.createdAtMs) || now);
      if (now - since < UNCLAIMED_MS) continue;
      const mins = Math.floor((now - since) / 60000);
      const what = o.status === 'packed' ? 'packed and waiting for delivery' : 'not taken by any worker';
      await ctx.alert('order_unclaimed', `Order #${o.id} has been ${what} for ${mins} min.`, { orderKey: k, orderId: o.id, severity: 'high' });
      await ctx.db.put(`orders/${k}/unclaimedAlert/${o.status}`, now);
      late.push(`#${o.id} (${mins} min)`);
    }
    if (late.length) {
      await pushToStaff(ctx, { app: 'admin', perm: 'orders.manage' }, { title: late.length === 1 ? 'Order waiting for a worker' : `${late.length} orders waiting for a worker`, body: late.join(', ').slice(0, 180), tag: 'sri-sai-unclaimed', type: 'order_unclaimed' });
      await pushToStaff(ctx, { app: 'worker', perm: 'staff.pack', onlineOnly: true }, { title: 'Orders are waiting', body: `${late.length} order${late.length > 1 ? 's' : ''} need a worker.`, tag: 'sri-sai-pool', type: 'order_unclaimed' });
    }
  })());
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === 'rejected') console.warn('[cron]', r.reason && r.reason.message);
}
