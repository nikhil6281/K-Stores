// Sri Sai worker portal: shift, order pool, packing, doorstep delivery code, payment recording, cash handover.
import '../shared/base.css';
import './worker.css';
import qrcode from 'qrcode-generator';
import { auth, db, signOut, ref, onValue, query, orderByChild, equalTo, limitToLast } from '../shared/firebase.js';
import { api, $, $$, esc, rupees, h, toast, sheet, confirmDialog, busy, watchNetwork, istToday, fmtTime, fmtDateTime, timeAgo, itemsOf, STATUS_LABEL, closeTopSheet } from '../shared/core.js';
import { staffSession } from '../shared/staff-login.js';
import { haptic, btnSuccess, installTactile } from '../shared/tactile.js';
import { initTheme, themeButton, chime } from '../shared/ui.js';
import { staffPushState, enableStaffPush, disableStaffPush, refreshStaffPush } from '../shared/staff-push.js';
import { icon } from '../shared/icons.js';
initTheme();

const L = {
  en: {
    prefCash: 'Customer chose to pay by cash', prefUpi: 'Customer chose to pay by UPI',
    pool: 'Available', mine: 'My orders', today: 'Completed', msgs: 'Messages', online: 'Online', offline: 'Offline', goOnline: 'Go online to receive new orders.',
    claim: 'Take order', noPool: 'No new orders right now.', noMine: 'No active orders. Take one from Available.', items: 'items',
    startPacking: 'Start packing', markPacked: 'Mark packed', startDelivery: 'Start delivery', reached: 'I have reached customer', navigate: 'Navigate', call: 'Call', release: 'Release order', issue: 'Report problem', open: 'Open',
    checklist: 'Packing checklist', notAvail: 'Not available', undo: 'Undo', left: (n) => `${n} item(s) left to tick`,
    codeInApp: 'Ask the customer to open the Sri Sai app → Orders → Show delivery code, and tell you the 6-digit code after they receive the items.', codeReady: 'Delivery code is ready in the customer’s app',
    enterCode: 'Customer delivery code', resendCode: 'Make a new code', amountDue: 'Collect from customer', howPaid: 'How did the customer pay?', cash: 'Cash', upi: 'UPI', split: 'Cash + UPI',
    cashAmt: 'Cash received (₹)', upiAmt: 'UPI amount (₹)', upiRef: 'UPI ref / UTR (optional)', diffReason: 'Why is the amount different?',
    scanQr: 'Show this QR to the customer — the amount is already filled in', noQr: 'UPI QR is not set up. Take cash, or ask the owner to add the UPI ID in Admin → Settings.',
    upiWarn: 'Wait until the customer\'s phone shows "Payment successful" for this amount. A screenshot alone is not proof — the owner checks every UPI payment.',
    upiSeen: 'I saw "Payment successful" on the customer\'s phone', upiSeenNeeded: 'Tick the box after you see "Payment successful" on the customer\'s phone.',
    cashToCollect: 'Cash to collect', cashGiven: 'Cash given by customer (₹)', exact: 'Exact', giveChange: 'Give back change', noChange: 'Exact amount — no change', shortBy: 'Short by', enterGiven: 'Enter how much cash the customer gave you.',
    complete: 'Complete delivery', delivered: 'Delivered ✓', done: 'Delivery completed and payment recorded.',
    deliveries: 'Deliveries', collected: 'Collected', cashIn: 'Cash with you', upiPending: 'UPI awaiting check', handover: 'Hand over cash', handoverPending: (a) => `Handover of ₹${a} waiting for owner to count and confirm.`,
    handoverAmt: 'Cash you are handing over (₹)', handoverSent: 'Handover request sent. The owner will count and confirm.', history: 'Today\'s deliveries', noRows: 'No deliveries on this day.',
    recorded: 'Recorded', verified: 'Verified', flagged: 'Flagged', pending: 'Pending', logout: 'Sign out', adminLink: 'Open admin portal', releaseReason: 'Why are you releasing this order?', issueReason: 'Describe the problem (customer not reachable, wrong address…)',
    packedHandoff: 'Packed. It is now in the pool for a delivery partner.', newOrderAlert: 'New order waiting!', scheduled: 'Scheduled', handovers: 'Handovers', confirmed: 'Confirmed', requested: 'Waiting', rejected: 'Rejected'
  },
  te: {
    prefCash: 'కస్టమర్ నగదుతో చెల్లిస్తామన్నారు', prefUpi: 'కస్టమర్ UPI తో చెల్లిస్తామన్నారు',
    pool: 'అందుబాటులో', mine: 'నా ఆర్డర్లు', today: 'పూర్తయినవి', msgs: 'సందేశాలు', online: 'ఆన్‌లైన్', offline: 'ఆఫ్‌లైన్', goOnline: 'కొత్త ఆర్డర్లు పొందడానికి ఆన్‌లైన్ అవ్వండి.',
    claim: 'ఆర్డర్ తీసుకో', noPool: 'ప్రస్తుతం కొత్త ఆర్డర్లు లేవు.', noMine: 'చురుకైన ఆర్డర్లు లేవు. అందుబాటులో నుండి తీసుకోండి.', items: 'వస్తువులు',
    startPacking: 'ప్యాకింగ్ ప్రారంభించు', markPacked: 'ప్యాక్ అయింది', startDelivery: 'డెలివరీ ప్రారంభించు', reached: 'కస్టమర్ వద్దకు చేరాను', navigate: 'దారి చూపు', call: 'కాల్', release: 'ఆర్డర్ వదిలేయి', issue: 'సమస్య తెలియజేయి', open: 'తెరువు',
    checklist: 'ప్యాకింగ్ జాబితా', notAvail: 'అందుబాటులో లేదు', undo: 'రద్దు', left: (n) => `ఇంకా ${n} వస్తువులు టిక్ చేయాలి`,
    codeInApp: 'కస్టమర్‌ను శ్రీ సాయి యాప్ → ఆర్డర్లు → డెలివరీ కోడ్ చూపించు తెరవమని చెప్పండి. వస్తువులు అందుకున్న తర్వాత 6 అంకెల కోడ్ అడగండి.', codeReady: 'డెలివరీ కోడ్ కస్టమర్ యాప్‌లో సిద్ధంగా ఉంది',
    enterCode: 'కస్టమర్ డెలివరీ కోడ్', resendCode: 'కొత్త కోడ్ తయారు చేయి', amountDue: 'కస్టమర్ నుండి తీసుకోవాల్సింది', howPaid: 'కస్టమర్ ఎలా చెల్లించారు?', cash: 'నగదు', upi: 'UPI', split: 'నగదు + UPI',
    cashAmt: 'నగదు (₹)', upiAmt: 'UPI మొత్తం (₹)', upiRef: 'UPI రెఫ్ / UTR (ఐచ్ఛికం)', diffReason: 'మొత్తం ఎందుకు తేడా ఉంది?',
    scanQr: 'ఈ QR కస్టమర్‌కు చూపించండి — మొత్తం ముందే ఉంది', noQr: 'UPI QR సెట్ చేయలేదు. నగదు తీసుకోండి లేదా యజమానిని అడగండి.',
    upiWarn: 'కస్టమర్ ఫోన్‌లో ఈ మొత్తానికి "Payment successful" వచ్చే వరకు ఆగండి. స్క్రీన్‌షాట్ మాత్రమే రుజువు కాదు — ప్రతి UPI ని యజమాని తనిఖీ చేస్తారు.',
    upiSeen: 'కస్టమర్ ఫోన్‌లో "Payment successful" చూశాను', upiSeenNeeded: 'కస్టమర్ ఫోన్‌లో "Payment successful" చూసిన తర్వాత టిక్ చేయండి.',
    cashToCollect: 'తీసుకోవాల్సిన నగదు', cashGiven: 'కస్టమర్ ఇచ్చిన నగదు (₹)', exact: 'సరిగ్గా', giveChange: 'తిరిగి ఇవ్వాల్సిన చిల్లర', noChange: 'సరైన మొత్తం — చిల్లర లేదు', shortBy: 'తక్కువ', enterGiven: 'కస్టమర్ ఎంత నగదు ఇచ్చారో నమోదు చేయండి.',
    complete: 'డెలివరీ పూర్తి చేయి', delivered: 'డెలివరీ అయింది ✓', done: 'డెలివరీ పూర్తయింది, చెల్లింపు నమోదైంది.',
    deliveries: 'డెలివరీలు', collected: 'వసూలు', cashIn: 'మీ వద్ద నగదు', upiPending: 'తనిఖీ కావాల్సిన UPI', handover: 'నగదు అప్పగించు', handoverPending: (a) => `₹${a} అప్పగింత యజమాని నిర్ధారణ కోసం వేచి ఉంది.`,
    handoverAmt: 'అప్పగిస్తున్న నగదు (₹)', handoverSent: 'అప్పగింత అభ్యర్థన పంపాము. యజమాని లెక్కించి నిర్ధారిస్తారు.', history: 'ఈరోజు డెలివరీలు', noRows: 'ఈ రోజు డెలివరీలు లేవు.',
    recorded: 'నమోదు', verified: 'ధృవీకరించబడింది', flagged: 'సమస్య', pending: 'పెండింగ్', logout: 'లాగ్ అవుట్', adminLink: 'అడ్మిన్ పోర్టల్', releaseReason: 'ఈ ఆర్డర్ ఎందుకు వదిలేస్తున్నారు?', issueReason: 'సమస్య వివరించండి (కస్టమర్ అందుబాటులో లేరు, తప్పు చిరునామా…)',
    packedHandoff: 'ప్యాక్ అయింది. ఇప్పుడు డెలివరీ వ్యక్తి కోసం పూల్‌లో ఉంది.', newOrderAlert: 'కొత్త ఆర్డర్ వచ్చింది!', scheduled: 'షెడ్యూల్', handovers: 'అప్పగింతలు', confirmed: 'నిర్ధారించబడింది', requested: 'వేచి ఉంది', rejected: 'తిరస్కరించబడింది'
  }
};
Object.assign(L.en, {
  alertsOn: 'Order alerts are on', alertsOff: 'Turn on order alerts', alertsBlocked: 'Alerts are blocked in this browser. Allow notifications for this site in the browser settings.',
  alertsHint: 'Get a phone alert for new and assigned orders, even when this app is closed.', alertsUnsupported: 'Alerts are not available in this browser.', alertsTurnOff: 'Turn off order alerts',
  assignedToYou: (id) => `Order #${id} was assigned to you`,
  completedToday: 'Completed today', completedOn: (d) => `Completed on ${d}`, delivered_n: 'Delivered', packed_n: 'Packed', avgTime: 'Avg time per order', avgPack: 'Avg packing time', avgRide: 'Avg ride',
  rating: 'Customer rating', noRating: 'No ratings yet', took: (m) => `${m} min`, moneyToday: 'Money', placedAgo: (a) => `Placed ${a}`, packing_s: 'Packing', delivering_s: 'Delivering',
  noCompleted: 'Nothing completed on this day yet.', ratedN: (n) => `${n} rating${n === 1 ? '' : 's'}`, tipsN: (a) => `Tips ${a}`
});
Object.assign(L.te, {
  alertsOn: 'ఆర్డర్ అలర్ట్స్ ఆన్‌లో ఉన్నాయి', alertsOff: 'ఆర్డర్ అలర్ట్స్ ఆన్ చేయండి', alertsBlocked: 'ఈ బ్రౌజర్‌లో అలర్ట్స్ బ్లాక్ అయ్యాయి. బ్రౌజర్ సెట్టింగ్స్‌లో ఈ సైట్‌కు నోటిఫికేషన్లు అనుమతించండి.',
  alertsHint: 'యాప్ మూసి ఉన్నా కొత్త, మీకు ఇచ్చిన ఆర్డర్లకు ఫోన్ అలర్ట్ వస్తుంది.', alertsUnsupported: 'ఈ బ్రౌజర్‌లో అలర్ట్స్ అందుబాటులో లేవు.', alertsTurnOff: 'ఆర్డర్ అలర్ట్స్ ఆఫ్ చేయండి',
  assignedToYou: (id) => `ఆర్డర్ #${id} మీకు ఇవ్వబడింది`,
  completedToday: 'ఈరోజు పూర్తయినవి', completedOn: (d) => `${d} న పూర్తయినవి`, delivered_n: 'డెలివరీ చేసినవి', packed_n: 'ప్యాక్ చేసినవి', avgTime: 'ఒక్కో ఆర్డర్‌కు సగటు సమయం', avgPack: 'సగటు ప్యాకింగ్ సమయం', avgRide: 'సగటు ప్రయాణం',
  rating: 'కస్టమర్ రేటింగ్', noRating: 'ఇంకా రేటింగ్ లేదు', took: (m) => `${m} నిమి`, moneyToday: 'డబ్బు', placedAgo: (a) => `ఆర్డర్ ${a}`, packing_s: 'ప్యాకింగ్', delivering_s: 'డెలివరీ',
  noCompleted: 'ఈ రోజు ఇంకా ఏదీ పూర్తి కాలేదు.', ratedN: (n) => `${n} రేటింగ్‌లు`, tipsN: (a) => `టిప్స్ ${a}`
});
const W = { userTab: false, claiming: new Set(), lang: localStorage.getItem('ss_wlang') || 'en', staff: null, uid: null, tab: 'mine', pool: [], mine: [], msgs: [], settings: {}, shift: null, summary: null, date: istToday(), detail: null, delivery: {} };
const t = (k, ...a) => { const v = L[W.lang][k] ?? L.en[k]; return typeof v === 'function' ? v(...a) : v; };
const canDeliver = () => (W.staff.permissions || []).some(p => p === '*' || p === 'staff.deliver');
const statusTxt = (s) => STATUS_LABEL[W.lang][s] || s;

