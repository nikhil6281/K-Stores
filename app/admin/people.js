// Admin: Customers (list, search, one customer's addresses and order history) and Staff → Performance.
import { api, esc, rupees, toast, sheet, busy, debounce, fmtDateTime, timeAgo, STATUS_LABEL } from '../shared/core.js';
import { icon } from '../shared/icons.js';

const C = { q: '', sort: 'recent', rows: [], total: 0, totals: null, builtAt: null, loading: false, error: '' };
const PAGE = 50;
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const mins = (m) => (m === null || m === undefined ? '—' : m < 1 ? '<1 min' : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`);
const SL = (s) => STATUS_LABEL.en[s] || s;
const statusBadge = (s) => `<span class="badge ${s === 'delivered' ? 'b-green' : ['cancelled', 'expired'].includes(s) ? 'b-red' : s === 'out_for_delivery' ? 'b-orange' : 'b-blue'}">${esc(SL(s))}</span>`;
const skeletonRows = (n, cols) => Array.from({ length: n }, () => `<tr>${Array.from({ length: cols }, () => '<td><div class="skel skel-line"></div></td>').join('')}</tr>`).join('');

// ---------- Customers ----------
export function customersView(body, ctx) {
  const { isOwnerOrAdmin } = ctx;
  body.innerHTML = `<div class="kpis" id="cKpis">${['Customers', 'Ordered at least once', 'Repeat customers'].map(k => `<div class="kpi"><div class="k">${k}</div><div class="v"><div class="skel skel-line w40"></div></div></div>`).join('')}</div>
    <div class="toolbar mt-l"><label class="search-in">${icon('search', { size: 18 })}<input class="input" id="cQ" type="search" placeholder="Search name, email or phone" value="${esc(C.q)}" aria-label="Search customers"></label>
      <select class="input" id="cSort" aria-label="Sort customers"><option value="recent">Recent activity</option><option value="orders">Most orders</option><option value="spent">Top spenders</option><option value="new">Newest sign-ups</option></select>
      <span class="grow"></span>${isOwnerOrAdmin() ? `<button class="btn btn-ghost btn-sm" id="cRebuild" title="Count every customer's orders again from the order history">${icon('retry', { size: 16 })}<span>Recount</span></button>` : ''}</div>
    <div class="panel"><div class="table-wrap"><table class="tbl"><thead><tr><th>Customer</th><th>Phone</th><th class="r">Orders</th><th class="r">Delivered</th><th class="r">Spent</th><th>Last order</th><th>Joined</th></tr></thead><tbody id="cRows">${skeletonRows(6, 7)}</tbody></table></div></div>
    <div class="row center mt" id="cMore"></div><p class="tiny muted mt" id="cNote"></p>`;
  const q = body.querySelector('#cQ'), sort = body.querySelector('#cSort');
  sort.value = C.sort;
  q.oninput = debounce(() => { C.q = q.value.trim(); load(body, ctx, 0); }, 300);
  sort.onchange = () => { C.sort = sort.value; load(body, ctx, 0); };
  body.querySelector('#cRebuild')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try { const r = await api('/api/admin/customers/rebuild', { body: {} }); toast(`Recounted ${r.count} customers`, 'ok'); load(body, ctx, 0); } catch (err) { toast(err.message, 'error'); }
  }));
  load(body, ctx, 0);
}

async function load(body, ctx, offset) {
  const seq = (load.seq = (load.seq || 0) + 1);
  if (!offset) C.rows = [];
  try {
    const r = await api(`/api/admin/customers?q=${encodeURIComponent(C.q)}&sort=${C.sort}&limit=${PAGE}&offset=${offset}`, { method: 'GET' });
    if (seq !== load.seq || !body.isConnected) return;
    C.rows = offset ? C.rows.concat(r.customers) : r.customers;
    C.total = r.total; C.totals = r.totals; C.builtAt = r.builtAt; C.error = '';
  } catch (e) {
    if (seq !== load.seq) return;
    C.error = e.message;
  }
  drawCustomers(body, ctx);
}

function drawCustomers(body, ctx) {
  const T = C.totals;
  const k = body.querySelector('#cKpis');
  if (k && T) k.innerHTML = `<div class="kpi"><div class="k">Customers</div><div class="v">${T.customers}</div><div class="s">signed in at least once</div></div>
    <div class="kpi"><div class="k">Ordered at least once</div><div class="v">${T.ordered}</div><div class="s">${T.customers ? Math.round((T.ordered / T.customers) * 100) : 0}% of customers</div></div>
    <div class="kpi good"><div class="k">Repeat customers</div><div class="v">${T.repeat}</div><div class="s">2 or more deliveries</div></div>`;
  const rows = body.querySelector('#cRows');
  if (!rows) return;
  if (C.error) {
    rows.innerHTML = `<tr><td colspan="7"><div class="empty-mini">${icon('warn', { size: 22 })}<span>${esc(C.error)}</span><button class="btn btn-ghost btn-sm" id="cRetry">${icon('retry', { size: 16 })}<span>Try again</span></button></div></td></tr>`;
    rows.querySelector('#cRetry').onclick = () => { rows.innerHTML = skeletonRows(6, 7); load(body, ctx, 0); };
    return;
  }
  rows.innerHTML = C.rows.map(c => `<tr class="clickable" data-cu="${esc(c.uid)}" tabindex="0"><td><b>${esc(c.name || 'No name')}</b>${c.staff ? ' <span class="badge b-gray">staff</span>' : ''}<div class="tiny muted">${esc(c.email || '')}</div></td><td class="num">${esc(c.phone || '—')}</td><td class="r num">${c.orders}</td><td class="r num">${c.delivered}</td><td class="r num">${rupees(c.spent)}</td><td class="small muted">${c.lastOrderAt ? esc(timeAgo(c.lastOrderAt)) : '—'}</td><td class="small muted">${esc(fmtDate(c.joinedAt))}</td></tr>`).join('')
    || `<tr><td colspan="7"><div class="empty-mini">${icon('users', { size: 22 })}<span>${C.q ? 'No customer matches this search.' : 'No customers yet.'}</span></div></td></tr>`;
  rows.querySelectorAll('[data-cu]').forEach(r => { r.onclick = () => openCustomer(r.dataset.cu, ctx); r.onkeydown = (e) => { if (e.key === 'Enter') openCustomer(r.dataset.cu, ctx); }; });
  const more = body.querySelector('#cMore');
  more.innerHTML = C.rows.length < C.total ? `<button class="btn btn-soft btn-sm" id="cMoreBtn">Show more (${C.total - C.rows.length} left)</button>` : '';
  more.querySelector('#cMoreBtn')?.addEventListener('click', (e) => busy(e.currentTarget, () => load(body, ctx, C.rows.length)));
  body.querySelector('#cNote').textContent = `${C.total} shown of ${T?.customers ?? C.total}. Totals count delivered orders only.${C.builtAt ? ' List first built ' + fmtDateTime(C.builtAt) + '.' : ''}`;
}

async function openCustomer(uid, ctx) {
  const s = sheet({ title: 'Customer', wide: true, body: `<div id="cub"><div class="kpis">${Array.from({ length: 4 }, () => '<div class="kpi"><div class="skel skel-line"></div><div class="skel skel-line w40 mt"></div></div>').join('')}</div></div>` });
  const el = s.body.querySelector('#cub');
  let c;
  try { c = (await api(`/api/admin/customer?uid=${encodeURIComponent(uid)}`, { method: 'GET' })).customer; } catch (e) {
    el.innerHTML = `<div class="empty-mini">${icon('warn', { size: 22 })}<span>${esc(e.message)}</span></div>`; return;
  }
  const st = c.stats;
  const tagLabel = { home: 'Home', work: 'Work', other: 'Other' };
  el.innerHTML = `<div class="row between wrap gap"><div><h2>${esc(c.name || 'No name')}</h2><div class="small muted">${esc(c.email || '')}${c.loginMethod ? ' · ' + esc(c.loginMethod === 'google' ? 'Google sign-in' : c.loginMethod) : ''}</div></div>
      ${c.phone ? `<div class="row gap"><a class="btn btn-ghost btn-sm" href="tel:+91${esc(c.phone)}">${icon('phone', { size: 16 })}<span>${esc(c.phone)}</span></a></div>` : ''}</div>
    <div class="kpis mt"><div class="kpi"><div class="k">Orders</div><div class="v">${st.orders}</div><div class="s">${st.cancelled} cancelled</div></div>
      <div class="kpi good"><div class="k">Delivered</div><div class="v">${st.delivered}</div></div>
      <div class="kpi"><div class="k">Spent</div><div class="v">${rupees(st.spent)}</div><div class="s">delivered orders</div></div>
      <div class="kpi"><div class="k">Average order</div><div class="v">${rupees(st.avgOrder)}</div></div></div>
    <div class="small muted mt">Joined ${esc(fmtDate(c.joinedAt))} · last sign-in ${c.lastLoginAt ? esc(timeAgo(c.lastLoginAt)) : '—'} · ${c.devices} device${c.devices === 1 ? '' : 's'} with notifications · offers ${c.offers ? 'on' : 'off'} · ${c.wishlist} in wishlist</div>
    <div class="panel mt"><div class="panel-h"><h3>Saved addresses (${c.addresses.length})</h3></div><div class="panel-b col gap">${c.addresses.map(a => `<div class="addr-row"><span class="badge b-gray">${esc(tagLabel[a.tag] || a.tag)}</span>${a.isDefault ? ' <span class="badge b-green">default</span>' : ''}<div class="small mt-xs"><b>${esc(a.name)}</b> · ${esc(a.phone)}<br>${esc(a.address)}${a.landmark ? ', ' + esc(a.landmark) : ''} ${esc(a.pin)}</div>${a.geo ? `<a class="link-btn small" href="https://www.google.com/maps/search/?api=1&query=${a.geo.lat},${a.geo.lng}" target="_blank" rel="noopener">${icon('map', { size: 14 })} Map pin</a>` : ''}</div>`).join('') || '<p class="muted small">No saved addresses.</p>'}</div></div>
    <div class="panel mt"><div class="panel-h"><h3>Order history (${c.orderCount})</h3></div><div class="table-wrap"><table class="tbl"><thead><tr><th>Order</th><th>Placed</th><th class="r">Items</th><th class="r">Total</th><th>Status</th><th>Worker</th><th>Rating</th></tr></thead><tbody>${c.orders.map(o => `<tr class="clickable" data-ok="${esc(o.key)}"><td><b>#${esc(o.id)}</b></td><td class="small muted">${esc(fmtDateTime(o.createdAt))}</td><td class="r num">${o.items}</td><td class="r num">${rupees(o.total)}</td><td>${statusBadge(o.status)}</td><td>${esc(o.worker || '—')}</td><td>${o.stars ? `<span class="stars-mini" aria-label="${o.stars} of 5 stars">${'★'.repeat(o.stars)}<span>${'★'.repeat(5 - o.stars)}</span></span>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No orders yet.</td></tr>'}</tbody></table></div>${c.orderCount > c.orders.length ? `<p class="tiny muted" style="padding:10px 14px">Showing the newest ${c.orders.length}.</p>` : ''}</div>`;
  el.querySelectorAll('[data-ok]').forEach(r => r.onclick = () => ctx.openOrderByKey(r.dataset.ok));
}

// ---------- Staff → Performance ----------
export async function performanceView(box, ctx) {
  const { rangeChips, rangeQs } = ctx;
  box.innerHTML = '';
  box.append(rangeChips(() => performanceView(box, ctx)));
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = `<div class="table-wrap"><table class="tbl"><thead>${perfHead()}</thead><tbody>${skeletonRows(4, 8)}</tbody></table></div>`;
  box.append(panel);
  const note = document.createElement('p');
  note.className = 'tiny muted mt';
  note.textContent = 'Delivery time: order placed → delivered. Ride: out for delivery → delivered. Packing: started → packed. Ratings are from customers for orders this worker delivered.';
  box.append(note);
  let r;
  try { r = await api(`/api/admin/staff/performance?${rangeQs()}`, { method: 'GET' }); } catch (e) {
    panel.innerHTML = `<div class="empty-mini">${icon('warn', { size: 22 })}<span>${esc(e.message)}</span><button class="btn btn-ghost btn-sm" id="pRetry">${icon('retry', { size: 16 })}<span>Try again</span></button></div>`;
    panel.querySelector('#pRetry').onclick = () => performanceView(box, ctx);
    return;
  }
  if (!box.isConnected) return;
  const max = Math.max(1, ...r.workers.map(w => w.delivered));
  panel.innerHTML = `<div class="table-wrap"><table class="tbl perf"><thead>${perfHead()}</thead><tbody>${r.workers.map(w => `<tr><td><b>${esc(w.name)}</b> ${w.online ? '<span class="badge b-green">online</span>' : ''}${!w.active ? ' <span class="badge b-red">disabled</span>' : ''}<div class="tiny muted">${esc(w.roleKey === 'packer' ? 'Packing staff' : w.roleKey === 'delivery' ? 'Delivery worker' : w.roleKey || '')}</div></td>
      <td class="r"><span class="bar-cell">${w.delivered ? `<span class="bar" style="width:${Math.round((w.delivered / max) * 100)}%"></span>` : ''}<b class="num">${w.delivered}</b></span></td><td class="r num">${w.packed}</td><td class="r num">${mins(w.avgTotalMins)}</td><td class="r num">${mins(w.avgRideMins)}</td><td class="r num">${mins(w.avgPackMins)}</td>
      <td class="r num">${w.ratingCount ? `${w.ratingAvg.toFixed(1)} ★ <span class="tiny muted">(${w.ratingCount})</span>` : '—'}</td><td class="r num">${w.tips ? rupees(w.tips) : '—'}</td></tr>`).join('') || `<tr><td colspan="8"><div class="empty-mini">${icon('users', { size: 22 })}<span>No packing or delivery work in this period.</span></div></td></tr>`}</tbody>
    <tfoot><tr><td><b>Team</b></td><td class="r num"><b>${r.totals.delivered}</b></td><td class="r num"><b>${r.totals.packed}</b></td><td colspan="5"></td></tr></tfoot></table></div>`;
}
const perfHead = () => '<tr><th>Worker</th><th class="r">Delivered</th><th class="r">Packed</th><th class="r">Avg delivery</th><th class="r">Avg ride</th><th class="r">Avg packing</th><th class="r">Rating</th><th class="r">Tips</th></tr>';
