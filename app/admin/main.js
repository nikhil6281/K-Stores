// Sri Sai admin portal: orders, workers & cash, UPI checks, products, staff, settings, alerts, audit, reports.
import '../shared/base.css';
import './admin.css';
import { auth, db, signOut, ref, onValue, get, query, orderByChild, equalTo, limitToLast, update, set, push } from '../shared/firebase.js';
import { startAt } from 'firebase/database';
import { api, $, $$, esc, rupees, h, toast, sheet, confirmDialog, busy, watchNetwork, debounce, istToday, fmtDateTime, timeAgo, itemsOf, orderMs, STATUS_LABEL, downloadBlob } from '../shared/core.js';
import { staffSession } from '../shared/staff-login.js';
import { installTactile } from '../shared/tactile.js';
import { initTheme, themeButton, chime } from '../shared/ui.js';
import { icon } from '../shared/icons.js';
import { staffPushState, enableStaffPush, disableStaffPush, refreshStaffPush } from '../shared/staff-push.js';
import { marketingView } from './marketing.js';
import { customersView, performanceView } from './people.js';
import { columnChart, rankedBars, tableView } from './charts.js';
import { cleanPhoto } from './photo-clean.js';
initTheme();

const A = { me: null, view: 'dashboard', staffTab: 'team', orders: new Map(), staff: {}, settings: {}, products: {}, categories: {}, alerts: [], range: { key: 'today', from: istToday(), to: istToday() }, orderFilter: 'active', orderQ: '', historyDays: 3 };
const ACTIVE = ['pending_confirmation', 'placed', 'accepted', 'packing', 'packed', 'out_for_delivery'];
const can = (p) => (A.me.permissions || []).includes('*') || (A.me.permissions || []).includes(p);
const isOwnerOrAdmin = () => ['owner', 'admin'].includes(A.me.role);
const SL = (s) => STATUS_LABEL.en[s] || s;
const statusBadge = (s) => `<span class="badge ${s === 'delivered' ? 'b-green' : ['cancelled', 'expired'].includes(s) ? 'b-red' : s === 'out_for_delivery' ? 'b-orange' : s === 'pending_confirmation' || s === 'payment_pending' ? 'b-amber' : 'b-blue'}">${esc(SL(s))}</span>`;
const NAV = [
  ['dashboard', 'dashboard', 'Dashboard', () => can('orders.read') || can('finance.read')],
  ['orders', 'receipt', 'Orders', () => can('orders.read')],
  ['finance', 'wallet', 'Workers & cash', () => can('finance.read')],
  ['upi', 'qr', 'UPI checks', () => can('finance.read')],
  ['products', 'basket', 'Products', () => can('products.manage')],
  ['marketing', 'megaphone', 'Marketing', () => can('products.manage') && ['owner', 'admin', 'manager'].includes(A.me.role)],
  ['customers', 'user', 'Customers', () => can('customers.read')],
  ['staff', 'users', 'Staff', () => can('staff.manage') || can('orders.manage') || can('reports')],
  ['settings', 'settings', 'Settings', () => can('settings')],
  ['alerts', 'bell', 'Alerts', () => can('orders.read') || can('finance.read')],
  ['audit', 'scroll', 'Audit log', () => can('orders.manage') && A.me.role !== 'cashier'],
  ['reports', 'download', 'Reports', () => can('reports')]
];

async function start() {
  installTactile();
  // Only roles with at least one back-office section (owner, admin, manager, cashier) may use this portal;
  // anyone else is signed out by staffSession and told "Unauthorized access".
  const { user, staff } = await staffSession({
    title: 'Sri Sai Admin', subtitle: 'Store management', portalName: 'admin portal',
    allow: (s) => { A.me = s; return NAV.some(n => n[3]()); },
    otherPortal: { href: 'worker.html', label: 'Open staff portal' }
  });
  A.me = staff;
  document.body.innerHTML = `<div class="a-shell"><aside class="a-side" id="aSide"><div class="a-brand"><img src="./assets/logo/app-icon-192.png" alt=""><div><b>Sri Sai Admin</b><span>${esc(staff.name)} · ${esc(staff.roleLabel)}</span></div></div>
    ${NAV.filter(n => n[3]()).map(([k, i, l]) => `<button class="a-nav" data-nav="${k}">${icon(i)}<span>${esc(l)}</span><span class="cnt" data-cnt="${k}" hidden></span></button>`).join('')}
    <div class="foot"><a href="worker.html" style="color:#cfe">Staff portal ›</a><br><button class="a-nav" id="aOut" style="padding:8px 0">${icon('logout', { size: 18 })}<span>Sign out</span></button></div></aside>
    <div class="a-main"><div class="a-top"><button class="icon-btn a-menu-btn" id="aMenu" aria-label="Menu">${icon('menu')}</button><h1 id="aTitle"></h1><span class="small muted" id="aClock"></span><button class="icon-btn alerts-btn" id="aAlerts"></button>${themeButton()}</div><div class="a-body" id="aBody"></div></div></div>`;
  watchNetwork({ offline: 'You are offline. Data shown may be out of date and changes will fail.' });
  $$('[data-nav]').forEach(b => b.onclick = () => { go(b.dataset.nav); $('#aSide').classList.remove('open'); });
  $('#aMenu').onclick = () => $('#aSide').classList.toggle('open');
  $('#aOut').onclick = async () => { await signOut(auth); location.reload(); };
  A.uid = user.uid;
  renderAlertsBtn();
  $('#aAlerts').onclick = (e) => busy(e.currentTarget, async () => {
    const was = staffPushState('admin');
    if (was === 'blocked') { toast('Notifications are blocked for this site. Allow them in the browser settings, then try again.', 'warn', 6000); return; }
    if (was === 'unsupported') { toast('Phone alerts are not available in this browser.', 'warn'); return; }
    try {
      const st = was === 'on' ? await disableStaffPush(A.uid, 'admin') : await enableStaffPush(A.uid, 'admin');
      toast(st === 'on' ? 'Order alerts are on for this device.' : st === 'blocked' ? 'Notifications were blocked.' : st === 'unsupported' ? 'Phone alerts are not available here.' : 'Order alerts are off for this device.', st === 'on' ? 'ok' : 'info');
    } catch (err) { toast(err.message, 'error'); }
    renderAlertsBtn();
  });
  refreshStaffPush(A.uid, 'admin');
  subscribe();
  const first = (location.hash.slice(1) && NAV.find(n => n[0] === location.hash.slice(1) && n[3]())) ? location.hash.slice(1) : NAV.find(n => n[3]())[0];
  go(first);
  setInterval(() => { if (A.view === 'orders' && !orderSheet) renderSoft(); }, 60000); // keep "for N min" current
  setInterval(() => { $('#aClock').textContent = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) + ' IST'; }, 15000);
}

function renderAlertsBtn() {
  const b = $('#aAlerts'); if (!b) return;
  const st = staffPushState('admin');
  b.hidden = st === 'unsupported';
  b.classList.toggle('on', st === 'on');
  b.innerHTML = icon(st === 'on' ? 'bellRing' : 'bell');
  const lbl = st === 'on' ? 'Order alerts on (tap to turn off)' : st === 'blocked' ? 'Order alerts blocked in this browser' : 'Turn on order alerts';
  b.setAttribute('aria-label', lbl); b.title = lbl;
}
const bootAt = Date.now();
function subscribe() {
  onValue(ref(db, 'settings'), s => { A.settings = s.val() || {}; if (A.view === 'settings' && !document.querySelector('#setForm')) render(); });
  onValue(ref(db, 'categories'), s => { A.categories = s.val() || {}; });
  if (can('orders.read')) {
    for (const st of ACTIVE) onValue(query(ref(db, 'orders'), orderByChild('status'), equalTo(st)), (s) => mergeOrders(s.val(), (o) => o.status === st), (e) => toast(e.message, 'error'));
    loadHistory();
  }
  if (can('staff.manage') || can('orders.manage') || can('finance.read')) onValue(ref(db, 'staff'), s => { A.staff = s.val() || {}; if (A.view === 'orders' || (A.view === 'staff' && A.staffTab === 'team')) renderSoft(); });
  if (can('products.manage')) onValue(ref(db, 'products'), s => { A.products = s.val() || {}; if (A.view === 'products') renderSoft(); });
  onValue(query(ref(db, 'alerts'), orderByChild('at'), limitToLast(150)), s => {
    A.alerts = Object.entries(s.val() || {}).map(([k, v]) => ({ ...v, _key: k })).sort((a, b) => b.at - a.at);
    const unread = A.alerts.filter(a => !a.read).length;
    const c = document.querySelector('[data-cnt="alerts"]'); if (c) { c.hidden = !unread; c.textContent = unread; }
    if (A.view === 'alerts' || A.view === 'dashboard') renderSoft();
  }, () => {});
}
const historyUnsub = { fn: null };
function loadHistory() {
  historyUnsub.fn && historyUnsub.fn();
  const since = new Date(Date.now() - A.historyDays * 86400000).toISOString();
  historyUnsub.fn = onValue(query(ref(db, 'orders'), orderByChild('createdAt'), startAt(since)), (s) => mergeOrders(s.val(), (o) => String(o.createdAt || '') >= since && !ACTIVE.includes(o.status)), (e) => toast(e.message, 'error'));
}
function mergeOrders(val, belongs) {
  const seen = new Set(), fresh = [];
  for (const [k, o] of Object.entries(val || {})) {
    if (!o) continue;
    // A new order arriving while the panel is open (not the ones loaded at start): sound + vibration.
    if (!A.orders.has(k) && ['placed', 'pending_confirmation'].includes(o.status) && Date.now() - bootAt > 5000 && orderMs(o) > bootAt - 120000) fresh.push(o);
    A.orders.set(k, { ...o, _key: k }); seen.add(k);
  }
  if (fresh.length && can('orders.manage')) { chime(); toast(fresh.length === 1 ? `New order #${fresh[0].id} · ${rupees(fresh[0].amountDue ?? fresh[0].total)}` : `${fresh.length} new orders`, 'warn', 6000); }
  // An order that left this status bucket may now be outside every listener (e.g. delivered, older
  // than the history window): fetch it once so the list never shows a stale status.
  for (const [k, o] of A.orders) {
    if (belongs(o) && !seen.has(k)) get(ref(db, `orders/${k}`)).then(s => { if (s.exists()) { A.orders.set(k, { ...s.val(), _key: k }); renderSoft(); if (orderSheet) renderOrderSheet(); } }).catch(() => {});
  }
  const n = [...A.orders.values()].filter(o => ['placed', 'pending_confirmation'].includes(o.status)).length;
  const c = document.querySelector('[data-cnt="orders"]'); if (c) { c.hidden = !n; c.textContent = n; }
  if (['orders', 'dashboard'].includes(A.view)) renderSoft();
  if (orderSheet) renderOrderSheet();
}
const renderSoft = debounce(() => { if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && $('#aBody').contains(document.activeElement)) return; render(); }, 250);

function go(v) { A.view = v; history.replaceState(null, '', '#' + v); $$('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === v)); render(); scrollTo({ top: 0 }); }
function render() {
  const nav = NAV.find(n => n[0] === A.view);
  $('#aTitle').textContent = nav ? nav[2] : '';
  const body = $('#aBody');
  const views = { dashboard, orders: ordersView, finance: financeView, upi: upiView, products: productsView, marketing: (b) => marketingView(b, { A, can, isOwnerOrAdmin }), customers: (b) => customersView(b, { isOwnerOrAdmin, openOrderByKey }), staff: staffView, settings: settingsView, alerts: alertsView, audit: auditView, reports: reportsView };
  (views[A.view] || dashboard)(body);
}

// ---------- Date range picker ----------
function rangeChips(onChange) {
  const R = A.range;
  const el = h(`<div class="toolbar"><div class="chips">${[['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['month', 'This month'], ['custom', 'Custom']].map(([k, l]) => `<button class="chip-btn ${R.key === k ? 'on' : ''}" data-r="${k}">${l}</button>`).join('')}</div>
    <span class="custom" ${R.key === 'custom' ? '' : 'hidden'}><input type="date" class="input" data-f value="${esc(R.from)}" max="${istToday()}"> → <input type="date" class="input" data-t value="${esc(R.to)}" max="${istToday()}"></span><span class="small muted">${esc(R.from === R.to ? R.from : R.from + ' → ' + R.to)} (IST)</span></div>`);
  el.querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
    const k = b.dataset.r; R.key = k;
    if (k === 'today') { R.from = R.to = istToday(); }
    else if (k === 'yesterday') { R.from = R.to = istToday(-1); }
    else if (k === '7d') { R.from = istToday(-6); R.to = istToday(); }
    else if (k === 'month') { R.from = istToday().slice(0, 8) + '01'; R.to = istToday(); }
    onChange();
  });
  el.querySelectorAll('[data-f],[data-t]').forEach(i => i.onchange = () => { R.from = el.querySelector('[data-f]').value || R.from; R.to = el.querySelector('[data-t]').value || R.to; if (R.to < R.from) R.to = R.from; onChange(); });
  return el;
}
const rangeQs = () => `from=${encodeURIComponent(A.range.from)}&to=${encodeURIComponent(A.range.to)}`;