async function start() {
  installTactile();
  // Only packing/delivery staff (and the owner) may use this portal; anyone else is signed out by staffSession.
  const { user, staff } = await staffSession({
    title: 'Sri Sai Staff', subtitle: W.lang === 'te' ? 'సిబ్బంది పోర్టల్' : 'Packing & delivery portal', lang: W.lang,
    portalName: W.lang === 'te' ? 'సిబ్బంది పోర్టల్' : 'staff portal',
    allow: (s) => (s.permissions || []).some(p => p === '*' || p === 'staff.pack'),
    otherPortal: { href: 'admin.html', label: t('adminLink') }
  });
  W.staff = staff; W.uid = user.uid;
  mountShell();
  refreshStaffPush(W.uid, 'worker');
  onValue(ref(db, `staff/${W.uid}/shift`), (s) => { W.shift = s.val(); renderHead(); });
  onValue(ref(db, 'settings'), (s) => { W.settings = s.val() || {}; });
  let firstPool = true; const seenPool = new Set();
  onValue(ref(db, 'orderPool'), (s) => {
    const list = Object.entries(s.val() || {}).map(([k, v]) => ({ ...v, key: k }));
    W.pool = list.filter(o => canDeliver() ? true : o.status !== 'packed').sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
    const fresh = W.pool.filter(o => !seenPool.has(o.key));
    W.pool.forEach(o => seenPool.add(o.key));
    if (!firstPool && fresh.length && W.shift?.status === 'online') alertNew();
    firstPool = false;
    renderNavCounts(); if (W.tab === 'pool') renderTab();
  }, (e) => toast(e.message, 'error'));
  let firstMine = true; const seenMine = new Set();
  onValue(query(ref(db, 'orders'), orderByChild('claimedByUid'), equalTo(W.uid)), (s) => {
    W.mine = Object.entries(s.val() || {}).map(([k, v]) => ({ ...v, _key: k })).filter(o => ['accepted', 'packing', 'packed', 'out_for_delivery', 'placed'].includes(o.status)).sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
    // The store assigned an order to this worker (orders they claim themselves are not announced).
    for (const o of W.mine) {
      if (!firstMine && !seenMine.has(o._key) && !W.claiming.has(o._key)) { toast(t('assignedToYou', o.id), 'warn', 6000); chime(); }
      seenMine.add(o._key);
    }
    // Open on "My orders" when the worker already has orders (the first list arrives after the shell is drawn).
    if (firstMine && W.mine.length && !W.userTab && W.tab !== 'mine') setTab('mine', true);
    firstMine = false;
    renderNavCounts(); if (W.tab === 'mine') renderTab();
    if (W.detail) renderDetail();
  });
  onValue(query(ref(db, 'staffMessages'), orderByChild('at'), limitToLast(40)), (s) => {
    W.msgs = Object.values(s.val() || {}).filter(m => m.to === 'all' || m.to === W.uid).sort((a, b) => b.at - a.at);
    renderNavCounts(); if (W.tab === 'msgs') renderTab();
  });
  setInterval(() => { if (W.shift?.status === 'online' && navigator.onLine) api('/api/staff/heartbeat', { body: {} }).catch(() => {}); }, 60000);
  setTab(W.mine.length ? 'mine' : 'pool');
}

