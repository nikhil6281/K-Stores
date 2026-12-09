// Worker performance from orders: deliveries, packing, average times, ratings and tips.
// Used by the worker's "Completed today" screen and the admin's Workers → Performance view.
import { money } from './util.js';

const ms = (v) => (typeof v === 'number' ? v : Date.parse(v || '')) || 0;
const mins = (a, b) => (a && b && b > a ? (b - a) / 60000 : null);
const avg = (xs) => { const v = xs.filter(x => x !== null && Number.isFinite(x)); return v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10 : null; };

/** The moments that matter for one order, in ms (0 when unknown). */
export function orderTimes(o) {
  const tl = o.timeline || {};
  return {
    placed: ms(tl.placed) || ms(o.createdAtMs) || ms(o.createdAt),
    packStart: ms(tl.packing) || ms(o.claimedAt) || ms(tl.accepted),
    packed: ms(tl.packed) || ms(o.packedAt),
    out: ms(tl.out_for_delivery) || ms(o.outForDeliveryAt),
    delivered: ms(o.deliveredAtMs) || ms(tl.delivered) || ms(o.deliveredAt)
  };
}
export const delivererOf = (o) => o.deliveredByUid || o.deliveryBy?.uid || null;
export const packerOf = (o) => o.packedBy?.uid || null;

/** Orders delivered in [start, end) plus orders created from a day before start (for packing). */
export async function ordersAround(ctx, start, end) {
  const [byDelivery, byCreation] = await Promise.all([
    ctx.db.query('orders', { orderBy: 'deliveredAtMs', startAt: start, endAt: end - 1 }),
    ctx.db.query('orders', { orderBy: 'createdAtMs', startAt: start - 86400000, endAt: end - 1 })
  ]);
  const all = { ...byCreation, ...byDelivery };
  return Object.entries(all).filter(([, o]) => o && typeof o === 'object').map(([k, o]) => ({ ...o, _key: k }));
}

/** One worker's numbers for [start, end). */
export function workerStats(orders, uid, start, end) {
  const inRange = (t) => t >= start && t < end;
  const delivered = orders.filter(o => o.status === 'delivered' && delivererOf(o) === uid && inRange(orderTimes(o).delivered));
  const packed = orders.filter(o => packerOf(o) === uid && inRange(orderTimes(o).packed));
  const rated = delivered.filter(o => o.rating && Number(o.rating.stars) >= 1);
  return {
    delivered: delivered.length,
    packed: packed.length,
    avgTotalMins: avg(delivered.map(o => { const t = orderTimes(o); return mins(t.placed, t.delivered); })),
    avgRideMins: avg(delivered.map(o => { const t = orderTimes(o); return mins(t.out, t.delivered); })),
    avgPackMins: avg(packed.map(o => { const t = orderTimes(o); return mins(t.packStart, t.packed); })),
    tips: money(delivered.reduce((s, o) => s + (Number(o.tip) || 0), 0)),
    ratingAvg: avg(rated.map(o => Number(o.rating.stars))),
    ratingCount: rated.length,
    completed: delivered.map(o => {
      const t = orderTimes(o);
      return { key: o._key, id: o.id || o._key, deliveredAt: t.delivered, mins: mins(t.placed, t.delivered) === null ? null : Math.round(mins(t.placed, t.delivered)), amount: money(Number(o.paymentCollection?.collected ?? o.amountDue ?? o.total) || 0), area: String(o.customer?.address || '').split(',').slice(-2).join(',').trim().slice(0, 40), stars: o.rating?.stars || null };
    }).sort((a, b) => b.deliveredAt - a.deliveredAt)
  };
}

/** Every packing/delivery worker who was active or did work in [start, end). */
export function teamPerformance(orders, staff, start, end) {
  const uids = new Set(Object.entries(staff || {}).filter(([k, s]) => s && !k.startsWith('staff_inv_') && !s.linkedUid).map(([k]) => k));
  for (const o of orders) { if (delivererOf(o)) uids.add(delivererOf(o)); if (packerOf(o)) uids.add(packerOf(o)); }
  return [...uids].map((uid) => {
    const s = staff?.[uid] || {};
    const { completed: _rows, ...stats } = workerStats(orders, uid, start, end);
    const name = s.name || orders.find(o => delivererOf(o) === uid)?.deliveredByName || orders.find(o => packerOf(o) === uid)?.packedBy?.name || 'Staff';
    return { uid, name, roleKey: s.roleKey || null, active: s.active === true, online: s.shift?.status === 'online', ...stats };
  }).filter(w => w.delivered || w.packed || (w.active && ['delivery', 'packer'].includes(w.roleKey)))
    .sort((a, b) => (b.delivered + b.packed) - (a.delivered + a.packed) || a.name.localeCompare(b.name));
}