// ---------- Dashboard ----------
const canSales = () => can('reports') || can('finance.read');
async function dashboard(body) {
  const today = istToday();
  const os = [...A.orders.values()];
  const todays = os.filter(o => istDate(orderMs(o)) === today);
  const delivered = os.filter(o => o.status === 'delivered' && istDate(o.deliveredAtMs || Date.parse(o.deliveredAt)) === today);
  const count = (st) => os.filter(o => o.status === st).length;
  const unread = A.alerts.filter(a => !a.read);
  const oldestWaiting = os.filter(o => o.status === 'placed').reduce((m, o) => Math.min(m, orderMs(o) || Infinity), Infinity);
  body.innerHTML = `<h2 class="sec-h">Right now</h2><div class="kpis">
      ${canSales() ? '' : `<div class="kpi"><div class="k">Orders today</div><div class="v">${todays.length}</div><div class="s">${todays.filter(o => o.status === 'cancelled').length} cancelled</div></div>`}
      <div class="kpi ${count('placed') ? 'warn' : ''}"><div class="k">Waiting to be taken</div><div class="v">${count('placed')}</div><div class="s">${Number.isFinite(oldestWaiting) ? 'oldest ' + esc(timeAgo(oldestWaiting)) : 'none waiting'}</div></div>
      <div class="kpi"><div class="k">Packing</div><div class="v">${count('accepted') + count('packing')}</div><div class="s">${count('packed')} packed, waiting for delivery</div></div>
      <div class="kpi"><div class="k">Out for delivery</div><div class="v">${count('out_for_delivery')}</div></div>
      ${canSales() ? '' : `<div class="kpi good"><div class="k">Delivered today</div><div class="v">${delivered.length}</div></div>`}
      <div class="kpi ${unread.length ? 'bad' : ''}"><div class="k">Unread alerts</div><div class="v">${unread.length}</div></div>
    </div>
    <div id="dashFin" class="mt"></div>
    <div class="cols2 mt-l"><div class="panel"><div class="panel-h"><h3>Live orders</h3><button class="btn btn-ghost btn-sm" data-goto="orders">All orders ›</button></div><div class="table-wrap">${ordersTable(os.filter(o => ACTIVE.includes(o.status)).sort((a, b) => orderMs(a) - orderMs(b)).slice(0, 12), true)}</div></div>
    <div class="panel"><div class="panel-h"><h3>Recent alerts</h3><button class="btn btn-ghost btn-sm" data-goto="alerts">All ›</button></div><div class="panel-b">${unread.slice(0, 8).map(alertRow).join('') || '<p class="muted small">No unread alerts.</p>'}</div></div></div>
    ${canSales() ? '<h2 class="sec-h mt-xl">Sales</h2><div id="salesRange"></div><div id="dashSales" class="sales"></div>' : ''}`;
  body.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => go(b.dataset.goto));
  bindOrderRows(body);
  if (canSales()) {
    const onRange = () => { $('#salesRange').replaceChildren(rangeChips(onRange)); renderSales(); };
    $('#salesRange').append(rangeChips(onRange));
    renderSales();
  }
  if (can('finance.read')) renderFinance(today);
}

// Finance tiles: refreshed at most every 30 s (the dashboard redraws on every order change).
const finCache = { at: 0, html: '' };
async function renderFinance(today) {
  const box = () => $('#dashFin');
  if (finCache.html) box().innerHTML = finCache.html;
  if (Date.now() - finCache.at < 30000) return;
  finCache.at = Date.now();
  try {
    const f = await api(`/api/admin/finance/summary?from=${today}&to=${today}`);
    const T = f.totals;
    finCache.html = `<div class="kpis">
      <div class="kpi"><div class="k">Collected today</div><div class="v">${rupees(T.period.collected)}</div><div class="s">Cash ${rupees(T.period.cash)} · UPI ${rupees(T.period.upi)}</div></div>
      <div class="kpi ${T.cashInHand > 0 ? 'warn' : ''}"><div class="k">Cash with workers</div><div class="v">${rupees(T.cashInHand)}</div><div class="s">not yet handed over</div></div>
      <div class="kpi ${f.pendingHandovers.length ? 'warn' : ''}"><div class="k">Handovers to confirm</div><div class="v">${f.pendingHandovers.length}</div><div class="s">${rupees(f.pendingHandovers.reduce((s, x) => s + x.declaredAmount, 0))}</div></div>
      <div class="kpi ${T.upiPendingAll > 0 ? 'warn' : ''}"><div class="k">UPI to verify</div><div class="v">${rupees(T.upiPendingAll)}</div><div class="s">${T.upiFlaggedAll ? rupees(T.upiFlaggedAll) + ' flagged' : 'all time'}</div></div>
      <div class="kpi"><div class="k">Workers online</div><div class="v">${f.workers.filter(w => w.shift?.status === 'online').length}</div><div class="s">of ${f.workers.filter(w => w.active).length} active</div></div>
    </div>`;
  } catch (e) { finCache.at = 0; finCache.html = `<div class="notice notice-warn">${esc(e.message)}</div>`; }
  if (box() && A.view === 'dashboard') box().innerHTML = finCache.html;
}