function mountShell() {
  document.body.innerHTML = `<header class="w-head"><div class="who"><b id="wName"></b><span id="wRole"></span></div><button class="shift-btn off" id="shiftBtn"></button><button class="lang-btn" id="wLang"></button>${themeButton()}<button class="lang-btn icon-only" id="wMenu" aria-label="Menu">${icon('menu', { size: 20 })}</button></header>
    <main class="w-main" id="wView"></main>
    <nav class="wnav">${[['pool', 'bag'], ['mine', 'package'], ['today', 'okBig'], ['msgs', 'chat']].map(([k, ic]) => `<button data-tab="${k}" data-haptic="light"><span class="i">${icon(ic, { size: 24 })}</span><span class="l"></span>${k === 'today' ? '' : '<span class="cnt" hidden></span>'}</button>`).join('')}</nav>`;
  watchNetwork({ offline: W.lang === 'te' ? 'ఆఫ్‌లైన్. ఇంటర్నెట్ వచ్చే వరకు చర్యలు పని చేయవు.' : 'You are offline. Actions will not work until you are back online.' });
  $$('.wnav button').forEach(b => b.onclick = () => { W.userTab = true; setTab(b.dataset.tab); });
  $('#wLang').onclick = () => { W.lang = W.lang === 'te' ? 'en' : 'te'; localStorage.setItem('ss_wlang', W.lang); renderHead(); renderTab(); if (W.detail) renderDetail(); };
  $('#shiftBtn').onclick = (e) => busy(e.currentTarget, async () => {
    const go = W.shift?.status !== 'online';
    try { await api('/api/staff/shift', { body: { status: go ? 'online' : 'offline' } }); toast(go ? t('online') : t('offline'), 'ok'); } catch (err) { toast(err.message, 'error'); }
  });
  $('#wMenu').onclick = () => {
    const ps = staffPushState('worker');
    const s = sheet({ title: W.staff.name, body: `<div class="col gap">${ps === 'unsupported' ? '' : ps === 'blocked' ? `<p class="small muted">${esc(t('alertsBlocked'))}</p>` : `<button class="btn btn-ghost btn-block" data-alerts="${ps === 'on' ? 'off' : 'on'}">${icon(ps === 'on' ? 'bellRing' : 'bell', { size: 18 })} ${esc(ps === 'on' ? t('alertsTurnOff') : t('alertsOff'))}</button>`}${W.staff.permissions.includes('*') || W.staff.permissions.some(p => p.startsWith('orders.') || p.startsWith('finance.')) ? `<a class="btn btn-ghost btn-block" href="admin.html">${esc(t('adminLink'))}</a>` : ''}<button class="btn btn-danger-ghost btn-block" id="wOut">${esc(t('logout'))}</button></div>` });
    s.body.querySelector('#wOut').onclick = async () => { if (W.shift?.status === 'online') await api('/api/staff/shift', { body: { status: 'offline' } }).catch(() => {}); await signOut(auth); location.reload(); };
  };
  renderHead();
}
function renderHead() {
  if (!$('#wName')) return;
  $('#wName').textContent = W.staff.name;
  $('#wRole').textContent = W.staff.roleLabel || W.staff.role;
  const on = W.shift?.status === 'online';
  const b = $('#shiftBtn'); b.className = 'shift-btn ' + (on ? 'on' : 'off'); b.innerHTML = `<span class="d"></span>${esc(on ? t('online') : t('offline'))}`;
  $('#wLang').textContent = W.lang === 'te' ? 'EN' : 'తె';
  const labels = { pool: t('pool'), mine: t('mine'), today: t('today'), msgs: t('msgs') };
  $$('.wnav button').forEach(x => { x.querySelector('.l').textContent = labels[x.dataset.tab]; });
}
function renderNavCounts() {
  const set = (tab, n) => { const c = $(`.wnav [data-tab="${tab}"] .cnt`); if (c) { c.hidden = !n; c.textContent = n; } };
  set('pool', W.pool.length); set('mine', W.mine.length);
  const lastSeen = Number(localStorage.getItem('ss_wmsg') || 0);
  set('msgs', W.msgs.filter(m => m.at > lastSeen).length);
}
function setTab(tab) { W.tab = tab; $$('.wnav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab)); renderTab(); scrollTo({ top: 0 }); }
function renderTab() {
  const v = $('#wView'); if (!v) return;
  if (W.tab === 'pool') v.innerHTML = poolView();
  else if (W.tab === 'mine') v.innerHTML = mineView();
  else if (W.tab === 'msgs') { v.innerHTML = msgsView(); localStorage.setItem('ss_wmsg', String(Date.now())); renderNavCounts(); }
  else { v.innerHTML = '<div class="skel" style="height:40px;max-width:180px"></div><div class="stats mt">' + '<div class="skel" style="height:78px"></div>'.repeat(4) + '</div><div class="skel mt" style="height:220px"></div>'; loadSummary(); }
}
async function alertsAction(btn) {
  const what = btn.dataset.alerts;
  if (what === 'skip') { localStorage.setItem('ss_spush_skip', '1'); renderTab(); return; }
  await busy(btn, async () => {
    try {
      const st = what === 'off' ? await disableStaffPush(W.uid, 'worker') : await enableStaffPush(W.uid, 'worker');
      toast(st === 'on' ? t('alertsOn') : st === 'blocked' ? t('alertsBlocked') : st === 'unsupported' ? t('alertsUnsupported') : (W.lang === 'te' ? 'ఆఫ్' : 'Alerts off'), st === 'on' ? 'ok' : 'info', 5000);
    } catch (e) { toast(e.message, 'error'); }
  });
  if (btn.closest('.sheet')) closeTopSheet();
  renderTab();
}
function alertNew() {
  toast(t('newOrderAlert'), 'warn', 5000);
  chime();
}

// ---------- Pool & my orders ----------
const mapsUrl = (c) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(c.geo && c.geo.lat ? `${c.geo.lat},${c.geo.lng}` : `${c.address || ''} ${c.landmark || ''} ${c.pin || ''} Anantapur`)}`;
const callBtn = (c, cls = 'btn btn-ghost') => (c.phone ? `<a class="${cls}" href="tel:+91${esc(c.phone)}">${icon('phone', { size: 18 })}<span>${esc(t('call'))}</span></a>` : '');
const mapBtn = (c, cls = 'btn btn-ghost') => `<a class="${cls}" target="_blank" rel="noopener" href="${esc(mapsUrl(c))}">${icon('nav', { size: 18 })}<span>${esc(t('navigate'))}</span></a>`;
const STEP = { placed: 0, accepted: 1, packing: 2, packed: 3, out_for_delivery: 4 };
const stepBar = (st) => `<div class="w-steps" aria-hidden="true">${[0, 1, 2, 3, 4].map(i => `<span class="${i <= (STEP[st] ?? 0) ? 'on' : ''}"></span>`).join('')}</div>`;
function poolView() {
  const head = (W.shift?.status !== 'online' ? `<div class="notice notice-warn mb">${esc(t('goOnline'))}</div>` : '')
    + (staffPushState('worker') === 'off' && !localStorage.getItem('ss_spush_skip') ? `<div class="notice notice-info mb alerts-ask"><div>${esc(t('alertsHint'))}</div><div class="row gap-s mt-s"><button class="btn btn-primary btn-sm" data-alerts="on">${esc(t('alertsOff'))}</button><button class="btn btn-ghost btn-sm" data-alerts="skip">✕</button></div></div>` : '');
  if (!W.pool.length) return head + `<div class="empty"><div class="em-ic">${icon('inbox', { size: 40, stroke: 1.6 })}</div><p>${esc(t('noPool'))}</p></div>`;
  return head + W.pool.map(o => `<div class="oc"><div class="top"><div><div class="id">#${esc(o.id)}</div><div class="meta">${o.itemCount || 0} ${esc(t('items'))} · ${esc(timeAgo(o.createdAtMs, W.lang))}</div>${o.area ? `<div class="meta ic-row">${icon('pin', { size: 15 })}${esc(o.area)}</div>` : ''}${o.scheduledSlot ? `<div class="meta ic-row">${icon('schedule', { size: 15 })}${esc(t('scheduled'))}: ${esc(o.scheduledSlot)}</div>` : ''}${o.packedBy ? `<div class="meta ic-row">${icon('packageCheck', { size: 15 })}${esc(o.packedBy)}</div>` : ''}</div><div class="col" style="align-items:flex-end"><div class="amt">${rupees(o.total)}</div><span class="badge ${o.status === 'packed' ? 'b-orange' : 'b-blue'}">${esc(statusTxt(o.status))}</span></div></div>
    <div class="acts"><button class="btn btn-primary btn-lg full" data-claim="${esc(o.key)}" ${W.shift?.status !== 'online' ? 'disabled' : ''}>${esc(t('claim'))}</button></div></div>`).join('');
}
function mineView() {
  if (!W.mine.length) return `<div class="empty"><div class="em-ic">${icon('package', { size: 40, stroke: 1.6 })}</div><p>${esc(t('noMine'))}</p></div>`;
  return W.mine.map(o => {
    const c = o.customer || {};
    const onRoad = ['packed', 'out_for_delivery'].includes(o.status) && canDeliver();
    return `<div class="oc"><div class="top"><div class="grow"><div class="id">#${esc(o.id)}</div><div class="meta">${esc(c.name || '')}${c.landmark ? ' · ' + esc(c.landmark) : ''}</div><div class="meta small">${itemsOf(o).length} ${esc(t('items'))} · ${esc(t('placedAgo', timeAgo(o.createdAtMs, W.lang)))}</div></div><div class="col" style="align-items:flex-end"><div class="amt">${rupees(o.amountDue ?? o.total)}</div><span class="badge ${o.status === 'out_for_delivery' ? 'b-orange' : 'b-blue'}">${esc(statusTxt(o.status))}</span></div></div>
      ${stepBar(o.status)}
      <div class="acts">${onRoad ? mapBtn(c) + callBtn(c) : ''}<button class="btn btn-primary btn-lg full" data-open="${esc(o._key)}">${esc(t('open'))}${icon('right', { size: 20 })}</button></div></div>`;
  }).join('');
}
document.addEventListener('click', (e) => {
  const al = e.target.closest('[data-alerts]');
  if (al) { alertsAction(al); return; }
  const c = e.target.closest('[data-claim]');
  if (c) W.claiming.add(c.dataset.claim);
  if (c) busy(c, async () => { try { await api('/api/staff/claim-order', { body: { pushKey: c.dataset.claim } }); toast(W.lang === 'te' ? 'ఆర్డర్ మీకు కేటాయించబడింది' : 'Order is now yours', 'ok'); setTab('mine'); openDetail(c.dataset.claim); } catch (err) { toast(err.message, 'error', 5000); } });
  const o = e.target.closest('[data-open]');
  if (o) openDetail(o.dataset.open);
});

// ---------- Order detail ----------
let detailSheet = null;
function openDetail(key) {
  W.detail = key;
  detailSheet = sheet({ title: '', wide: true, body: '<div id="od"></div>', onClose: () => { W.detail = null; detailSheet = null; } });
  renderDetail();
}
function renderDetail() {
  if (!detailSheet) return;
  const el = detailSheet.body.querySelector('#od');
  const o = W.mine.find(x => x._key === W.detail);
  if (!o) { el.innerHTML = `<div class="empty"><p>${W.lang === 'te' ? 'ఈ ఆర్డర్ ఇప్పుడు మీ వద్ద లేదు.' : 'This order is no longer assigned to you.'}</p></div>`; return; }
  const c = o.customer || {};
  const items = itemsOf(o);
  const checks = o.packingChecks || {}, un = o.unavailableItems || {};
  const left = items.filter((_, i) => !checks[i] && !un[i]).length;
  const packing = ['accepted', 'packing'].includes(o.status);
  let html = `<div class="row between"><div><div class="id" style="font-size:22px;font-weight:800">#${esc(o.id)}</div><div class="small muted">${esc(fmtDateTime(o.createdAtMs))}</div></div><span class="badge b-blue">${esc(statusTxt(o.status))}</span></div>
    <div class="card mt"><div class="strong">${esc(c.name || '')}</div><div class="small">${esc(c.address || '')}${c.landmark ? ', ' + esc(c.landmark) : ''}${c.pin ? ' — ' + esc(c.pin) : ''}</div>${c.notes ? `<div class="notice notice-info mt ic-row">${icon('file', { size: 16 })}<span>${esc(c.notes)}</span></div>` : ''}${c.scheduledSlot ? `<div class="small mt ic-row">${icon('schedule', { size: 15 })}${esc(c.scheduledSlot)}</div>` : ''}
      <div class="detail-acts">${canDeliver() ? mapBtn(c) : ''}${callBtn(c)}</div>
    </div>`;
  // Checklist
  html += `<div class="card"><div class="card-title">${esc(t('checklist'))} (${items.length})</div>${items.map((it, i) => `<div class="chk ${checks[i] ? 'done' : ''} ${un[i] ? 'na' : ''}"><div><div class="nm">${esc(W.lang === 'te' && it.nameTe ? it.nameTe : it.name)}</div><div class="q"><b>× ${Number(it.quantity) || 0}</b> · ${esc(it.unit || '')} · ${rupees(it.price)}</div>${packing ? `<button class="na-btn" data-pi="${i}" data-st="${un[i] ? 'pending' : 'unavailable'}">${esc(un[i] ? t('undo') : t('notAvail'))}</button>` : ''}</div>${packing && !un[i] ? `<button class="tick" data-pi="${i}" data-st="${checks[i] ? 'pending' : 'packed'}" aria-label="Packed">${checks[i] ? '✓' : ''}</button>` : (checks[i] ? '<span style="color:var(--brand);font-size:22px">✓</span>' : '')}</div>`).join('')}
    ${packing && left ? `<div class="small muted mt">${esc(t('left', left))}</div>` : ''}</div>`;
  html += `<div class="big-actions">`;
  if (o.status === 'accepted') html += `<button class="btn btn-primary btn-lg" data-adv="packing">${esc(t('startPacking'))}</button>`;
  if (packing) html += `<button class="btn btn-primary btn-lg" data-adv="packed" ${left ? 'disabled' : ''}>${esc(t('markPacked'))} · ${rupees(o.amountDue ?? o.total)}</button>`;
  if (o.status === 'packed' && canDeliver()) html += `<button class="btn btn-primary btn-lg" data-adv="out_for_delivery">${icon('bike', { size: 22 })}<span>${esc(t('startDelivery'))}</span></button>`;
  if (o.status === 'out_for_delivery') html += deliveryBlock(o);
  html += `<div class="row gap">${o.status !== 'out_for_delivery' ? `<button class="btn btn-ghost grow" data-release="1">${esc(t('release'))}</button>` : ''}${['packed', 'out_for_delivery'].includes(o.status) && canDeliver() ? `<button class="btn btn-danger-ghost grow" data-issue="1">${icon('warn', { size: 18 })}<span>${esc(t('issue'))}</span></button>` : ''}</div></div>`;
  el.innerHTML = html;
  bindDetail(o);
}
const r2 = (n) => Math.round(Number(n) * 100) / 100;
/** Splits the amount due into the UPI part, the cash part, cash kept and change to give back. */
function payParts(d, due) {
  const upi = d.method === 'cash' ? 0 : d.method === 'upi' ? (d.upi === undefined || d.upi === '' ? due : r2(d.upi)) : r2(d.upi || 0);
  const cashDue = d.method === 'upi' ? 0 : Math.max(0, r2(due - upi));
  const given = d.method === 'upi' || d.given === undefined || d.given === '' ? NaN : r2(d.given);
  const cashKept = d.method === 'upi' ? 0 : Number.isFinite(given) ? Math.min(given, cashDue) : NaN;
  const change = Number.isFinite(given) ? Math.max(0, r2(given - cashDue)) : 0;
  return { upi, cashDue, given, cashKept, change };
}
/** Likely notes a customer hands over for this amount (₹10/50/100/500 rounding). */
function cashChips(amount) {
  return [...new Set([10, 50, 100, 500].map(n => Math.ceil(amount / n) * n).filter(v => v > amount))].sort((x, y) => x - y).slice(0, 3);
}
function deliveryBlock(o) {
  const d = W.delivery[o._key] || (W.delivery[o._key] = { method: 'cash' });
  const due = Number(o.amountDue ?? o.total) || 0;
  if (!o.arrivedAt) return `<button class="btn btn-accent btn-lg" data-reached="1">${icon('pin', { size: 22 })}<span>${esc(t('reached'))}</span></button>`;
  const upiId = String(W.settings.merchantUpiId || '').trim();
  const pp = payParts(d, due);
  return `<div class="notice notice-info">📱 ${esc(t('codeInApp'))}</div>
    <div class="due-box"><div class="k">${esc(t('amountDue'))}</div><div class="v">${rupees(due)}</div>${o.payPref ? `<div class="k">${esc(t(o.payPref === 'upi' ? 'prefUpi' : 'prefCash'))}</div>` : ''}</div>
    <div class="card"><div class="card-title">${esc(t('howPaid'))}</div>
      <div class="pm">${['cash', 'upi', 'split'].map(m => `<button data-pm="${m}" data-haptic="light" class="${d.method === m ? 'on' : ''}">${m === 'cash' ? '💵' : m === 'upi' ? '📱' : '💵+📱'}<br>${esc(t(m))}</button>`).join('')}</div>
      ${d.method !== 'cash' ? `<div class="pay-part mt">
        ${upiId ? `<div class="small strong center mb">${esc(t('scanQr'))}</div><div class="qr" id="qrBox"></div><div class="tiny muted center mt">${esc(W.settings.merchantUpiName || 'Sri Sai')} · ${esc(upiId)}</div>` : `<div class="notice notice-warn">${esc(t('noQr'))}</div>`}
        <label class="field mt"><span>${esc(t('upiAmt'))}</span><input id="pUpi" inputmode="decimal" value="${esc(d.upi ?? (d.method === 'upi' ? due : ''))}"></label>
        <div class="notice notice-warn small">${esc(t('upiWarn'))}</div>
        <label class="seen-row"><input type="checkbox" id="pSeen" ${d.seen ? 'checked' : ''}> <span>${esc(t('upiSeen'))}</span></label>
        <label class="field mt"><span>${esc(t('upiRef'))}</span><input id="pRef" autocomplete="off" autocapitalize="characters" maxlength="35" value="${esc(d.ref || '')}"></label>
      </div>` : ''}
      ${d.method !== 'upi' ? `<div class="pay-part mt">
        <div class="bill-row"><span class="strong">💵 ${esc(t('cashToCollect'))}</span><b id="cashDue">${rupees(pp.cashDue)}</b></div>
        <label class="field mt"><span>${esc(t('cashGiven'))}</span><input id="pGiven" inputmode="decimal" placeholder="0" value="${esc(d.given ?? '')}"></label>
        <div class="cash-chips" id="cashChips"></div>
        <div class="change-box" id="changeBox" hidden></div>
      </div>` : ''}
      <label class="field mt" id="diffWrap" hidden><span>${esc(t('diffReason'))}</span><input id="pDiff" maxlength="200" value="${esc(d.diff || '')}"></label>
    </div>
    <div class="card"><label class="field"><span>🔐 ${esc(t('enterCode'))}</span><input id="pOtp" class="otp-input" inputmode="numeric" maxlength="6" autocomplete="off" value="${esc(d.otp || '')}"></label>
      <button class="btn btn-primary btn-lg btn-block" data-complete="1">✓ ${esc(t('complete'))}</button>
      <button class="btn btn-ghost btn-sm btn-block mt" data-reached="1">↻ ${esc(t('resendCode'))}</button></div>`;
}
function upiQrSvg(amount, orderId) {
  const pa = String(W.settings.merchantUpiId || '').trim();
  const pn = String(W.settings.merchantUpiName || 'Sri Sai');
  const uri = `upi://pay?pa=${encodeURIComponent(pa)}&pn=${encodeURIComponent(pn)}&am=${Number(amount).toFixed(2)}&cu=INR&tn=${encodeURIComponent('Order ' + orderId)}`;
  const qr = qrcode(0, 'M'); qr.addData(uri); qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}
