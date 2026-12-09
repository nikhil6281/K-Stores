// Sales numbers for the admin dashboard: orders, delivered sales, average order value,
// orders by hour of day (IST), orders per day and the best-selling products for a date range.
import { money, istDateKey } from './util.js';

const IST_MS = 330 * 60000;
const CLOSED = ['cancelled', 'expired'];
const placedMs = (o) => Number(o.createdAtMs) || Date.parse(o.createdAt || '') || 0;
const collected = (o) => Number(o.paymentCollection?.collected ?? o.codCollected ?? o.amountDue ?? o.total) || 0;

/** Orders placed in [start, end). Old orders may have only the ISO time, so the ISO index is used. */
export async function ordersPlaced(ctx, start, end) {
  const rows = await ctx.db.query('orders', { orderBy: 'createdAt', startAt: new Date(start).toISOString(), endAt: new Date(end - 1).toISOString() });
  return Object.entries(rows || {}).filter(([, o]) => o && typeof o === 'object' && o.status !== 'payment_pending').map(([k, o]) => ({ ...o, _key: k }))
    .filter(o => { const t = placedMs(o); return t >= start && t < end; });
}

export function salesSummary(orders, start, end, { top = 8 } = {}) {
  const hourly = Array(24).fill(0);
  const days = new Map();
  for (let t = start; t < end; t += 86400000) days.set(istDateKey(t), { date: istDateKey(t), orders: 0, delivered: 0, sales: 0 });
  const products = new Map();
  let delivered = 0, cancelled = 0, active = 0, sales = 0, items = 0;
  for (const o of orders) {
    const t = placedMs(o);
    const d = days.get(istDateKey(t)) || days.set(istDateKey(t), { date: istDateKey(t), orders: 0, delivered: 0, sales: 0 }).get(istDateKey(t));
    if (CLOSED.includes(o.status)) { cancelled++; continue; }
    hourly[new Date(t + IST_MS).getUTCHours()]++;
    d.orders++;
    if (o.status === 'delivered') { delivered++; sales += collected(o); d.delivered++; d.sales = money(d.sales + collected(o)); } else active++;
    const un = o.unavailableItems || {};
    (Array.isArray(o.items) ? o.items : Object.values(o.items || {})).forEach((it, i) => {
      if (!it || un[i]) return;
      const q = Number(it.quantity) || 0;
      if (q <= 0) return;
      const id = String(it.id || it.name || 'item');
      const p = products.get(id) || { id, name: it.name || id, qty: 0, sales: 0, orders: 0 };
      p.qty += q; p.sales = money(p.sales + q * (Number(it.price) || 0)); p.orders++;
      products.set(id, p);
      items += q;
    });
  }
  const placed = orders.length - cancelled;
  return {
    orders: placed, delivered, cancelled, active, items,
    sales: money(sales), aov: delivered ? money(sales / delivered) : 0,
    hourly,
    daily: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    top: [...products.values()].sort((a, b) => b.qty - a.qty || b.sales - a.sales || a.name.localeCompare(b.name)).slice(0, top)
  };
}
