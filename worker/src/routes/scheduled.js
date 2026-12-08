// Cron (every 5 minutes): expire unconfirmed orders, purge stale OTP/rate-limit records, drop old GPS points.
import { restoreStock, orderUpdate } from '../lib/orders.js';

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
  // 2. Expired short-lived records.
  for (const node of ['whatsappOtps', 'emailOtps', 'rateLimits']) {
    jobs.push((async () => {
      const recs = await ctx.db.query(node, { orderBy: node === 'rateLimits' ? 'exp' : 'expiresAt', endAt: now - 3600000, limitToFirst: 200 });
      const paths = {};
      for (const k of Object.keys(recs)) paths[`${node}/${k}`] = null;
      if (Object.keys(paths).length) await ctx.db.update(paths);
    })());
  }
  // 3. Precise GPS is kept for 30 days after delivery only.
  jobs.push((async () => {
    const cutoff = now - 30 * 86400000;
    const old = await ctx.db.query('orders', { orderBy: 'deliveredAtMs', endAt: cutoff, limitToFirst: 300 });
    const paths = {};
    for (const [k, o] of Object.entries(old)) if (o.customer && o.customer.geo) paths[`orders/${k}/customer/geo`] = null;
    if (Object.keys(paths).length) await ctx.db.update(paths);
  })());
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === 'rejected') console.warn('[cron]', r.reason && r.reason.message);
}