function bindDetail(o) {
  const el = detailSheet.body;
  const key = o._key;
  const d = W.delivery[key];
  el.querySelectorAll('[data-pi]').forEach(b => b.onclick = () => busy(b, async () => {
    try { await api('/api/staff/order/packing-item', { body: { pushKey: key, index: Number(b.dataset.pi), state: b.dataset.st } }); } catch (e) { toast(e.message, 'error'); }
  }));
  el.querySelectorAll('[data-adv]').forEach(b => b.onclick = () => busy(b, async () => {
    try {
      await api('/api/staff/order/advance', { body: { pushKey: key, to: b.dataset.adv } });
      if (b.dataset.adv === 'packed' && !canDeliver()) { toast(t('packedHandoff'), 'ok', 5000); detailSheet?.close(); }
    } catch (e) { toast(e.message, 'error', 5000); }
  }));
  el.querySelectorAll('[data-reached]').forEach(b => b.onclick = () => busy(b, async () => {
    try { await api('/api/staff/order/reached', { body: { pushKey: key } }); haptic('light'); toast('✓ ' + t('codeReady'), 'ok', 5000); } catch (e) { toast(e.message, 'error', 6000); }
  }));
  el.querySelector('[data-release]')?.addEventListener('click', async () => {
    const reason = await confirmDialog(t('release') + '?', { okText: t('release'), input: { label: t('releaseReason'), min: 3, minMsg: t('releaseReason') } });
    if (!reason) return;
    try { await api('/api/staff/release-order', { body: { pushKey: key, reason } }); detailSheet?.close(); } catch (e) { toast(e.message, 'error'); }
  });
  el.querySelector('[data-issue]')?.addEventListener('click', async () => {
    const reason = await confirmDialog(t('issue'), { okText: t('issue'), danger: true, input: { label: t('issueReason'), min: 3, minMsg: t('issueReason') } });
    if (!reason) return;
    try { await api('/api/staff/order/report-issue', { body: { pushKey: key, reason } }); toast('✓', 'ok'); } catch (e) { toast(e.message, 'error'); }
  });
  if (!d) return;
  const due = Number(o.amountDue ?? o.total) || 0;
  const keep = () => {
    const v = (id) => el.querySelector(id)?.value;
    if (el.querySelector('#pGiven')) d.given = v('#pGiven');
    if (el.querySelector('#pUpi')) d.upi = v('#pUpi');
    if (el.querySelector('#pSeen')) d.seen = el.querySelector('#pSeen').checked;
    if (el.querySelector('#pRef')) d.ref = v('#pRef');
    if (el.querySelector('#pDiff')) d.diff = v('#pDiff');
    if (el.querySelector('#pOtp')) d.otp = v('#pOtp');
    const pp = payParts(d, due);
    const cd = el.querySelector('#cashDue'); if (cd) cd.textContent = rupees(pp.cashDue);
    const chips = el.querySelector('#cashChips');
    if (chips && chips.dataset.amt !== String(pp.cashDue)) {
      chips.dataset.amt = String(pp.cashDue);
      chips.innerHTML = pp.cashDue > 0 ? [pp.cashDue, ...cashChips(pp.cashDue)].map((n, i) => `<button type="button" data-given="${n}" data-haptic="light">${i === 0 ? esc(t('exact')) + ' ' : ''}${rupees(n)}</button>`).join('') : '';
      chips.querySelectorAll('[data-given]').forEach(c => c.onclick = () => { const i = el.querySelector('#pGiven'); i.value = c.dataset.given; keep(); });
    }
    const cb = el.querySelector('#changeBox');
    if (cb) {
      cb.hidden = !Number.isFinite(pp.given);
      if (Number.isFinite(pp.given)) {
        const short = r2(pp.cashDue - pp.given);
        cb.className = 'change-box ' + (short > 0.009 ? 'short' : 'ok');
        cb.innerHTML = short > 0.009 ? `<div class="k">${esc(t('shortBy'))}</div><div class="v">${rupees(short)}</div>` : pp.change > 0.009 ? `<div class="k">${esc(t('giveChange'))}</div><div class="v">${rupees(pp.change)}</div>` : `<div class="k">✓ ${esc(t('noChange'))}</div>`;
      }
    }
    const kept = (Number.isFinite(pp.cashKept) ? pp.cashKept : (d.method === 'upi' ? 0 : pp.cashDue)) + pp.upi;
    const dw = el.querySelector('#diffWrap'); if (dw) dw.hidden = Math.abs(kept - due) < 0.01;
    const qb = el.querySelector('#qrBox'); if (qb) { const amt = pp.upi; if (amt > 0) { if (qb.dataset.amt !== String(amt)) { qb.innerHTML = upiQrSvg(amt, o.id); qb.dataset.amt = String(amt); } } else { qb.innerHTML = '<span class="small muted">Enter UPI amount</span>'; qb.dataset.amt = ''; } }
  };
  el.querySelectorAll('#pGiven,#pUpi,#pRef,#pDiff,#pOtp,#pSeen').forEach(i => i.addEventListener(i.type === 'checkbox' ? 'change' : 'input', () => { if (i.id === 'pOtp') i.value = i.value.replace(/\D/g, '').slice(0, 6); if (i.id === 'pRef') i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); keep(); }));
  el.querySelectorAll('[data-pm]').forEach(b => b.onclick = () => { keep(); d.method = b.dataset.pm; d.given = undefined; d.upi = undefined; d.seen = false; renderDetail(); });
  keep();
  el.querySelector('[data-complete]')?.addEventListener('click', (ev) => { const cb = ev.currentTarget; busy(cb, async () => {
    keep();
    const pp = payParts(d, due);
    if (d.method !== 'upi' && pp.cashDue > 0 && !Number.isFinite(pp.given)) { toast(t('enterGiven'), 'warn'); el.querySelector('#pGiven')?.focus(); return; }
    if (d.method !== 'cash' && pp.upi > 0 && !d.seen) { toast(t('upiSeenNeeded'), 'warn'); return; }
    const cashKept = d.method === 'upi' ? 0 : (Number.isFinite(pp.cashKept) ? pp.cashKept : 0);
    const payment = { method: d.method, cashAmount: cashKept, cashTendered: d.method === 'upi' || !Number.isFinite(pp.given) ? null : pp.given, upiAmount: pp.upi, upiRef: d.ref || '', differenceReason: d.diff || '' };
    if (!/^\d{6}$/.test(d.otp || '')) { toast(W.lang === 'te' ? '6 అంకెల కోడ్ నమోదు చేయండి' : 'Enter the 6-digit code from the customer', 'warn'); return; }
    try {
      await api('/api/staff/order/complete', { body: { pushKey: key, otp: d.otp, payment } });
      haptic('success');
      await btnSuccess(cb);
      delete W.delivery[key];
      detailSheet?.close();
      const ok = sheet({ title: '', body: `<div class="center"><div style="font-size:60px">✅</div><h2>${esc(t('delivered'))}</h2><p class="mt">#${esc(o.id)} · ${rupees(payment.cashAmount + payment.upiAmount)}</p>${payment.cashTendered > payment.cashAmount ? `<p class="strong mt">${esc(t('giveChange'))}: ${rupees(payment.cashTendered - payment.cashAmount)}</p>` : ''}<p class="small muted mt">${esc(t('done'))}</p><button class="btn btn-primary btn-lg btn-block mt-l" id="okDone">OK</button></div>` });
      ok.body.querySelector('#okDone').onclick = () => ok.close();
    } catch (e) {
      if (e.code === 'INVALID_OTP' || e.code === 'OTP_EXPIRED') { d.otp = ''; const i = el.querySelector('#pOtp'); if (i) { i.value = ''; i.focus(); } }
      if (e.code === 'AMOUNT_MISMATCH') { const dw = el.querySelector('#diffWrap'); if (dw) dw.hidden = false; }
      haptic('error');
      toast(e.message, 'error', 7000);
    }
  }); });
}

