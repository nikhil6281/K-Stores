// Cron (every 5 minutes): expire unconfirmed orders, purge stale rate-limit records, drop old GPS points,
// and tell customers who tapped "Notify me" when a product is back in stock.
import { restoreStock, orderUpdate } from '../lib/orders.js';
import { pushToUser, userLang } from '../lib/notify.js';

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
          const te = (await userLang(ctx, uid)) === 'te';
          const name = (te && p.nameTe) || p.name || 'Your item';
          await pushToUser(ctx, uid, { title: te ? 'మళ్ళీ అందుబాటులో ఉంది 🛒' : 'Back in stock 🛒', body: te ? `${name} ఇప్పుడు అందుబాటులో ఉంది.` : `${name} is available again. Order before it runs out.`, url: `./?product=${encodeURIComponent(pid)}`, tag: `sri-sai-stock-${pid}`, type: 'back_in_stock' }, 'order');
          paths[`stockAlerts/${pid}/${uid}`] = null; paths[`users/${uid}/stockAlerts/${pid}`] = null;
        }
      }
      if (Object.keys(paths).length) await ctx.db.update(paths);
    }
  })());
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === 'rejected') console.warn('[cron]', r.reason && r.reason.message);
}