// Sales section: KPIs + orders by hour/day + top products for the chosen range. Cached for 60 s per range;
// while a new range loads, the previous one stays on screen, dimmed.
const salesCache = { qs: '', at: 0, data: null, loading: '' };
const hr12 = (h) => `${h % 12 || 12}${h < 12 || h === 24 ? 'am' : 'pm'}`;
async function renderSales() {
  const qs = rangeQs();
  const box = $('#dashSales'); if (!box) return;
  if (salesCache.data) drawSales(box, salesCache.data);
  else box.innerHTML = `<div class="kpis">${'<div class="kpi"><div class="skel skel-line w60"></div><div class="skel skel-big mt"></div></div>'.repeat(4)}</div><div class="cols2 mt-l"><div class="skel" style="height:260px"></div><div class="skel" style="height:260px"></div></div>`;
  const fresh = salesCache.qs === qs && Date.now() - salesCache.at < 60000;
  box.classList.toggle('stale', !fresh && !!salesCache.data);
  if (fresh || salesCache.loading === qs) return;
  salesCache.loading = qs;
  try {
    const d = await api(`/api/admin/sales?${qs}`, { method: 'GET' });
    Object.assign(salesCache, { qs, at: Date.now(), data: d });
  } catch (e) {
    const b = $('#dashSales');
    if (b) { b.classList.remove('stale'); b.innerHTML = `<div class="panel"><div class="empty-mini">${icon('warn', { size: 22 })}<span>${esc(e.message)}</span><button class="btn btn-ghost btn-sm" id="salesRetry">${icon('retry', { size: 16 })}<span>Try again</span></button></div></div>`; $('#salesRetry').onclick = () => renderSales(); }
    return;
  } finally { if (salesCache.loading === qs) salesCache.loading = ''; }
  const b = $('#dashSales');
  if (b && A.view === 'dashboard' && rangeQs() === qs) { b.classList.remove('stale'); drawSales(b, salesCache.data); }
}
function drawSales(box, s) {
  const days = s.daily.length;
  const span = s.from === s.to ? (s.from === istToday() ? 'today' : s.from) : `${s.from} → ${s.to}`;
  box.innerHTML = `<div class="kpis">
      <div class="kpi"><div class="k">Orders</div><div class="v prop">${s.orders}</div><div class="s">${s.cancelled} cancelled${s.active ? ` · ${s.active} open` : ''}</div></div>
      <div class="kpi good"><div class="k">Delivered sales</div><div class="v prop">${rupees(s.sales)}</div><div class="s">${s.delivered} delivered</div></div>
      <div class="kpi"><div class="k">Average order value</div><div class="v prop">${rupees(s.aov)}</div><div class="s">per delivered order</div></div>
      <div class="kpi"><div class="k">Items ordered</div><div class="v prop">${s.items}</div><div class="s">${days > 1 ? `over ${days} days` : esc(span)}</div></div>
    </div>
    <div class="cols2 mt-l">
      <div class="panel"><div class="panel-h"><div><h3>Orders by hour</h3><div class="panel-sub">When orders were placed (IST)${days > 1 ? `, all ${days} days added up` : ''}</div></div></div><div class="chart-b" id="chHour"></div><div id="chHourT"></div></div>
      <div class="panel"><div class="panel-h"><div><h3>Top products</h3><div class="panel-sub">By quantity ordered, cancelled orders left out</div></div></div><div class="chart-b" id="chTop"></div><div id="chTopT"></div></div>
    </div>
    ${days > 1 ? '<div class="panel mt-l"><div class="panel-h"><div><h3>Orders per day</h3><div class="panel-sub">Orders placed each day (IST)</div></div></div><div class="chart-b" id="chDay"></div><div id="chDayT"></div></div>' : ''}`;
  const hours = s.hourly.map((v, h) => ({ h, v }));
  const used = hours.filter(x => x.v > 0).map(x => x.h);
  const first = Math.min(7, ...used), last = Math.max(21, ...used);
  const hourly = hours.slice(first, last + 1).map(({ h, v }) => ({ label: `${hr12(h)}–${hr12(h + 1)}`, short: hr12(h).replace('am', 'a').replace('pm', 'p'), value: v }));
  if (!s.orders) box.querySelector('#chHour').innerHTML = `<div class="empty-mini">${icon('chart', { size: 22 })}<span>No orders in this period.</span></div>`;
  else {
    columnChart(box.querySelector('#chHour'), hourly, { title: 'Orders by hour of day', unit: 'orders' });
    box.querySelector('#chHourT').innerHTML = tableView(['Hour', 'Orders'], hourly.map(x => [x.label, String(x.value)]));
  }
  if (!s.top.length) box.querySelector('#chTop').innerHTML = `<div class="empty-mini">${icon('basket', { size: 22 })}<span>No products ordered in this period.</span></div>`;
  else {
    rankedBars(box.querySelector('#chTop'), s.top.map(p => ({ name: p.name, value: p.qty, tip: `${p.name} · ${rupees(p.sales)} · ${p.orders} order${p.orders === 1 ? '' : 's'}` })), { unit: '' });
    box.querySelector('#chTopT').innerHTML = tableView(['Product', 'Quantity', 'Sales', 'Orders'], s.top.map(p => [p.name, String(p.qty), rupees(p.sales), String(p.orders)]));
  }
  if (days > 1) {
    const dl = s.daily.map(d => { const dt = new Date(d.date + 'T00:00:00Z'); return { label: dt.toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }), short: dt.toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' }), value: d.orders, tip: `${dt.toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })} · ${rupees(d.sales)} delivered` }; });
    columnChart(box.querySelector('#chDay'), dl, { title: 'Orders per day', unit: 'orders', height: 180 });
    box.querySelector('#chDayT').innerHTML = tableView(['Day', 'Orders', 'Delivered', 'Delivered sales'], s.daily.map((d, i) => [dl[i].label, String(d.orders), String(d.delivered), rupees(d.sales)]));
  }
}
function istDate(ms) { return ms ? new Date(ms + 330 * 60000).toISOString().slice(0, 10) : ''; }

// ---------- Orders ----------
// How long an active order has been in its current step; amber/red past the usual time for that step.
const STEP_LIMIT_MIN = { placed: 5, accepted: 10, packing: 20, packed: 15, out_for_delivery: 45, pending_confirmation: 15 };
function stepAge(o) {
  if (!ACTIVE.includes(o.status)) return '';
  const since = Number(o.timeline?.[o.status]) || Date.parse(o.status === 'out_for_delivery' ? o.outForDeliveryAt : '') || orderMs(o);
  if (!since) return '';
  const m = Math.max(0, Math.floor((Date.now() - since) / 60000));
  const txt = m < 1 ? 'just now' : m < 60 ? `for ${m} min` : `for ${Math.floor(m / 60)} h ${m % 60} min`;
  return `<span class="tiny step-age ${m >= (STEP_LIMIT_MIN[o.status] || 30) ? 'late' : 'muted'}">${esc(txt)}</span>`;
}
function ordersTable(list, compact) {
  if (!list.length) return '<p class="muted small" style="padding:14px">No orders.</p>';
  return `<table class="tbl"><thead><tr><th>Order</th><th>Customer</th>${compact ? '' : '<th>Area</th>'}<th class="r">Amount</th><th>Status</th><th>Worker</th><th>Placed</th></tr></thead><tbody>${list.map(o => `<tr class="clickable" data-order="${esc(o._key)}"><td><b>#${esc(o.id || o._key)}</b>${o.deliveryIssue?.open ? ' <span class="badge b-red">issue</span>' : ''}${o.paymentMethod && o.paymentMethod !== 'cod' ? ' <span class="badge b-gray">legacy online</span>' : ''}</td><td>${esc(o.customer?.name || '')}</td>${compact ? '' : `<td>${esc(o.customer?.landmark || o.customer?.pin || '')}</td>`}<td class="r num">${rupees(o.paymentCollection?.collected ?? o.amountDue ?? o.total)}</td><td>${statusBadge(o.status)}${stepAge(o)}</td><td>${esc(o.claimedBy?.name || o.deliveredByName || '—')}${o.packedBy?.name && o.deliveryBy?.name && o.packedBy.name !== o.deliveryBy.name ? `<span class="tiny muted step-age">packed by ${esc(o.packedBy.name)}</span>` : ''}</td><td class="small muted">${esc(timeAgo(orderMs(o)))}</td></tr>`).join('')}</tbody></table>`;
}
function bindOrderRows(root) { root.querySelectorAll('[data-order]').forEach(r => r.onclick = () => openOrder(r.dataset.order)); }
function ordersView(body) {
  const F = [['active', 'Active'], ['placed', 'New'], ['packing', 'Packing'], ['out_for_delivery', 'Out for delivery'], ['issues', 'Issues'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled'], ['all', 'All']];
  let list = [...A.orders.values()];
  const f = A.orderFilter;
  if (f === 'active') list = list.filter(o => ACTIVE.includes(o.status));
  else if (f === 'packing') list = list.filter(o => ['accepted', 'packing', 'packed'].includes(o.status));
  else if (f === 'issues') list = list.filter(o => o.deliveryIssue?.open || o.paymentStatus === 'refund_manual_check_needed' || (o.paymentCollection && Math.abs(Number(o.paymentCollection.collected) - Number(o.amountDue ?? o.total)) > 0.009));
  else if (f === 'cancelled') list = list.filter(o => ['cancelled', 'expired'].includes(o.status));
  else if (f !== 'all') list = list.filter(o => o.status === f);
  const q = A.orderQ.trim().toLowerCase();
  if (q) list = list.filter(o => [o.id, o._key, o.customer?.name, o.customer?.phone, o.customer?.address].some(v => String(v || '').toLowerCase().includes(q)));
  list.sort((a, b) => ACTIVE.includes(f) || f === 'active' ? orderMs(a) - orderMs(b) : orderMs(b) - orderMs(a));
  body.innerHTML = `<div class="toolbar"><div class="chips">${F.map(([k, l]) => `<button class="chip-btn ${f === k ? 'on' : ''}" data-of="${k}">${l}</button>`).join('')}</div>
    <input class="input" id="oq" placeholder="Search order #, name, phone" value="${esc(A.orderQ)}" style="min-width:220px">
    <select class="input" id="oDays"><option value="3">Last 3 days</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></div>
    <div class="panel"><div class="table-wrap">${ordersTable(list.slice(0, 400))}</div></div>${list.length > 400 ? '<p class="small muted mt">Showing first 400. Narrow the search.</p>' : ''}`;
  body.querySelector('#oDays').value = String(A.historyDays);
  body.querySelectorAll('[data-of]').forEach(b => b.onclick = () => { A.orderFilter = b.dataset.of; render(); });
  body.querySelector('#oq').oninput = debounce((e) => { A.orderQ = e.target.value; render(); const i = $('#oq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250);
  body.querySelector('#oDays').onchange = (e) => { A.historyDays = Number(e.target.value); loadHistory(); };
  bindOrderRows(body);
}
let orderSheet = null;
/** Opens an order that may not be in the loaded window (e.g. from a customer's history). */
async function openOrderByKey(key) {
  if (!A.orders.has(key)) {
    try { const s = await get(ref(db, `orders/${key}`)); if (!s.exists()) { toast('Order not found', 'error'); return; } A.orders.set(key, { ...s.val(), _key: key }); } catch (e) { toast(e.message, 'error'); return; }
  }
  openOrder(key);
}
function openOrder(key) {
  orderSheet = sheet({ title: 'Order', wide: true, body: '<div id="osb"></div>', onClose: () => { orderSheet = null; } });
  orderSheet.key = key;
  renderOrderSheet();
}
function staffOptions(roles) {
  return Object.entries(A.staff).filter(([k, s]) => s && s.active === true && !k.startsWith('staff_inv_') && roles.includes(s.roleKey || (/packer/i.test(s.role || '') && !/deliver|rider/i.test(s.role || '') ? 'packer' : 'delivery')))
    .map(([k, s]) => `<option value="${esc(k)}">${esc(s.name)}${s.shift?.status === 'online' ? ' 🟢' : ''} — ${esc(s.roleKey || s.role || '')}</option>`).join('');
}
function renderOrderSheet() {
  if (!orderSheet) return;
  const o = A.orders.get(orderSheet.key);
  const el = orderSheet.body.querySelector('#osb');
  if (!o) { el.innerHTML = '<p class="muted">Order not loaded.</p>'; return; }
  const c = o.customer || {};
  const items = itemsOf(o);
  const un = o.unavailableItems || {};
  const pc = o.paymentCollection;
  const evs = Object.values(o.events || {}).sort((a, b) => (a.at || 0) - (b.at || 0));
  const tl = Object.entries(o.timeline || {}).sort((a, b) => a[1] - b[1]);
  const manage = can('orders.manage');
  const st = o.status;
  el.innerHTML = `<div class="row between wrap gap"><div><h2>#${esc(o.id || o._key)}</h2><div class="small muted">${esc(fmtDateTime(orderMs(o)))} · ${esc(o.source || 'web')}</div></div>${statusBadge(st)}</div>
    ${o.deliveryIssue?.open ? `<div class="notice notice-danger mt">${icon('warn', { size: 16 })} Delivery issue: ${esc(o.deliveryIssue.reason)} — ${esc(o.deliveryIssue.by || '')}</div>` : ''}
    ${o.paymentStatus === 'refund_manual_check_needed' ? '<div class="notice notice-warn mt">Legacy prepaid order was cancelled. Check the old payment record and refund manually if money was received.</div>' : ''}
    <div class="cols2 mt">
      <div class="panel"><div class="panel-h"><h3>Customer</h3>${c.phone ? `<a class="btn btn-ghost btn-sm" href="tel:+91${esc(c.phone)}">${icon('phone', { size: 16 })}<span>Call</span></a>` : ''}</div><div class="panel-b small"><b>${esc(c.name || '')}</b> · ${esc(c.phone || '')}<br>${esc(c.address || '')}${c.landmark ? ', ' + esc(c.landmark) : ''} ${esc(c.pin || '')}${c.notes ? `<div class="notice notice-info mt">${icon('file', { size: 16 })} ${esc(c.notes)}</div>` : ''}${c.scheduledSlot ? `<div class="mt">${icon('schedule', { size: 16 })} Scheduled: ${esc(c.scheduledSlot)}</div>` : ''}${o.customerAccountDeleted ? '<div class="badge b-gray mt">Account deleted</div>' : ''}</div></div>
      <div class="panel"><div class="panel-h"><h3>Payment</h3></div><div class="panel-b small">
        <div class="bill-row"><span>Items</span><span>${rupees(o.subtotal)}</span></div>${o.couponCode ? `<div class="bill-row"><span>Coupon ${esc(o.couponCode)}</span><span>− ${rupees(o.discount || 0)}</span></div>` : ''}<div class="bill-row"><span>Delivery fee</span><span>${rupees(o.deliveryFee || 0)}</span></div>${o.handlingFee ? `<div class="bill-row"><span>Handling fee</span><span>${rupees(o.handlingFee)}</span></div>` : ''}${o.tip ? `<div class="bill-row"><span>Tip for delivery partner</span><span>${rupees(o.tip)}</span></div>` : ''}<div class="bill-row strong"><span>Order total</span><span>${rupees(o.total)}</span></div>
        <div class="bill-row strong"><span>Amount due at door</span><span>${rupees(o.amountDue ?? o.total)}</span></div>
        <div class="mt">Method: <b>${esc(o.paymentMethod === 'cod' || !o.paymentMethod ? 'Pay on delivery (cash/UPI)' : o.paymentMethod + ' (legacy)')}</b>${o.payPref ? ` · customer plans to pay by <b>${o.payPref === 'upi' ? 'UPI' : 'cash'}</b>` : ''} · status <span class="badge b-gray">${esc(o.paymentStatus || '')}</span></div>
        ${pc ? `<div class="notice notice-ok mt">Recorded by ${esc(o.deliveredByName || '')}: cash ${rupees(pc.cash)} · UPI ${rupees(pc.upi)}${pc.upiRef ? ' (ref ' + esc(pc.upiRef) + ')' : ''} = <b>${rupees(pc.collected)}</b>${pc.cashTendered ? `<br><span class="small">Customer gave ${rupees(pc.cashTendered)} cash · change returned ${rupees(pc.changeGiven || 0)}</span>` : ''}${o.otpVerified === false ? '<br><b>Delivered without OTP (owner approval)</b>' : ' · OTP verified'}</div>` : ''}
      </div></div>
    </div>
    <div class="panel mt"><div class="panel-h"><h3>Items (${items.length})</h3></div><div class="table-wrap"><table class="tbl"><tbody>${items.map((it, i) => `<tr style="${un[i] ? 'text-decoration:line-through;color:var(--muted)' : ''}"><td>${esc(it.name)}<div class="tiny muted">${esc(it.nameTe || '')}</div></td><td>${esc(it.unit || '')}</td><td class="r">× ${Number(it.quantity) || 0}</td><td class="r num">${rupees((Number(it.price) || 0) * (Number(it.quantity) || 0))}</td><td>${o.packingChecks?.[i] ? '✓' : un[i] ? 'N/A' : ''}</td></tr>`).join('')}</tbody></table></div></div>
    ${manage ? `<div class="panel mt"><div class="panel-h"><h3>Actions</h3></div><div class="panel-b col gap">
      ${ACTIVE.includes(st) && st !== 'pending_confirmation' ? `<div class="row gap wrap"><select class="input" id="asg" style="max-width:320px"><option value="">Assign to…</option>${staffOptions(['out_for_delivery', 'packed'].includes(st) ? ['delivery'] : ['delivery', 'packer'])}</select><button class="btn btn-primary btn-sm" id="asgGo">${o.claimedBy ? 'Reassign' : 'Assign'}</button>${o.claimedByUid ? '<button class="btn btn-ghost btn-sm" id="relGo">Release to pool</button>' : ''}<span class="small muted">Now: ${esc(o.claimedBy?.name || 'unassigned')}</span></div>` : ''}
      <div class="row gap wrap">
        ${st === 'placed' ? '<button class="btn btn-soft btn-sm" data-st="accepted">Accept</button>' : ''}
        ${st === 'accepted' ? '<button class="btn btn-soft btn-sm" data-st="packing">Start packing</button>' : ''}
        ${['accepted', 'packing'].includes(st) ? '<button class="btn btn-soft btn-sm" data-st="packed">Mark packed</button>' : ''}
        ${st === 'out_for_delivery' ? '<button class="btn btn-ghost btn-sm" data-st="packed">Return to packed (failed attempt)</button><button class="btn btn-ghost btn-sm" id="reOtp">Reset delivery code</button>' : ''}
        ${st === 'out_for_delivery' && isOwnerOrAdmin() ? '<button class="btn btn-accent btn-sm" id="ovr">Approve delivery without code…</button>' : ''}
        ${o.deliveryIssue?.open ? '<button class="btn btn-soft btn-sm" id="resIss">Mark issue resolved</button>' : ''}
        ${!['delivered', 'cancelled', 'expired'].includes(st) ? '<button class="btn btn-danger-ghost btn-sm" id="cxl">Cancel order…</button>' : ''}
        <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://wa.me/91${esc(c.phone || '')}?text=${encodeURIComponent(`Hello ${c.name || ''}, this is Sri Sai about your order #${o.id}.`)}">WhatsApp customer</a>
      </div></div></div>` : ''}
    <div class="cols2 mt"><div class="panel"><div class="panel-h"><h3>Timeline</h3></div><div class="panel-b"><ul class="tl">${tl.map(([k, v]) => `<li><span>${esc(fmtDateTime(v))}</span><span>${esc(SL(k))}</span></li>`).join('')}</ul></div></div>
    <div class="panel"><div class="panel-h"><h3>Events</h3></div><div class="panel-b"><ul class="tl">${evs.map(e => `<li><span>${esc(fmtDateTime(e.at))}</span><span>${esc(e.event || '')}${e.by ? ' · ' + esc(e.by) : ''}${e.reason ? ' — ' + esc(e.reason) : ''}${e.to ? ' → ' + esc(e.to) : ''}${e.item ? ' — ' + esc(e.item) : ''}</span></li>`).join('') || '<li class="muted">No events.</li>'}</ul></div></div></div>`;
  const B = el;
  const key = o._key;
  const run = (btn, path, body, msg) => busy(btn, async () => { try { await api(path, { body }); toast(msg || 'Done', 'ok'); } catch (e) { toast(e.message, 'error', 6000); } });
  B.querySelector('#asgGo')?.addEventListener('click', (e) => { const v = B.querySelector('#asg').value; if (!v) return toast('Choose a staff member', 'warn'); run(e.currentTarget, '/api/admin/order/assign', { pushKey: key, staffUid: v, reason: 'Assigned from admin' }, 'Assigned'); });
  B.querySelector('#relGo')?.addEventListener('click', async (e) => { const r = await confirmDialog('Release this order back to the pool?', { input: { label: 'Reason', min: 3 } }); if (r) run(e.target, '/api/admin/release-to-pool', { pushKey: key, reason: r }, 'Released'); });
  B.querySelectorAll('[data-st]').forEach(b => b.onclick = () => run(b, '/api/admin/order/status', { pushKey: key, newStatus: b.dataset.st }, 'Status updated'));
  B.querySelector('#reOtp')?.addEventListener('click', async (e) => { if (await confirmDialog('Reset the delivery code? The worker must tap "Resend code" to send a fresh code to the customer.', { okText: 'Reset' })) run(e.target, '/api/admin/reissue-delivery-otp', { pushKey: key }, 'Delivery code reset'); });
  B.querySelector('#resIss')?.addEventListener('click', async (e) => { const n = await confirmDialog('Resolve this delivery issue?', { input: { label: 'What was done?', min: 3 } }); if (n) run(e.target, '/api/admin/order/resolve-issue', { pushKey: key, note: n }, 'Resolved'); });
  B.querySelector('#cxl')?.addEventListener('click', async (e) => { const r = await confirmDialog(`Cancel order #${o.id}? Reserved stock is returned. The customer is notified.`, { danger: true, okText: 'Cancel order', cancelText: 'Keep', input: { label: 'Reason (shown to customer)', min: 3 } }); if (r) run(e.target, '/api/cancel-order', { pushKey: key, reason: r }, 'Order cancelled'); });
  B.querySelector('#ovr')?.addEventListener('click', () => overrideDelivery(o));
}
function overrideDelivery(o) {
  const due = Number(o.amountDue ?? o.total) || 0;
  const s = sheet({ title: `Approve delivery #${o.id} without code`, body: `<div class="notice notice-warn">Use only when the customer could not open the app to see the code and you have confirmed delivery yourself (e.g. phone call with the customer). This is recorded in the audit log with your name.</div>
    <label class="field mt"><span>How did you confirm the delivery? (min 10 characters)</span><textarea id="ovR" maxlength="300"></textarea></label>
    <div class="form-grid"><label class="field"><span>Payment method</span><select id="ovM"><option value="cash">Cash</option><option value="upi">UPI</option><option value="split">Cash + UPI</option></select></label><label class="field"><span>Cash (₹)</span><input id="ovC" inputmode="decimal" value="${due}"></label><label class="field"><span>UPI (₹)</span><input id="ovU" inputmode="decimal" value="0"></label><label class="field"><span>UPI reference (optional)</span><input id="ovRef" maxlength="35"></label><label class="field full"><span>Difference reason (if amount differs)</span><input id="ovD" maxlength="200"></label></div>
    <button class="btn btn-accent btn-lg btn-block" id="ovGo">Approve & record payment</button>` });
  s.body.querySelector('#ovGo').onclick = (e) => busy(e.currentTarget, async () => {
    const v = (id) => s.body.querySelector(id).value;
    try {
      await api('/api/admin/order/deliver-override', { body: { pushKey: o._key, reason: v('#ovR'), payment: { method: v('#ovM'), cashAmount: Number(v('#ovC')), upiAmount: Number(v('#ovU')), upiRef: v('#ovRef'), differenceReason: v('#ovD') } } });
      toast('Delivery approved and payment recorded', 'ok'); s.close();
    } catch (err) { toast(err.message, 'error', 6000); }
  });
}

// ---------- Workers & cash ----------
async function financeView(body) {
  body.innerHTML = '';
  body.appendChild(rangeChips(() => render()));
  const box = h('<div><div class="skel" style="height:240px"></div></div>');
  body.appendChild(box);
  try {
    const f = await api('/api/admin/finance/summary?' + rangeQs());
    const T = f.totals;
    box.innerHTML = `<div class="kpis">
      <div class="kpi"><div class="k">Deliveries</div><div class="v">${T.period.deliveries}</div><div class="s">${T.period.otpVerified} with customer code</div></div>
      <div class="kpi good"><div class="k">Collected</div><div class="v">${rupees(T.period.collected)}</div><div class="s">due ${rupees(T.period.totalDue)}</div></div>
      <div class="kpi"><div class="k">💵 Cash</div><div class="v">${rupees(T.period.cash)}</div><div class="s">${rupees(T.period.handedOver)} handed over in period</div></div>
      <div class="kpi"><div class="k">📱 UPI</div><div class="v">${rupees(T.period.upi)}</div><div class="s">✓ ${rupees(T.period.upiVerified)} · ⏳ ${rupees(T.period.upiPending)} · ⚑ ${rupees(T.period.upiFlagged)}</div></div>
      <div class="kpi ${T.cashInHand > 0 ? 'warn' : ''}"><div class="k">Cash with workers now</div><div class="v">${rupees(T.cashInHand)}</div></div>
      <div class="kpi ${T.period.differences ? 'bad' : ''}"><div class="k">Amount differences</div><div class="v">${T.period.differences}</div></div>
    </div>
    ${f.pendingHandovers.length ? `<div class="panel mt-l"><div class="panel-h"><h3>Cash handovers waiting for you</h3></div><div class="table-wrap"><table class="tbl"><thead><tr><th>Worker</th><th>Requested</th><th class="r">Declared</th><th>Note</th><th></th></tr></thead><tbody>${f.pendingHandovers.map(x => `<tr><td><b>${esc(x.workerName)}</b></td><td>${esc(fmtDateTime(x.requestedAt))}</td><td class="r num">${rupees(x.declaredAmount)}</td><td class="small">${esc(x.note)}</td><td>${can('finance.confirm') ? `<button class="btn btn-primary btn-sm" data-hoc="${esc(x.id)}" data-amt="${x.declaredAmount}" data-w="${esc(x.workerUid)}">Count & confirm</button> <button class="btn btn-ghost btn-sm" data-hor="${esc(x.id)}">Reject</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
    <div class="panel mt-l"><div class="panel-h"><h3>Workers</h3>${can('finance.confirm') ? '<button class="btn btn-ghost btn-sm" id="directHo">Record cash received…</button>' : ''}</div><div class="table-wrap"><table class="tbl"><thead><tr><th>Worker</th><th>Shift</th><th class="r">Deliveries</th><th class="r">Due</th><th class="r">Collected</th><th class="r">Cash</th><th class="r">UPI</th><th class="r">UPI to verify</th><th class="r">Handed over</th><th class="r">Cash with worker</th><th class="r">Diff.</th></tr></thead><tbody>
      ${f.workers.map(w => `<tr class="clickable" data-wk="${esc(w.uid)}"><td><b>${esc(w.name)}</b><div class="tiny muted">${esc(w.roleLabel || '')}${w.active ? '' : ' · inactive'}</div></td><td>${w.shift?.status === 'online' ? `<span class="badge b-green">Online ${esc(timeAgo(w.shift.since))}</span>` : '<span class="badge b-gray">Offline</span>'}</td><td class="r">${w.period.deliveries}</td><td class="r num">${rupees(w.period.totalDue)}</td><td class="r num">${rupees(w.period.collected)}</td><td class="r num">${rupees(w.period.cash)}</td><td class="r num">${rupees(w.period.upi)}</td><td class="r num">${w.upiPendingAll ? `<span class="badge b-amber">${rupees(w.upiPendingAll)}</span>` : '—'}</td><td class="r num">${rupees(w.period.handedOver)}</td><td class="r num"><b>${rupees(w.cashInHand)}</b>${w.pendingHandover ? '<div class="tiny muted">handover pending</div>' : ''}</td><td class="r">${w.period.differences ? `<span class="badge b-red">${w.period.differences}</span>` : '—'}</td></tr>`).join('') || '<tr><td colspan="11" class="muted">No workers.</td></tr>'}
    </tbody></table></div></div>
    <p class="tiny muted mt">"Recorded" amounts are what workers entered at the door. UPI is only counted as received after you verify it in UPI checks. Cash is settled only when you count it and confirm a handover. Records start from the date the new delivery system went live.</p>`;
    box.querySelectorAll('[data-hoc]').forEach(b => b.onclick = () => confirmHandover(b.dataset.hoc, Number(b.dataset.amt), f.workers.find(w => w.uid === b.dataset.w)));
    box.querySelectorAll('[data-hor]').forEach(b => b.onclick = async () => { const n = await confirmDialog('Reject this handover request? The cash stays recorded with the worker.', { danger: true, okText: 'Reject', input: { label: 'Reason', min: 3 } }); if (n) { try { await api('/api/admin/handover/reject', { body: { id: b.dataset.hor, note: n } }); toast('Rejected', 'ok'); render(); } catch (e) { toast(e.message, 'error'); } } });
    box.querySelectorAll('[data-wk]').forEach(r => r.onclick = () => workerDetail(r.dataset.wk));
    box.querySelector('#directHo')?.addEventListener('click', () => directHandover(f.workers));
  } catch (e) { box.innerHTML = `<div class="notice notice-danger">${esc(e.message)}</div>`; }
}
function confirmHandover(id, declared, w) {
  const s = sheet({ title: `Confirm cash from ${w?.name || 'worker'}`, body: `<p class="small">Worker declared <b>${rupees(declared)}</b>. Their recorded cash with them is <b>${rupees(w?.cashInHand ?? 0)}</b>. Count the cash and enter the actual amount received.</p>
    <label class="field mt"><span>Amount counted (₹)</span><input id="hcA" inputmode="decimal" value="${declared}"></label><label class="field"><span>Note (required if different)</span><input id="hcN" maxlength="200"></label><button class="btn btn-primary btn-lg btn-block" id="hcGo">Confirm received</button>` });
  s.body.querySelector('#hcGo').onclick = (e) => busy(e.currentTarget, async () => {
    try { await api('/api/admin/handover/confirm', { body: { id, receivedAmount: Number(s.body.querySelector('#hcA').value), note: s.body.querySelector('#hcN').value } }); toast('Handover confirmed', 'ok'); s.close(); render(); } catch (err) { toast(err.message, 'error', 6000); }
  });
}
function directHandover(workers) {
  const s = sheet({ title: 'Record cash received from a worker', body: `<label class="field"><span>Worker</span><select id="dhW">${workers.filter(w => w.cashInHand > 0).map(w => `<option value="${esc(w.uid)}">${esc(w.name)} — ${rupees(w.cashInHand)} with them</option>`).join('')}</select></label><label class="field"><span>Amount counted (₹)</span><input id="dhA" inputmode="decimal"></label><label class="field"><span>Note</span><input id="dhN" maxlength="200"></label><button class="btn btn-primary btn-lg btn-block" id="dhGo">Record</button>` });
  s.body.querySelector('#dhGo').onclick = (e) => busy(e.currentTarget, async () => {
    try { await api('/api/admin/handover/record', { body: { workerUid: s.body.querySelector('#dhW').value, receivedAmount: Number(s.body.querySelector('#dhA').value), note: s.body.querySelector('#dhN').value } }); toast('Recorded', 'ok'); s.close(); render(); } catch (err) { toast(err.message, 'error', 6000); }
  });
}
async function workerDetail(uid) {
  const s = sheet({ title: 'Worker details', wide: true, body: '<div class="skel" style="height:200px"></div>' });
  try {
    const f = await api(`/api/admin/finance/summary?${rangeQs()}&workerUid=${encodeURIComponent(uid)}`);
    const w = f.workers[0];
    if (!w) { s.body.innerHTML = '<p>No data.</p>'; return; }
    s.body.innerHTML = `<div class="row between wrap"><div><h2>${esc(w.name)}</h2><div class="small muted">${esc(w.roleLabel)} · ${esc(w.phone)} · ${esc(f.from)} → ${esc(f.to)}</div></div><div><b>Cash with worker: ${rupees(w.cashInHand)}</b></div></div>
      <div class="kpis mt"><div class="kpi"><div class="k">Deliveries</div><div class="v">${w.period.deliveries}</div></div><div class="kpi"><div class="k">Collected</div><div class="v">${rupees(w.period.collected)}</div></div><div class="kpi"><div class="k">Cash</div><div class="v">${rupees(w.period.cash)}</div></div><div class="kpi"><div class="k">UPI</div><div class="v">${rupees(w.period.upi)}</div></div><div class="kpi"><div class="k">Handed over</div><div class="v">${rupees(w.period.handedOver)}</div></div></div>
      <div class="panel mt"><div class="panel-h"><h3>Deliveries</h3></div><div class="table-wrap"><table class="tbl"><thead><tr><th>Time</th><th>Order</th><th>Customer</th><th class="r">Due</th><th class="r">Cash</th><th class="r">UPI</th><th>UPI ref</th><th>UPI check</th><th>Code</th><th>Diff.</th>${can('finance.adjust') ? '<th></th>' : ''}</tr></thead><tbody>
      ${(w.rows || []).map(r => `<tr><td class="small">${esc(fmtDateTime(r.deliveredAt))}</td><td>#${esc(r.orderId)}</td><td>${esc(r.customerName || '')}</td><td class="r num">${rupees(r.amountDue)}</td><td class="r num">${rupees(r.cash)}</td><td class="r num">${rupees(r.upi)}</td><td class="small">${esc(r.upiRef || '')}</td><td>${r.upiStatus === 'na' ? '' : `<span class="badge ${r.upiStatus === 'verified' ? 'b-green' : r.upiStatus === 'flagged' ? 'b-red' : 'b-amber'}">${esc(r.upiStatus)}</span>`}</td><td>${r.otpVerified ? '✓' : '<span class="badge b-amber">override</span>'}</td><td>${Math.abs(r.difference || 0) > 0.009 ? `<span class="badge b-red" title="${esc(r.differenceReason || '')}">${rupees(r.difference)}</span>` : ''}${r.adjusted ? ' <span class="badge b-gray">adjusted</span>' : ''}</td>${can('finance.adjust') ? `<td><button class="btn btn-ghost btn-sm" data-adj="${esc(r.orderKey)}" data-oid="${esc(r.orderId)}">Correct…</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="11" class="muted">No deliveries in this period.</td></tr>'}</tbody></table></div></div>
      <div class="panel mt"><div class="panel-h"><h3>Handovers</h3></div><div class="table-wrap"><table class="tbl"><tbody>${(w.handovers || []).map(x => `<tr><td>${esc(fmtDateTime(x.requestedAt))}</td><td><span class="badge ${x.status === 'confirmed' ? 'b-green' : x.status === 'rejected' ? 'b-red' : 'b-amber'}">${esc(x.status)}</span></td><td class="r">declared ${rupees(x.declaredAmount)}</td><td class="r">received ${x.receivedAmount == null ? '—' : rupees(x.receivedAmount)}</td><td class="small">${esc(x.confirmedByName || '')} ${esc(x.adminNote || '')}</td></tr>`).join('') || '<tr><td class="muted">None in this period.</td></tr>'}</tbody></table></div></div>`;
    s.body.querySelectorAll('[data-adj]').forEach(b => b.onclick = () => adjustLedger(b.dataset.adj, b.dataset.oid));
  } catch (e) { s.body.innerHTML = `<div class="notice notice-danger">${esc(e.message)}</div>`; }
}
function adjustLedger(orderKey, orderId) {
  const s = sheet({ title: `Correct collection for #${orderId}`, body: `<div class="notice notice-info">The original record is never changed. A correction entry is added with your name and reason, and totals use original + corrections.</div>
    <div class="form-grid mt"><label class="field"><span>Cash change (₹, can be negative)</span><input id="ajC" inputmode="decimal" value="0"></label><label class="field"><span>UPI change (₹, can be negative)</span><input id="ajU" inputmode="decimal" value="0"></label></div>
    <label class="field"><span>Reason (min 10 characters)</span><textarea id="ajR" maxlength="300"></textarea></label><button class="btn btn-primary btn-lg btn-block" id="ajGo">Add correction</button>` });
  s.body.querySelector('#ajGo').onclick = (e) => busy(e.currentTarget, async () => {
    try { await api('/api/admin/ledger/adjust', { body: { orderKey, cashDelta: Number(s.body.querySelector('#ajC').value), upiDelta: Number(s.body.querySelector('#ajU').value), reason: s.body.querySelector('#ajR').value } }); toast('Correction added', 'ok'); s.close(); } catch (err) { toast(err.message, 'error', 6000); }
  });
}

// ---------- UPI checks ----------
let upiStatus = 'pending';
async function upiView(body) {
  body.innerHTML = `<div class="toolbar"><div class="chips">${[['pending', 'To verify'], ['flagged', 'Flagged'], ['verified', 'Verified'], ['all', 'All']].map(([k, l]) => `<button class="chip-btn ${upiStatus === k ? 'on' : ''}" data-us="${k}">${l}</button>`).join('')}</div></div><div id="upiRange"></div><div class="notice notice-info mb">Open your UPI / bank app and find each payment by amount and time (and reference number, if the worker entered one) before marking it verified. Never verify from a screenshot alone.</div><div id="upiBox"><div class="skel" style="height:200px"></div></div>`;
  body.querySelectorAll('[data-us]').forEach(b => b.onclick = () => { upiStatus = b.dataset.us; render(); });
  const allTime = upiStatus === 'pending' || upiStatus === 'flagged';
  if (!allTime) $('#upiRange').appendChild(rangeChips(() => render()));
  try {
    const r = await api(`/api/admin/finance/upi?status=${allTime ? upiStatus : 'all'}&${rangeQs()}`);
    let list = r.rows || [];
    if (upiStatus === 'verified') list = list.filter(x => x.status === 'verified');
    $('#upiBox').innerHTML = `<div class="panel"><div class="table-wrap"><table class="tbl"><thead><tr><th>Collected</th><th>Order</th><th>Worker</th><th class="r">Amount</th><th>UPI ref</th><th>Status</th><th>Checked by</th><th></th></tr></thead><tbody>${list.map(x => `<tr><td class="small">${esc(fmtDateTime(x.collectedAt))}</td><td>#${esc(x.orderId)}</td><td>${esc(x.workerName)}</td><td class="r num"><b>${rupees(x.amount)}</b></td><td>${x.upiRef ? `<code>${esc(x.upiRef)}</code>` : '<span class="muted small">—</span>'}</td><td><span class="badge ${x.status === 'verified' ? 'b-green' : x.status === 'flagged' ? 'b-red' : 'b-amber'}">${esc(x.status)}</span>${x.note ? `<div class="tiny muted">${esc(x.note)}</div>` : ''}</td><td class="small">${esc(x.reconciledBy || '')}</td><td>${can('finance.confirm') ? `${x.status !== 'verified' ? `<button class="btn btn-primary btn-sm" data-uv="${esc(x.orderKey)}">Verified ✓</button> ` : ''}${x.status !== 'flagged' ? `<button class="btn btn-danger-ghost btn-sm" data-uf="${esc(x.orderKey)}">Flag</button>` : ''}` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nothing here.</td></tr>'}</tbody></table></div></div>`;
    $$('[data-uv]').forEach(b => b.onclick = () => busy(b, async () => { try { await api('/api/admin/upi/reconcile', { body: { orderKey: b.dataset.uv, status: 'verified', note: 'Matched in merchant account' } }); toast('Verified', 'ok'); render(); } catch (e) { toast(e.message, 'error'); } }));
    $$('[data-uf]').forEach(b => b.onclick = async () => { const n = await confirmDialog('Flag this UPI payment as a problem? The owner is alerted.', { danger: true, okText: 'Flag', input: { label: 'What is wrong? (not found, wrong amount…)', min: 3 } }); if (n) { try { await api('/api/admin/upi/reconcile', { body: { orderKey: b.dataset.uf, status: 'flagged', note: n } }); toast('Flagged', 'ok'); render(); } catch (e) { toast(e.message, 'error'); } } });
  } catch (e) { $('#upiBox').innerHTML = `<div class="notice notice-danger">${esc(e.message)}</div>`; }
}

// ---------- Products ----------
let prodQ = '', prodCat = '';
/** Stock column: product stock, or the lowest size stock, with a Low / Out badge at or below the low-stock level. */
function stockCell(p) {
  const low = Number(A.settings.lowStockThreshold) || 5;
  const badge = (q, label) => `<span class="badge ${q ? 'b-amber' : 'b-red'}">${q ? 'Low · ' + q : 'Out'}${label ? ' · ' + esc(label) : ''}</span>`;
  if (typeof p.stockQty === 'number') return p.stockQty <= low ? badge(p.stockQty, '') : String(p.stockQty);
  const tracked = Object.values(p.variants || {}).filter(v => v && v.active !== false && typeof v.stockQty === 'number').sort((a, b) => a.stockQty - b.stockQty);
  if (tracked.length && tracked[0].stockQty <= low) return badge(tracked[0].stockQty, tracked[0].label);
  return '<span class="muted">—</span>';
}
function productsView(body) {
  const cats = Object.entries(A.categories).sort((a, b) => (a[1].order || 99) - (b[1].order || 99));
  let list = Object.entries(A.products).map(([id, p]) => ({ ...p, id })).filter(p => !p.archived);
  if (prodCat) list = list.filter(p => (p.categoryId || p.category) === prodCat);
  if (prodQ) { const q = prodQ.toLowerCase(); list = list.filter(p => [p.name, p.nameTe, p.keywords, p.id].some(v => String(v || '').toLowerCase().includes(q))); }
  list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  body.innerHTML = `<div class="toolbar"><input class="input" id="pq" placeholder="Search products" value="${esc(prodQ)}"><select class="input" id="pc"><option value="">All categories</option>${cats.map(([id, c]) => `<option value="${esc(id)}" ${prodCat === id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <button class="btn btn-primary btn-sm" id="pNew">＋ Product</button><button class="btn btn-ghost btn-sm" id="pCats">Categories</button><button class="btn btn-ghost btn-sm" id="pExp">Export CSV</button><label class="btn btn-ghost btn-sm">Import CSV<input type="file" accept=".csv,text/csv" id="pImp" hidden></label><span class="small muted">${list.length} products</span></div>
    <div class="panel"><div class="table-wrap"><table class="tbl"><thead><tr><th></th><th>Product</th><th>Unit</th><th class="r">Price</th><th class="r">MRP</th><th class="r">Stock qty</th><th>In stock</th><th></th></tr></thead><tbody>${list.map(p => `<tr><td><div class="prod-thumb">${p.image && /^https:/.test(p.image) ? `<img src="${esc(p.image)}" alt="" loading="lazy">` : (A.categories[p.categoryId || p.category]?.icon || '🛒')}</div></td><td><b>${esc(p.name)}</b><div class="tiny muted">${esc(p.nameTe || '')} · ${esc(A.categories[p.categoryId || p.category]?.name || p.categoryId || p.category || '')}${p.hasImage ? ' · 🖼' : ''}${p.bestseller ? ' · ⭐' : ''}${p.variants ? ` · ${Object.keys(p.variants).length} sizes` : ''}</div></td><td>${esc(p.unit || '')}</td><td class="r num">${rupees(p.price)}</td><td class="r num">${rupees(p.mrp || p.price)}</td><td class="r">${stockCell(p)}</td><td><label class="switch"><input type="checkbox" data-stk="${esc(p.id)}" ${p.inStock !== false ? 'checked' : ''}><span></span></label></td><td><button class="btn btn-ghost btn-sm" data-pe="${esc(p.id)}">Edit</button></td></tr>`).join('')}</tbody></table></div></div>`;
  body.querySelector('#pq').oninput = debounce((e) => { prodQ = e.target.value; render(); const i = $('#pq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250);
  body.querySelector('#pc').onchange = (e) => { prodCat = e.target.value; render(); };
  body.querySelector('#pNew').onclick = () => editProduct(null);
  body.querySelector('#pCats').onclick = editCategories;
  body.querySelector('#pExp').onclick = exportProducts;
  body.querySelector('#pImp').onchange = (e) => e.target.files[0] && importProducts(e.target.files[0]);
  body.querySelectorAll('[data-pe]').forEach(b => b.onclick = () => editProduct(b.dataset.pe));
  body.querySelectorAll('[data-stk]').forEach(i => i.onchange = async () => { try { await update(ref(db, `products/${i.dataset.stk}`), { inStock: i.checked, updatedAt: new Date().toISOString() }); toast(i.checked ? 'In stock' : 'Marked out of stock', 'ok'); } catch (e) { i.checked = !i.checked; toast(e.message, 'error'); } });
}
async function compressImage(file) {
  const img = await createImageBitmap(file instanceof Blob ? file : await (async () => { const i = new Image(); i.src = file; await i.decode(); return i; })());
  const max = 640; const sc = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  for (const q of [0.82, 0.7, 0.55, 0.4]) {
    let d = c.toDataURL('image/webp', q);
    if (!d.startsWith('data:image/webp')) d = c.toDataURL('image/jpeg', q);
    if (d.length < 440000) return d;
  }
  throw new Error('Image is too large even after compression. Use a smaller photo.');
}
function editProduct(id) {
  const p = id ? { ...A.products[id] } : { inStock: true };
  const cats = Object.entries(A.categories).sort((a, b) => (a[1].order || 99) - (b[1].order || 99));
  let newImage = null;
  const s = sheet({ title: id ? 'Edit product' : 'New product', wide: true, body: `<div class="form-grid">
    <label class="field"><span>Name (English)</span><input id="fN" maxlength="120" value="${esc(p.name || '')}"></label>
    <label class="field"><span>Name (Telugu)</span><input id="fT" maxlength="120" value="${esc(p.nameTe || '')}"></label>
    <label class="field"><span>Selling price (₹)</span><input id="fP" inputmode="decimal" value="${esc(p.price ?? '')}"></label>
    <label class="field"><span>MRP (₹)</span><input id="fM" inputmode="decimal" value="${esc(p.mrp ?? '')}"></label>
    <label class="field"><span>Unit (e.g. 1 kg, 500 ml)</span><input id="fU" maxlength="30" value="${esc(p.unit || '')}"></label>
    <label class="field"><span>Category</span><select id="fC">${cats.map(([cid, c]) => `<option value="${esc(cid)}" ${(p.categoryId || p.category) === cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <label class="field"><span>Stock quantity (empty = not tracked)</span><input id="fQ" inputmode="numeric" value="${esc(typeof p.stockQty === 'number' ? p.stockQty : '')}"></label>
    <label class="field"><span>Search words (other names, spellings)</span><input id="fK" maxlength="200" value="${esc(p.keywords || '')}" placeholder="tamata, tomato, టమాటా"></label>
    <label class="row gap"><input type="checkbox" id="fS" ${p.inStock !== false ? 'checked' : ''}> In stock</label>
    <label class="row gap"><input type="checkbox" id="fB" ${p.bestseller ? 'checked' : ''}> Best seller</label>
    <label class="field full"><span>Description (optional)</span><textarea id="fDs" maxlength="400" rows="2">${esc(p.description || '')}</textarea></label>
    <div class="field full mt"><span>Photo</span>
      <div class="ph-edit">
        <div class="ph-prev" id="fIprev" aria-live="polite"><span class="ph-none">No photo yet</span></div>
        <div class="ph-side">
          <div class="row gap wrap">
            <label class="btn btn-ghost btn-sm ph-pick">${icon('image', { size: 16 })} Add photo<input type="file" accept="image/*" id="fI" class="sr-only"></label>
            <button type="button" class="btn btn-ghost btn-sm" id="fIcur" hidden>Clean up current photo</button>
            <button type="button" class="btn btn-ghost btn-sm" id="fIundo" hidden>Undo</button>
          </div>
          <label class="row gap ph-opt"><input type="checkbox" id="fIw" checked> White background</label>
          <label class="ph-str"><span>Clean-up strength: <b id="fIsv">Auto</b></span><input type="range" id="fIs" min="5" max="60" step="5" value="35" disabled></label>
          <div class="hint" id="fImsg">Best results: put the pack on plain white paper in daylight, with some space around it. The photo is made square and small automatically.</div>
        </div>
      </div></div>
    <div class="field full mt"><span>Sizes (optional) — e.g. 250 g / 500 g / 1 kg, each with its own price</span><div id="fSz"></div>
      <button type="button" class="btn btn-ghost btn-sm" id="fSzAdd">＋ Add size</button>
      <div class="hint">With sizes, customers pick a size and pay that size's price; the price above is then only a fallback. Leave stock empty to not track it.</div></div>
    </div><div class="row gap mt">${id ? '<button class="btn btn-danger-ghost" id="fDel">Archive</button>' : ''}<button class="btn btn-primary btn-lg grow" id="fGo">Save</button></div>` });
  const B = s.body;
  let sizes = Object.entries(p.variants || {}).map(([vid, v]) => ({ vid, ...v })).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  const drawSizes = () => {
    B.querySelector('#fSz').innerHTML = sizes.length ? `<table class="tbl sz-tbl"><thead><tr><th>Size</th><th>Price ₹</th><th>MRP ₹</th><th>Stock</th><th>On</th><th></th></tr></thead><tbody>${sizes.map((v, i) => `<tr data-i="${i}"><td><input class="input" data-k="label" maxlength="30" value="${esc(v.label || '')}" placeholder="500 g"></td><td><input class="input" data-k="price" inputmode="decimal" value="${esc(v.price ?? '')}"></td><td><input class="input" data-k="mrp" inputmode="decimal" value="${esc(v.mrp ?? '')}"></td><td><input class="input" data-k="stockQty" inputmode="numeric" value="${esc(typeof v.stockQty === 'number' ? v.stockQty : '')}"></td><td><input type="checkbox" data-k="active" ${v.active !== false ? 'checked' : ''}></td><td><button type="button" class="btn btn-ghost btn-sm" data-rm="${i}" aria-label="Remove size">✕</button></td></tr>`).join('')}</tbody></table>` : '';
    B.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { readSizes(); sizes.splice(Number(b.dataset.rm), 1); drawSizes(); });
  };
  const readSizes = () => { B.querySelectorAll('#fSz tr[data-i]').forEach(r => { const v = sizes[Number(r.dataset.i)]; const g = (k) => r.querySelector(`[data-k="${k}"]`); v.label = g('label').value.trim(); v.price = g('price').value.trim(); v.mrp = g('mrp').value.trim(); v.stockQty = g('stockQty').value.trim(); v.active = g('active').checked; }); };
  drawSizes();
  B.querySelector('#fSzAdd').onclick = () => { readSizes(); sizes.push({ vid: 'v' + Date.now().toString(36).slice(-5), label: '', active: true }); drawSizes(); };
  // Photo: the picked file (or the saved photo) is the source; newImage is what Save will store.
  const ph = { src: null, fromSaved: false, saved: null, strength: 'auto', run: 0 };
  const phEl = (x) => B.querySelector(x);
  const phShow = (url, note) => {
    phEl('#fIprev').innerHTML = url ? `<img src="${esc(url)}" alt="Photo preview">${note ? `<span class="ph-tag">${esc(note)}</span>` : ''}` : '<span class="ph-none">No photo yet</span>';
  };
  const phMsg = (text, tone = '') => { const m = phEl('#fImsg'); m.textContent = text; m.dataset.tone = tone; };
  const phProcess = async () => {
    if (!ph.src) return;
    const run = ++ph.run;
    const white = phEl('#fIw').checked;
    phEl('#fIs').disabled = !white;
    phEl('#fIundo').hidden = !ph.fromSaved;
    if (!white && ph.fromSaved) { newImage = null; phShow(ph.saved, 'Saved photo'); phMsg('The saved photo stays as it is.'); return; }
    phMsg('Working on the photo…');
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    try {
      if (!white) {
        const out = await compressImage(ph.src);
        if (run !== ph.run) return;
        newImage = out; phShow(out, 'New photo'); phMsg('Photo ready. It is saved when you press Save.', 'ok');
        return;
      }
      const res = await cleanPhoto(ph.src, { strength: ph.strength });
      if (run !== ph.run) return;
      newImage = res.dataUrl;
      if (res.cleaned) {
        if (ph.strength === 'auto') { phEl('#fIs').value = res.strength; phEl('#fIsv').textContent = `Auto (${res.strength})`; }
        phShow(res.dataUrl, 'White background');
        phMsg('Background cleaned. Check the preview: if part of the pack is missing, lower the strength; if shadows are left, raise it. It is saved when you press Save.', 'ok');
      } else {
        phShow(res.dataUrl, 'Kept as it is');
        phMsg(res.reason === 'no-background'
          ? 'The pack fills the whole photo, so there is no background to remove. It is placed on white as it is. For a cleaner look, take the photo from further away on white paper.'
          : 'The background could not be separated safely, so the photo is placed on white as it is (nothing on the pack is erased). Try another strength, or retake it on plain white paper with space around the pack.', 'warn');
      }
    } catch (err) { if (run === ph.run) { phMsg(err.message || 'Could not read this photo. Try another one.', 'error'); } }
  };
  phEl('#fI').onchange = (e) => {
    const f = e.target.files[0]; if (!f) return;
    ph.src = f; ph.fromSaved = false; ph.strength = 'auto'; phEl('#fIsv').textContent = 'Auto';
    phProcess();
  };
  phEl('#fIw').onchange = phProcess;
  const phStr = debounce(phProcess, 300);
  phEl('#fIs').oninput = (e) => { ph.strength = Number(e.target.value); phEl('#fIsv').textContent = String(ph.strength); phStr(); };
  phEl('#fIcur').onclick = () => { ph.src = ph.saved; ph.fromSaved = true; ph.strength = 'auto'; phEl('#fIsv').textContent = 'Auto'; phEl('#fIw').checked = true; phProcess(); };
  phEl('#fIundo').onclick = () => { ph.run++; ph.src = null; ph.fromSaved = false; newImage = null; phEl('#fIundo').hidden = true; phEl('#fIs').disabled = true; phShow(ph.saved, 'Saved photo'); phMsg('No change: the saved photo stays.'); };
  if (id && p.image && /^https:/.test(p.image)) phShow(p.image, 'Saved photo');
  else if (id && p.hasImage) get(ref(db, `productImages/${id}`)).then((snap) => {
    const d = snap.val();
    if (typeof d !== 'string' || !d.startsWith('data:image/') || ph.src) return;
    ph.saved = d; phShow(d, 'Saved photo'); phEl('#fIcur').hidden = false;
  }).catch(() => { /* no preview; picking a new photo still works */ });
  B.querySelector('#fDel')?.addEventListener('click', async () => { if (await confirmDialog('Archive this product? It disappears from the store but stays in old orders.', { danger: true, okText: 'Archive' })) { await update(ref(db, `products/${id}`), { archived: true, inStock: false, updatedAt: new Date().toISOString() }); s.close(); toast('Archived', 'ok'); } });
  B.querySelector('#fGo').onclick = (e) => busy(e.currentTarget, async () => {
    const v = (x) => B.querySelector(x).value.trim();
    const price = Math.round(Number(v('#fP')) * 100) / 100, mrp = v('#fM') ? Math.round(Number(v('#fM')) * 100) / 100 : price;
    if (v('#fN').length < 2) return toast('Enter a product name', 'warn');
    if (!(price > 0)) return toast('Enter a valid price', 'warn');
    if (mrp < price) return toast('MRP cannot be lower than the selling price', 'warn');
    readSizes();
    const variants = {};
    for (const [i, z] of sizes.entries()) {
      const zp = Math.round(Number(z.price) * 100) / 100, zm = z.mrp === '' || z.mrp === undefined ? zp : Math.round(Number(z.mrp) * 100) / 100;
      if (!z.label) return toast(`Size ${i + 1}: enter a size name (e.g. 500 g)`, 'warn');
      if (!(zp > 0)) return toast(`Size "${z.label}": enter a valid price`, 'warn');
      if (zm < zp) return toast(`Size "${z.label}": MRP cannot be lower than the price`, 'warn');
      const rec = { label: String(z.label).slice(0, 30), price: zp, mrp: zm, active: z.active !== false, sortOrder: i };
      if (z.stockQty !== '' && z.stockQty !== undefined && z.stockQty !== null) rec.stockQty = Math.max(0, Math.floor(Number(z.stockQty)) || 0);
      variants[z.vid] = rec;
    }
    const qty = v('#fQ') === '' ? null : Math.max(0, Math.floor(Number(v('#fQ'))));
    const pid = id || ('prod_' + v('#fN').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30) + '_' + Date.now().toString(36).slice(-4));
    const now = new Date().toISOString();
    const data = { ...(id ? A.products[id] : {}), name: v('#fN'), nameTe: v('#fT'), price, mrp, unit: v('#fU'), categoryId: v('#fC'), category: v('#fC'), keywords: v('#fK'), inStock: B.querySelector('#fS').checked, bestseller: B.querySelector('#fB').checked, updatedAt: now };
    if (qty === null) delete data.stockQty; else data.stockQty = qty;
    if (v('#fDs')) data.description = v('#fDs').slice(0, 400); else delete data.description;
    if (Object.keys(variants).length) data.variants = variants; else delete data.variants;
    if (qty === 0) data.inStock = false;
    if (newImage) { data.hasImage = true; data.imageVersion = (Number(data.imageVersion) || 0) + 1; delete data.image; } // the store shows a photo link first, so a new photo replaces it
    if (!id) data.createdAt = now;
    const oldPrice = id ? Number(A.products[id]?.price) || 0 : 0; // read before the write updates the live copy
    try {
      if (newImage) await set(ref(db, `productImages/${pid}`), newImage);
      await set(ref(db, `products/${pid}`), data);
      if (id && oldPrice !== price) await push(ref(db, `priceHistory/${pid}`), { productId: pid, oldPrice, newPrice: price, changedBy: A.me.name, timestamp: Date.now() }).catch((err) => console.warn('[priceHistory]', err));
      toast('Saved', 'ok'); s.close();
    } catch (err) { toast(err.message, 'error', 6000); }
  });
}
function editCategories() {
  const s = sheet({ title: 'Categories', wide: true, body: '<div id="catB"></div>' });
  const draw = () => {
    const cats = Object.entries(A.categories).sort((a, b) => (a[1].order || 99) - (b[1].order || 99));
    s.body.querySelector('#catB').innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>Icon</th><th>Name</th><th>Telugu</th><th>Inside (sub-category of)</th><th>Photo link (https://, optional)</th><th>Order</th><th>Shown</th></tr></thead><tbody>${cats.map(([id, c]) => `<tr data-cid="${esc(id)}"><td><input class="input" data-k="icon" value="${esc(c.icon || '')}" style="width:60px"></td><td><input class="input" data-k="name" value="${esc(c.name || '')}"></td><td><input class="input" data-k="nameTe" value="${esc(c.nameTe || '')}"></td><td><select class="input" data-k="parentId"><option value="">— top level —</option>${cats.filter(([oid, o]) => oid !== id && !o.parentId).map(([oid, o]) => `<option value="${esc(oid)}" ${c.parentId === oid ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></td><td><input class="input" data-k="image" value="${esc(c.image || '')}" placeholder="https://…"></td><td><input class="input" data-k="order" inputmode="numeric" value="${esc(c.order ?? '')}" style="width:70px"></td><td><input type="checkbox" data-k="active" ${c.active !== false ? 'checked' : ''}></td></tr>`).join('')}</tbody></table></div>
      <p class="hint">A sub-category shows as a chip inside its main category in the store. Products can be put in either.</p>
      <div class="row gap mt"><button class="btn btn-ghost" id="catAdd">＋ Category</button><button class="btn btn-primary grow" id="catSave">Save categories</button></div>`;
    s.body.querySelector('#catAdd').onclick = () => { const id = 'cat_' + Date.now().toString(36); A.categories[id] = { name: 'New category', icon: '🛒', order: cats.length + 1, active: true }; draw(); };
    s.body.querySelector('#catSave').onclick = (e) => busy(e.currentTarget, async () => {
      const upd = {};
      let bad = '';
      s.body.querySelectorAll('[data-cid]').forEach(r => {
        const id = r.dataset.cid; const g = (k) => r.querySelector(`[data-k="${k}"]`);
        const image = g('image').value.trim();
        if (image && !/^https:\/\/\S+$/.test(image)) bad = `Photo link for "${g('name').value}" must start with https://`;
        const rec = { ...(A.categories[id] || {}), icon: g('icon').value.trim().slice(0, 8), name: g('name').value.trim().slice(0, 60), nameTe: g('nameTe').value.trim().slice(0, 60), order: Number(g('order').value) || 99, active: g('active').checked };
        if (g('parentId').value) rec.parentId = g('parentId').value; else delete rec.parentId;
        if (image) rec.image = image.slice(0, 500); else delete rec.image;
        upd[`categories/${id}`] = rec;
      });
      if (bad) { toast(bad, 'warn'); return; }
      const nested = Object.values(upd).find(c => c.parentId && upd[`categories/${c.parentId}`]?.parentId);
      if (nested) { toast(`"${nested.name}" cannot be inside a sub-category`, 'warn'); return; }
      try { await update(ref(db), upd); toast('Categories saved', 'ok'); s.close(); } catch (err) { toast(err.message, 'error'); }
    });
  };
  draw();
}
const CSV_COLS = ['id', 'name', 'nameTe', 'price', 'mrp', 'unit', 'categoryId', 'inStock', 'stockQty', 'keywords', 'bestseller'];
function csvCell(v) { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }
function exportProducts() {
  const rows = Object.entries(A.products).filter(([, p]) => !p.archived).map(([id, p]) => CSV_COLS.map(k => k === 'id' ? id : k === 'categoryId' ? (p.categoryId || p.category || '') : p[k]));
  downloadBlob(new Blob(['﻿' + [CSV_COLS.join(','), ...rows.map(r => r.map(csvCell).join(','))].join('\n')], { type: 'text/csv' }), `sri-sai-products-${istToday()}.csv`);
}
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
async function importProducts(file) {
  const rows = parseCsv((await file.text()).replace(/^﻿/, ''));
  const head = rows.shift().map(x => x.trim());
  const idx = (k) => head.indexOf(k);
  if (idx('name') < 0 || idx('price') < 0) return toast('CSV needs at least "name" and "price" columns. Export first to get the template.', 'error', 6000);
  const changes = [], errors = [];
  rows.forEach((r, n) => {
    const g = (k) => (idx(k) >= 0 ? String(r[idx(k)] ?? '').trim().replace(/^'/, '') : undefined);
    const price = Number(g('price')), mrp = g('mrp') ? Number(g('mrp')) : price;
    if (!g('name') || !(price > 0) || mrp < price) { errors.push(`Row ${n + 2}: invalid name/price/MRP`); return; }
    const id = g('id') && /^[\w-]{1,80}$/.test(g('id')) ? g('id') : 'prod_' + g('name').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30) + '_' + (Date.now() + n).toString(36).slice(-5);
    const old = A.products[id] || {};
    const p = { ...old, name: g('name'), price, mrp, updatedAt: new Date().toISOString() };
    for (const k of ['nameTe', 'unit', 'keywords']) if (g(k) !== undefined) p[k] = g(k);
    if (g('categoryId')) { p.categoryId = g('categoryId'); p.category = g('categoryId'); }
    if (g('inStock') !== undefined && g('inStock') !== '') p.inStock = !/^(false|no|0)$/i.test(g('inStock'));
    if (g('bestseller') !== undefined && g('bestseller') !== '') p.bestseller = /^(true|yes|1)$/i.test(g('bestseller'));
    if (g('stockQty') !== undefined) { if (g('stockQty') === '') delete p.stockQty; else p.stockQty = Math.max(0, Math.floor(Number(g('stockQty')) || 0)); }
    changes.push({ id, p, isNew: !A.products[id], priceChanged: A.products[id] && Number(old.price) !== price, oldPrice: Number(old.price) });
  });
  const s = sheet({ title: 'Import products', body: `<p>${changes.filter(c => c.isNew).length} new, ${changes.filter(c => !c.isNew).length} updated, ${changes.filter(c => c.priceChanged).length} price changes.</p>${errors.length ? `<div class="notice notice-warn mt">${errors.slice(0, 10).map(esc).join('<br>')}</div>` : ''}<button class="btn btn-primary btn-lg btn-block mt" id="impGo" ${changes.length ? '' : 'disabled'}>Apply ${changes.length} changes</button>` });
  s.body.querySelector('#impGo').onclick = (e) => busy(e.currentTarget, async () => {
    try {
      for (let i = 0; i < changes.length; i += 50) {
        const upd = {};
        for (const c of changes.slice(i, i + 50)) upd[`products/${c.id}`] = c.p;
        await update(ref(db), upd);
      }
      for (const c of changes.filter(x => x.priceChanged)) await push(ref(db, `priceHistory/${c.id}`), { productId: c.id, oldPrice: c.oldPrice, newPrice: c.p.price, changedBy: A.me.name + ' (CSV)', timestamp: Date.now() }).catch(() => {});
      toast('Import complete', 'ok'); s.close();
    } catch (err) { toast(err.message, 'error', 7000); }
  });
}

// ---------- Staff ----------
const ROLE_OPTS = [['delivery', 'Delivery worker'], ['packer', 'Packing staff'], ['cashier', 'Cashier'], ['manager', 'Manager'], ['admin', 'Admin']];
function staffView(body) {
  const canTeam = can('staff.manage') || can('orders.manage'), canPerf = can('reports') || can('staff.manage');
  if (!canTeam) A.staffTab = 'perf';
  if (!canPerf) A.staffTab = 'team';
  const seg = canTeam && canPerf ? `<div class="seg" role="tablist">${[['team', 'users', 'Team'], ['perf', 'gauge', 'Performance']].map(([k, ic, l]) => `<button role="tab" aria-selected="${A.staffTab === k}" class="${A.staffTab === k ? 'on' : ''}" data-stab="${k}">${icon(ic, { size: 16 })}<span>${l}</span></button>`).join('')}</div>` : '';
  if (A.staffTab === 'perf') {
    body.innerHTML = `${seg}<div id="perfBox"></div>`;
    bindStaffTabs(body);
    performanceView(body.querySelector('#perfBox'), { rangeChips, rangeQs });
    return;
  }
  teamView(body, seg);
}
function bindStaffTabs(body) { body.querySelectorAll('[data-stab]').forEach(b => b.onclick = () => { A.staffTab = b.dataset.stab; render(); }); }
function teamView(body, seg) {
  const list = Object.entries(A.staff).filter(([k, s]) => s && !(k.startsWith('staff_inv_') && s.linkedUid)).map(([k, s]) => ({ ...s, uid: k })).sort((a, b) => (b.active === true) - (a.active === true) || String(a.name).localeCompare(String(b.name)));
  body.innerHTML = `${seg}<div class="toolbar">${can('staff.manage') ? `<button class="btn btn-primary btn-sm" id="sNew">${icon('plus', { size: 16 })}<span>Add staff</span></button>` : ''}${can('orders.manage') ? `<button class="btn btn-ghost btn-sm" id="sMsg">${icon('chat', { size: 16 })}<span>Message workers</span></button>` : ''}</div>
    <div class="panel"><div class="table-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Role</th><th>Login</th><th>Shift</th><th>Status</th><th></th></tr></thead><tbody>${list.map(s => `<tr><td><b>${esc(s.name)}</b>${s.uid.startsWith('staff_inv_') ? ' <span class="badge b-amber">invited — not signed in yet</span>' : ''}</td><td>${esc((ROLE_OPTS.find(r => r[0] === s.roleKey) || [, s.role || 'Delivery worker'])[1])}</td><td class="small">${esc(s.phone || '')}${s.phone && s.email ? '<br>' : ''}${esc(s.email || '')}</td><td>${s.shift?.status === 'online' ? `<span class="badge b-green">Online · ${esc(timeAgo(s.shift.since))}</span>` : '<span class="badge b-gray">Offline</span>'}</td><td>${s.active ? '<span class="badge b-green">Active</span>' : '<span class="badge b-red">Disabled</span>'}</td><td>${can('staff.manage') && s.uid !== A.me.uid ? `<button class="btn btn-ghost btn-sm" data-se="${esc(s.uid)}">Edit</button> <button class="btn btn-ghost btn-sm" data-sa="${esc(s.uid)}" data-on="${s.active ? '0' : '1'}">${s.active ? 'Disable' : 'Enable'}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">No staff yet.</td></tr>'}</tbody></table></div></div>
    <p class="tiny muted mt">Staff sign in at /worker (delivery and packing staff) or /admin (cashier, manager, admin) with Continue with Google, using the Google account (Gmail) you enter here. Each portal signs out anyone whose role does not belong there. Disabling a staff member blocks their access immediately. Roles: Delivery worker (pack + deliver + collect), Packing staff (pack only), Cashier (finance), Manager (orders, products, reports), Admin (everything except owner settings).</p>`;
  bindStaffTabs(body);
  body.querySelector('#sNew')?.addEventListener('click', () => editStaff(null));
  body.querySelector('#sMsg')?.addEventListener('click', messageWorkers);
  body.querySelectorAll('[data-se]').forEach(b => b.onclick = () => editStaff(b.dataset.se));
  body.querySelectorAll('[data-sa]').forEach(b => b.onclick = () => busy(b, async () => { try { await api('/api/admin/staff/set-active', { body: { uid: b.dataset.sa, active: b.dataset.on === '1' } }); toast('Updated', 'ok'); } catch (e) { toast(e.message, 'error'); } }));
}
function editStaff(uid) {
  const s0 = uid ? A.staff[uid] : { active: true, roleKey: 'delivery' };
  const roles = ROLE_OPTS.filter(r => r[0] !== 'admin' || A.me.role === 'owner');
  const s = sheet({ title: uid ? 'Edit staff' : 'Add staff', body: `<label class="field"><span>Name</span><input id="stN" maxlength="60" value="${esc(s0.name || '')}"></label><label class="field"><span>Google account email (required — they sign in with this Google account)</span><input id="stE" type="email" autocomplete="off" value="${esc(s0.email || '')}"></label><label class="field"><span>Mobile number (optional, for calls)</span><input id="stP" inputmode="numeric" maxlength="10" value="${esc(String(s0.phone || '').replace(/^\+?91/, ''))}"></label><label class="field"><span>Role</span><select id="stR">${roles.map(([k, l]) => `<option value="${k}" ${(s0.roleKey || 'delivery') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label class="row gap mb"><input type="checkbox" id="stA" ${s0.active !== false ? 'checked' : ''}> Active</label><button class="btn btn-primary btn-lg btn-block" id="stGo">Save</button>` });
  s.body.querySelector('#stGo').onclick = (e) => busy(e.currentTarget, async () => {
    const v = (x) => s.body.querySelector(x).value.trim();
    try { await api('/api/admin/staff/save', { body: { uid: uid || undefined, name: v('#stN'), phone: v('#stP'), email: v('#stE'), roleKey: v('#stR'), active: s.body.querySelector('#stA').checked } }); toast('Saved', 'ok'); s.close(); } catch (err) { toast(err.message, 'error', 6000); }
  });
}
function messageWorkers() {
  const s = sheet({ title: 'Message workers', body: `<label class="field"><span>To</span><select id="mT"><option value="all">All staff</option>${Object.entries(A.staff).filter(([k, x]) => x.active && !k.startsWith('staff_inv_')).map(([k, x]) => `<option value="${esc(k)}">${esc(x.name)}</option>`).join('')}</select></label><label class="field"><span>Message</span><textarea id="mX" maxlength="500"></textarea></label><button class="btn btn-primary btn-lg btn-block" id="mGo">Send</button>` });
  s.body.querySelector('#mGo').onclick = (e) => busy(e.currentTarget, async () => { try { await api('/api/admin/staff/message', { body: { to: s.body.querySelector('#mT').value, text: s.body.querySelector('#mX').value } }); toast('Sent', 'ok'); s.close(); } catch (err) { toast(err.message, 'error'); } });
}

// ---------- Settings ----------
function settingsView(body) {
  const S = A.settings; const sh = S.storeHours || {};
  body.innerHTML = `<form id="setForm" class="cols2">
    <div class="panel"><div class="panel-h"><h3>Orders & delivery</h3></div><div class="panel-b">
      <label class="row gap mb"><input type="checkbox" name="acceptingOrders" ${S.acceptingOrders !== false ? 'checked' : ''}> Accepting orders</label>
      <div class="form-grid"><label class="field"><span>Delivery fee (₹)</span><input name="deliveryFee" inputmode="decimal" value="${esc(S.deliveryFee ?? 25)}"></label><label class="field"><span>Free delivery above (₹)</span><input name="freeDeliveryThreshold" inputmode="decimal" value="${esc(S.freeDeliveryThreshold ?? 299)}"></label>
      <label class="field"><span>Minimum order (₹)</span><input name="minOrderValue" inputmode="decimal" value="${esc(S.minOrderValue ?? 0)}"></label><label class="field"><span>Max active orders per worker</span><input name="maxActiveOrdersPerWorker" inputmode="numeric" value="${esc(S.maxActiveOrdersPerWorker ?? 3)}"></label></div>
      <label class="field"><span>Delivery PIN codes (comma separated)</span><input name="servicePins" value="${esc((S.servicePins || ['515001', '515002', '515003', '515004', '515005']).join(', '))}"></label>
    </div></div>
    <div class="panel"><div class="panel-h"><h3>Checkout & store front</h3></div><div class="panel-b">
      <div class="form-grid"><label class="field"><span>Delivery time shown (minutes)</span><input name="etaMinutes" inputmode="numeric" value="${esc(S.etaMinutes ?? 30)}"></label><label class="field"><span>Handling fee (₹, 0 = none)</span><input name="handlingFee" inputmode="decimal" value="${esc(S.handlingFee ?? 0)}"></label>
      <label class="field"><span>Tip amounts (₹, comma separated)</span><input name="tipOptions" value="${esc((S.tipOptions || [10, 20, 30]).join(', '))}"></label><label class="field"><span>"Only N left" below stock of</span><input name="lowStockThreshold" inputmode="numeric" value="${esc(S.lowStockThreshold ?? 5)}"></label></div>
      <label class="row gap mb"><input type="checkbox" name="tipEnabled" ${S.tipEnabled !== false ? 'checked' : ''}> Let customers add a tip for the delivery partner</label>
      <label class="field"><span>Trending searches (comma separated, empty = best sellers)</span><input name="trendingSearches" value="${esc((S.trendingSearches || []).join(', '))}" placeholder="milk, tomato, onion, atta"></label>
      <p class="hint">A tip is added to the order total and collected at the door with the order. Each order's bill shows its tip.</p>
    </div></div>
    <div class="panel"><div class="panel-h"><h3>Store hours (IST)</h3></div><div class="panel-b">
      <label class="field"><span>Mode</span><select name="hoursMode"><option value="auto">Automatic (use times below)</option><option value="force_open">Always open</option><option value="force_closed">Closed now</option></select></label>
      <div class="form-grid"><label class="field"><span>Opens</span><input type="time" name="open" value="${esc(sh.open || '07:00')}"></label><label class="field"><span>Closes</span><input type="time" name="close" value="${esc(sh.close || '21:00')}"></label></div>
      <p class="hint">When closed, customers can still order; orders are scheduled for the next opening time.</p>
    </div></div>
    <div class="panel"><div class="panel-h"><h3>UPI for customer payments (QR at the door)</h3></div><div class="panel-b">
      <label class="field"><span>Your UPI ID (owner or shop)</span><input name="merchantUpiId" value="${esc(S.merchantUpiId || '')}" placeholder="srisai@okhdfcbank"></label>
      <label class="field"><span>Name shown in UPI apps</span><input name="merchantUpiName" maxlength="40" value="${esc(S.merchantUpiName || 'Sri Sai Stores')}"></label>
      <p class="hint">Customer UPI payments go straight to this UPI ID — the worker's QR shows it with the order amount filled in. Use your own (owner) or shop UPI ID, never a worker's. Workers can't see or change this setting.</p>
    </div></div>
    <div class="panel"><div class="panel-h"><h3>Announcement & support</h3></div><div class="panel-b">
      <label class="field"><span>Banner (English)</span><input name="announcement" maxlength="200" value="${esc(S.announcement || '')}"></label>
      <label class="field"><span>Banner (Telugu)</span><input name="announcementTe" maxlength="200" value="${esc(S.announcementTe || '')}"></label>
      <label class="field"><span>WhatsApp number (with 91)</span><input name="whatsappNumber" inputmode="numeric" maxlength="12" value="${esc(S.whatsappNumber || '')}"></label>
      ${can('orders.manage') ? '<button type="button" class="btn btn-ghost btn-sm" id="offerBtn">📣 Send offer notification…</button>' : ''}
    </div></div>
    ${isOwnerOrAdmin() ? `<div class="panel"><div class="panel-h"><h3>Link an old phone account</h3></div><div class="panel-b">
      <p class="hint" style="margin-top:0">Phone + PIN sign-in has been replaced by Continue with Google. A customer who used to sign in with only their phone number should first sign in once with Google, then you can move their old addresses and order history into that Google account. <b>Confirm it is really them first</b> (for example, call them back on the old number).</p>
      <div class="form-grid"><label class="field"><span>Old mobile number</span><input id="loPhone" inputmode="numeric" maxlength="10" autocomplete="off"></label></div>
      <button type="button" class="btn btn-ghost btn-sm" id="loFind">Find old account</button>
      <div id="loList" class="mt"></div>
    </div></div>` : ''}
    <div class="full" style="grid-column:1/-1"><button class="btn btn-primary btn-lg" id="setSave" type="submit">Save settings</button></div></form>`;
  const F = body.querySelector('#setForm');
  F.hoursMode.value = sh.mode || 'auto';
  body.querySelector('#loFind')?.addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
    const list = body.querySelector('#loList');
    const ph = body.querySelector('#loPhone').value.replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(ph)) { toast('Enter the customer\'s 10-digit mobile number', 'warn'); return; }
    list.innerHTML = '';
    let accounts;
    try { ({ accounts } = await api('/api/admin/customer/find-old-accounts', { body: { phone: ph } })); }
    catch (e) { toast(e.message, 'error', 6000); return; }
    if (!accounts.length) { list.innerHTML = '<p class="hint">No old phone-only account uses this number (or it is already linked).</p>'; return; }
    list.innerHTML = accounts.map(acc => `<div class="panel" style="margin:0 0 10px"><div class="panel-b small">
      <b>${esc(acc.name || 'No name')}</b> · ${acc.orders} order(s) · ${acc.addresses} address(es)${acc.lastOrderAt ? ` · last order ${esc(timeAgo(Date.parse(acc.lastOrderAt)))}` : ''}${acc.createdAt ? `<br><span class="muted">Created ${esc(fmtDateTime(Date.parse(acc.createdAt)))}</span>` : ''}
      <div class="form-grid mt"><label class="field"><span>Customer's Google account email</span><input data-lo-email type="email" autocomplete="off" placeholder="name@example.com"></label><label class="field"><span>Reason (for the audit log)</span><input data-lo-why maxlength="200" placeholder="Customer called from this number"></label></div>
      <button type="button" class="btn btn-primary btn-sm" data-lo-link="${esc(acc.uid)}">Move to new account</button></div></div>`).join('');
    list.querySelectorAll('[data-lo-link]').forEach(btn => btn.addEventListener('click', async () => {
      const box = btn.closest('.panel-b');
      const email = box.querySelector('[data-lo-email]').value.trim().toLowerCase();
      const why = box.querySelector('[data-lo-why]').value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { toast('Enter the customer\'s Google account email', 'warn'); return; }
      if (why.length < 3) { toast('Enter a short reason for the audit log', 'warn'); return; }
      if (!(await confirmDialog(`Move the addresses and order history of ${ph} into the account ${email}? The old phone account is then deleted. Only do this after confirming it is the same customer.`, { danger: true, okText: 'Move and link' }))) return;
      busy(btn, async () => {
        try {
          const r = await api('/api/admin/customer/link-old-account', { body: { phone: ph, oldUid: btn.dataset.loLink, email, reason: why } });
          toast(`Linked: ${r.orders} order(s) and ${r.addresses} address(es) moved to ${email}.`, 'ok', 7000);
          box.closest('.panel').remove();
          if (!list.children.length) body.querySelector('#loPhone').value = '';
        } catch (e) { toast(e.message, 'error', 7000); }
      });
    }));
  }));
  F.onsubmit = (e) => { e.preventDefault(); busy($('#setSave'), async () => {
    const n = (k) => Number(F[k].value);
    const pins = F.servicePins.value.split(/[,\s]+/).map(x => x.trim()).filter(x => /^5\d{5}$/.test(x));
    const upi = F.merchantUpiId.value.trim();
    if (upi && !/^[\w.\-]{2,64}@[a-zA-Z]{2,64}$/.test(upi)) return toast('UPI ID looks invalid (example: name@okaxis).', 'warn');
    if ([n('deliveryFee'), n('freeDeliveryThreshold'), n('minOrderValue')].some(x => !Number.isFinite(x) || x < 0)) return toast('Amounts must be zero or more.', 'warn');
    if (!pins.length) return toast('Enter at least one 6-digit PIN code.', 'warn');
    const eta = Math.round(n('etaMinutes')), handling = n('handlingFee'), low = Math.round(n('lowStockThreshold'));
    const tips = [...new Set(F.tipOptions.value.split(/[,\s]+/).map(Number).filter(x => Number.isFinite(x) && x > 0 && x <= 500).map(x => Math.round(x)))].slice(0, 4);
    const trending = F.trendingSearches.value.split(',').map(x => x.trim().slice(0, 30)).filter(Boolean).slice(0, 10);
    if (!(eta >= 5 && eta <= 240)) return toast('Delivery time must be between 5 and 240 minutes.', 'warn');
    if (!(handling >= 0 && handling <= 50)) return toast('Handling fee must be between ₹0 and ₹50.', 'warn');
    if (!(low >= 1 && low <= 50)) return toast('Low-stock number must be between 1 and 50.', 'warn');
    const upd = { deliveryFee: n('deliveryFee'), freeDeliveryThreshold: n('freeDeliveryThreshold'), minOrderValue: n('minOrderValue'), maxActiveOrdersPerWorker: Math.max(1, Math.min(10, Math.floor(n('maxActiveOrdersPerWorker')) || 3)), servicePins: pins, acceptingOrders: F.acceptingOrders.checked, storeHours: { mode: F.hoursMode.value, open: F.open.value || '07:00', close: F.close.value || '21:00' }, merchantUpiId: upi, merchantUpiName: F.merchantUpiName.value.trim().slice(0, 40), announcement: F.announcement.value.trim().slice(0, 200), announcementTe: F.announcementTe.value.trim().slice(0, 200), whatsappNumber: F.whatsappNumber.value.replace(/\D/g, '').slice(0, 12), etaMinutes: eta, handlingFee: handling, lowStockThreshold: low, tipEnabled: F.tipEnabled.checked, tipOptions: tips.length ? tips : [10, 20, 30], trendingSearches: trending, updatedAt: new Date().toISOString(), updatedBy: A.me.name };
    try { await update(ref(db, 'settings'), upd); toast('Settings saved', 'ok'); } catch (err) { toast(err.message, 'error', 6000); }
  }); };
  body.querySelector('#offerBtn')?.addEventListener('click', () => {
    const s = sheet({ title: 'Send offer notification', body: `<p class="small muted">Sent only to customers who turned on offer notifications.</p><label class="field mt"><span>Title</span><input id="ofT" maxlength="60"></label><label class="field"><span>Message</span><textarea id="ofM" maxlength="180"></textarea></label><button class="btn btn-primary btn-lg btn-block" id="ofGo">Send</button>` });
    s.body.querySelector('#ofGo').onclick = (e) => busy(e.currentTarget, async () => { try { const r = await api('/api/admin/send-offer', { body: { title: s.body.querySelector('#ofT').value, message: s.body.querySelector('#ofM').value } }); toast(`Sent to ${r.sentCount} device(s)`, 'ok'); s.close(); } catch (err) { toast(err.message, 'error'); } });
  });
}

// ---------- Alerts, audit, reports ----------
function alertRow(a) {
  const sev = a.severity === 'high' || /mismatch|flag|lock|fail/.test(a.type || '');
  return `<div class="row gap" style="padding:8px 0;border-bottom:1px solid var(--line-2);align-items:flex-start"><span class="badge ${sev ? 'b-red' : 'b-amber'}">${esc(String(a.type || 'alert').replace(/_/g, ' '))}</span><div class="grow small">${esc(a.message || '')}<div class="tiny muted">${esc(fmtDateTime(a.at))}</div></div>${!a.read ? `<button class="btn btn-ghost btn-sm" data-ar="${esc(a._key)}">Mark read</button>` : ''}${a.orderKey && A.orders.has(a.orderKey) ? `<button class="btn btn-ghost btn-sm" data-ao="${esc(a.orderKey)}">Order</button>` : ''}</div>`;
}
document.addEventListener('click', (e) => {
  const r = e.target.closest('[data-ar]'); if (r) set(ref(db, `alerts/${r.dataset.ar}/read`), true).catch(err => toast(err.message, 'error'));
  const o = e.target.closest('[data-ao]'); if (o) openOrder(o.dataset.ao);
});
function alertsView(body) {
  body.innerHTML = `<div class="toolbar"><button class="btn btn-ghost btn-sm" id="arAll">Mark all read</button></div><div class="panel"><div class="panel-b">${A.alerts.map(alertRow).join('') || '<p class="muted">No alerts.</p>'}</div></div>`;
  body.querySelector('#arAll').onclick = () => { const upd = {}; A.alerts.filter(a => !a.read).forEach(a => { upd[`alerts/${a._key}/read`] = true; }); update(ref(db), upd).catch(e => toast(e.message, 'error')); };
}
async function auditView(body) {
  body.innerHTML = '<div class="skel" style="height:300px"></div>';
  try {
    const s = await get(query(ref(db, 'audit'), orderByChild('at'), limitToLast(300)));
    const list = Object.values(s.val() || {}).sort((a, b) => (b.at || Date.parse(b.timestamp)) - (a.at || Date.parse(a.timestamp)));
    body.innerHTML = `<div class="panel"><div class="table-wrap"><table class="tbl"><thead><tr><th>Time</th><th>Action</th><th>By</th><th>Order</th><th>Details</th></tr></thead><tbody>${list.map(a => `<tr><td class="small">${esc(fmtDateTime(a.at || Date.parse(a.timestamp)))}</td><td><code>${esc(a.action)}</code></td><td class="small">${esc(a.adminEmail || a.adminUid || '')}${a.actorRole ? ` <span class="badge b-gray">${esc(a.actorRole)}</span>` : ''}</td><td>${a.orderId ? '#' + esc(a.orderId) : ''}</td><td class="small">${esc(a.details || a.reason || '')}${a.amount != null ? ' ₹' + esc(a.amount) : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No audit entries.</td></tr>'}</tbody></table></div></div>`;
  } catch (e) { body.innerHTML = `<div class="notice notice-danger">${esc(e.message)}</div>`; }
}
function reportsView(body) {
  const types = [['sales', 'Daily sales summary'], ['orders', 'Orders (no phone/address)'], ['cancelled', 'Cancelled orders'], ['collections', 'Collections ledger'], ['workers', 'Worker performance & cash'], ['upi', 'UPI payments'], ['handovers', 'Cash handovers'], ['discrepancies', 'Discrepancies & flags'], ['inventory', 'Inventory snapshot']];
  body.innerHTML = '';
  body.appendChild(rangeChips(() => render()));
  body.appendChild(h(`<div class="panel"><div class="panel-b"><div class="kpis">${types.map(([k, l]) => `<button class="kpi clickable" data-rep="${k}" style="text-align:left"><div class="v" style="font-size:16px">📥 ${esc(l)}</div><div class="s">CSV · ${esc(A.range.from)} → ${esc(A.range.to)}</div></button>`).join('')}</div><p class="tiny muted mt">Reports exclude customer phone numbers and addresses. Download only what you need and store files securely.</p></div></div>`));
  body.querySelectorAll('[data-rep]').forEach(b => b.onclick = () => busy(b, async () => {
    try { const r = await api(`/api/admin/reports?type=${b.dataset.rep}&${rangeQs()}`, { raw: true, timeoutMs: 60000 }); downloadBlob(await r.blob(), `sri-sai-${b.dataset.rep}-${A.range.from}_${A.range.to}.csv`); } catch (e) { toast(e.message, 'error', 6000); }
  }));
}

start();