// ---------- Today / collections / handover ----------
async function loadSummary() {
  const v = $('#wView');
  try {
    const r = await api('/api/staff/summary?date=' + encodeURIComponent(W.date));
    W.summary = r;
    if (W.tab !== 'today') return;
    const p = r.period, w = r.work || { delivered: 0, packed: 0, completed: [] };
    const deliverer = canDeliver();
    const mins = (m) => (m === null || m === undefined ? '—' : m < 1 ? '<1' : String(Math.round(m)));
    const work = new Map((w.completed || []).map(x => [x.key, x]));
    const rows = (r.rows || []).map(x => ({ ...x, w: work.get(x.orderKey) }));
    const isToday = W.date === istToday();
    v.innerHTML = `<div class="row between mb"><input type="date" class="input" id="sumDate" value="${esc(W.date)}" max="${esc(istToday())}" style="max-width:180px" aria-label="Date"><button class="btn btn-ghost btn-sm" id="sumRefresh" aria-label="Refresh">${icon('retry', { size: 18 })}</button></div>
      <h2 class="w-h2">${esc(isToday ? t('completedToday') : t('completedOn', W.date))}</h2>
      <div class="stats">
        <div class="stat ok"><div class="k">${esc(t(deliverer ? 'delivered_n' : 'packed_n'))}</div><div class="v">${deliverer ? w.delivered : w.packed}</div>${deliverer && w.packed ? `<div class="s">${esc(t('packed_n'))}: ${w.packed}</div>` : ''}</div>
        <div class="stat"><div class="k">${esc(t(deliverer ? 'avgTime' : 'avgPack'))}</div><div class="v">${mins(deliverer ? w.avgTotalMins : w.avgPackMins)}<small> min</small></div>${deliverer && w.avgRideMins !== null && w.avgRideMins !== undefined ? `<div class="s">${esc(t('avgRide'))}: ${mins(w.avgRideMins)} min</div>` : ''}</div>
        ${deliverer ? `<div class="stat"><div class="k">${esc(t('rating'))}</div><div class="v">${w.ratingCount ? `${w.ratingAvg.toFixed(1)}<small> ★</small>` : '—'}</div><div class="s">${w.ratingCount ? esc(t('ratedN', w.ratingCount)) : esc(t('noRating'))}</div></div>
        <div class="stat"><div class="k">${esc(t('collected'))}</div><div class="v">${rupees(p.collected)}</div>${w.tips ? `<div class="s">${esc(t('tipsN', rupees(w.tips)))}</div>` : ''}</div>` : ''}
      </div>
      ${deliverer ? `<div class="card mt"><div class="card-title">${esc(t('history'))}</div>${rows.length ? rows.map(x => `<div class="done-row"><div class="grow"><b>#${esc(x.orderId)}</b><div class="small muted">${esc(fmtTime(x.deliveredAt))}${x.w?.mins !== null && x.w?.mins !== undefined ? ' · ' + esc(t('took', x.w.mins < 1 ? '<1' : x.w.mins)) : ''}${x.w?.stars ? ` · <span class="stars-mini" aria-label="${x.w.stars} / 5">${'★'.repeat(x.w.stars)}</span>` : ''}</div>${x.w?.area ? `<div class="tiny muted">${esc(x.w.area)}</div>` : ''}<div class="small pay-tags">${x.cash ? `<span class="ic-row">${icon('cash', { size: 15 })}${rupees(x.cash)}</span>` : ''}${x.upi ? `<span class="ic-row">${icon('qr', { size: 15 })}${rupees(x.upi)}</span> <span class="badge ${x.upiStatus === 'verified' ? 'b-green' : x.upiStatus === 'flagged' ? 'b-red' : 'b-amber'}">${esc(t(x.upiStatus === 'verified' ? 'verified' : x.upiStatus === 'flagged' ? 'flagged' : 'pending'))}</span>` : ''}${Math.abs(x.difference || 0) > 0.009 ? ` <span class="badge b-red">Δ ${rupees(x.difference)}</span>` : ''}</div></div><b class="num">${rupees(x.cash + x.upi)}</b></div>`).join('') : `<div class="empty-s">${icon('okBig', { size: 30, stroke: 1.6 })}<p>${esc(t('noCompleted'))}</p></div>`}</div>
      <h2 class="w-h2 mt-l">${esc(t('moneyToday'))}</h2>
      <div class="stats">
        <div class="stat"><div class="k ic-row">${icon('cash', { size: 15 })}${esc(t('cash'))}</div><div class="v">${rupees(p.cash)}</div></div>
        <div class="stat"><div class="k ic-row">${icon('qr', { size: 15 })}${esc(t('upi'))}</div><div class="v">${rupees(p.upi)}</div></div>
        <div class="stat hl"><div class="k">${esc(t('cashIn'))}</div><div class="v">${rupees(r.cashInHand)}</div></div>
        <div class="stat"><div class="k">${esc(t('upiPending'))}</div><div class="v">${rupees(r.upiPendingAll)}</div></div>
      </div>
      ${r.pendingHandover ? `<div class="notice notice-info mt">${esc(t('handoverPending', r.pendingHandover.amount))}</div>` : (r.cashInHand > 0 ? `<button class="btn btn-accent btn-lg btn-block mt" id="hoBtn">${icon('coins', { size: 22 })}<span>${esc(t('handover'))} · ${rupees(r.cashInHand)}</span></button>` : '')}` : ''}
      ${(r.handovers || []).length ? `<div class="card mt"><div class="card-title">${esc(t('handovers'))}</div>${r.handovers.map(x => `<div class="bill-row"><span>${esc(fmtDateTime(x.requestedAt))}<br><span class="badge ${x.status === 'confirmed' ? 'b-green' : x.status === 'rejected' ? 'b-red' : 'b-amber'}">${esc(t(x.status) || x.status)}</span>${x.adminNote ? ` <span class="small muted">${esc(x.adminNote)}</span>` : ''}</span><b>${rupees(x.receivedAmount ?? x.declaredAmount)}</b></div>`).join('')}</div>` : ''}`;
    $('#sumDate').onchange = (e) => { W.date = e.target.value || istToday(); renderTab(); };
    $('#sumRefresh').onclick = () => renderTab();
    $('#hoBtn')?.addEventListener('click', async () => {
      const s = sheet({ title: t('handover'), body: `<label class="field"><span>${esc(t('handoverAmt'))}</span><input id="hoAmt" inputmode="decimal" value="${esc(r.cashInHand)}"></label><label class="field"><span>Note</span><input id="hoNote" maxlength="200"></label><button class="btn btn-primary btn-lg btn-block" id="hoGo">${esc(t('handover'))}</button>` });
      s.body.querySelector('#hoGo').onclick = (ev) => busy(ev.currentTarget, async () => {
        try { await api('/api/staff/handover-request', { body: { amount: Number(s.body.querySelector('#hoAmt').value), note: s.body.querySelector('#hoNote').value } }); s.close(); toast(t('handoverSent'), 'ok', 5000); renderTab(); } catch (e) { toast(e.message, 'error', 5000); }
      });
    });
  } catch (e) { v.innerHTML = `<div class="empty-s">${icon('warn', { size: 30, stroke: 1.6 })}<p>${esc(e.message)}</p><button class="btn btn-ghost" id="sumRetry">${icon('retry', { size: 18 })}<span>${W.lang === 'te' ? 'మళ్లీ ప్రయత్నించండి' : 'Try again'}</span></button></div>`; $('#sumRetry')?.addEventListener('click', () => renderTab()); }
}
function msgsView() {
  if (!W.msgs.length) return `<div class="empty"><div class="em-ic">${icon('chat', { size: 40, stroke: 1.6 })}</div><p>${W.lang === 'te' ? 'సందేశాలు లేవు' : 'No messages from the owner.'}</p></div>`;
  return W.msgs.map(m => `<div class="msg"><div class="small muted">${esc(m.byName || 'Owner')} · ${esc(fmtDateTime(m.at))}</div><div class="mt" style="margin-top:4px;white-space:pre-wrap">${esc(m.text)}</div></div>`).join('');
}

start();
