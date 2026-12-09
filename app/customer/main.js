// Sri Sai customer storefront: app shell, routing, sign-in state and the click router.
// Screens live in their own modules; Orders and Account load on first use.
import '../shared/base.css';
import './customer.css';
import { auth, db, EMULATOR, NATIVE, onAuthStateChanged, redirectResult, redirectPending, warmUpSignIn, ref, onValue, get, query, orderByChild, equalTo, update } from '../shared/firebase.js';
import { api, $, $$, esc, rupees, toast, watchNetwork, debounce, STATUS_LABEL, orderMs, closeTopSheet } from '../shared/core.js';
import { icon } from '../shared/icons.js';
import { errorState } from '../shared/ui.js';
import { haptic, pop, installTactile } from '../shared/tactile.js';
import { authErrorMessage } from '../shared/auth-ui.js';
import { startNativeApp } from '../shared/native-app.js';
import { S, app, t, ACTIVE, reloadCart, pushCartRemote, saveCart, mergeRemoteCart, cartTotals, loadCachedCatalog, fetchCatalog, storeOpen, openTimeLabel, qtyOf, sizes, cartKey } from './state.js';
import { hydrateImages, setQty, openSizes, openProduct, toggleFav, toggleNotify, productVisual } from './product.js';
import { homeView, wishlistView, startHomeTimers } from './home.js';
import { catsView, searchView, searchHome, filterAction, rememberSearch, rememberLater } from './browse.js';
import { openCart, cartOpen, cartAction, onCartChanged, currentAddr, totals, C } from './cart.js';
import { liveOrders, resetLive, renderLiveBar, liveVisible } from './livebar.js';
import { watchInbox, renderBell, openInbox } from './inbox.js';

/* ---------------- Lazy screens ---------------- */
const lazy = {};
const load = (name, imp) => (lazy[name] ||= imp().then((m) => { lazy[name] = m; return m; }));
const ordersMod = () => (lazy.orders && !lazy.orders.then ? Promise.resolve(lazy.orders) : load('orders', () => import('./orders.js')));
const accountMod = () => (lazy.account && !lazy.account.then ? Promise.resolve(lazy.account) : load('account', () => import('./account.js')));
const ready = (name) => (lazy[name] && !lazy[name].then ? lazy[name] : null);

/* ---------------- Header ---------------- */
const WORDS = { en: ['milk', 'tomato', 'atta', 'onion', 'curd', 'rice', 'eggs', 'oil', 'bread', 'dal'], te: ['పాలు', 'టమాటా', 'అట్ట', 'ఉల్లిపాయ', 'పెరుగు', 'బియ్యం', 'గుడ్లు', 'నూనె'] };
let wordIdx = 0;
function renderHeader() {
  const st = S.settings;
  const a = ready('account') && currentAddr();
  const eta = $('#hdrEta');
  if (!S.list.length) eta.innerHTML = `<b>${esc(t('freshGroceries'))}</b>`;
  else if (st.acceptingOrders === false) eta.innerHTML = `<b class="closed">${esc(t('notAcceptingShort'))}</b>`;
  else if (!storeOpen()) eta.innerHTML = `<b class="closed">${esc(t('closedHdr', openTimeLabel()))}</b>`;
  else eta.innerHTML = `${icon('zap', { size: 18, cls: 'eta-bolt' })}<b>${esc(t('etaTitle', st.etaMinutes))}</b>`;
  const addr = S.user && S.addresses.length ? (a || S.addresses.find(x => x.id === S.addrId) || S.addresses.find(x => x.isDefault) || S.addresses[0]) : null;
  $('#addrL2').textContent = addr ? `${tagName(addr.tag)} · ${addr.address}` : (S.user ? t('addAddress') : (window.APP_CONFIG?.city || 'Anantapur'));
  $('#addrBtn').setAttribute('aria-label', `${t('chooseAddress')}: ${$('#addrL2').textContent}`);
  renderBell();
  $('#langBtn').textContent = S.lang === 'te' ? 'EN' : 'తె';
  $('#langBtn').setAttribute('aria-label', S.lang === 'te' ? 'Switch to English' : 'తెలుగులోకి మార్చండి');
  $('#searchInput').setAttribute('aria-label', t('searchLabel'));
  $('#sPh').firstChild.textContent = t('searchFor') + ' ';
  $('#searchBack').setAttribute('aria-label', t('back'));
}
const tagName = (tag) => (tag === 'work' ? t('workTag') : tag === 'other' ? t('otherTag') : t('homeTag'));
function rotatePlaceholder() {
  const w = $('#sWord');
  if (!w || document.hidden || $('#searchInput').value) return;
  const list = WORDS[S.lang] || WORDS.en;
  wordIdx = (wordIdx + 1) % list.length;
  w.classList.add('out');
  setTimeout(() => { w.textContent = `"${list[wordIdx]}"`; w.classList.remove('out'); w.classList.add('in'); requestAnimationFrame(() => requestAnimationFrame(() => w.classList.remove('in'))); }, 180);
}

/* ---------------- Main render ---------------- */
function currentScreen() { return (S.query || S.searchFocus) ? 'search' : S.view; }
function render() {
  document.documentElement.lang = S.lang;
  renderHeader(); renderNav(); renderCartBar(); renderLiveBar();
  const v = currentScreen();
  document.body.dataset.view = v;
  const el = $('#view');
  if (S.catalogError && !S.list.length) {
    el.innerHTML = errorState({ title: t('loadFail'), text: t('loadFailSub'), retry: t('retry') });
    return;
  }
  if (v === 'search') el.innerHTML = S.query ? searchView() : searchHome();
  else if (v === 'cats') el.innerHTML = catsView();
  else if (v === 'wishlist') el.innerHTML = S.user ? wishlistView() : `<div class="empty"><button class="btn btn-primary" data-act="login">${esc(t('login'))}</button></div>`;
  else if (v === 'orders' || v === 'account') {
    const mod = ready(v === 'orders' ? 'orders' : 'account');
    if (mod) el.innerHTML = v === 'orders' ? mod.ordersView() : mod.accountView();
    else { el.innerHTML = '<section class="section"><div class="skel skel-line w35"></div><div class="skel" style="height:160px;margin-top:12px"></div></section>'; (v === 'orders' ? ordersMod() : accountMod()).then(() => { if (currentScreen() === v) render(); }); }
  } else el.innerHTML = homeView();
  hydrateImages(el);
  if (v === 'home') startHomeTimers(el);
}

const NAV_TABS = ['home', 'cats', 'cart', 'orders', 'account'];
let lastBadge = -1;
function renderNav() {
  const cur = currentScreen();
  const active = cartOpen() ? 2 : NAV_TABS.indexOf(cur === 'wishlist' ? 'account' : cur);
  $$('.bnav .nav-tab').forEach((b) => { const on = NAV_TABS.indexOf(b.dataset.view) === active; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  const ind = $('.bnav-ind');
  if (ind) { if (active >= 0) ind.style.setProperty('--i', active); ind.classList.toggle('off', active < 0); }
  const labels = { home: t('home'), cats: t('categories'), cart: t('cart'), orders: t('orders'), account: t('account') };
  $$('.bnav .nav-tab').forEach((b) => { b.setAttribute('aria-label', labels[b.dataset.view]); const l = b.querySelector('.nl'); if (l) l.textContent = labels[b.dataset.view]; });
  $('#ordersDot').hidden = !S.orders.some(o => ACTIVE.includes(o.status));
  $('#acctDot').hidden = !S.user;
  const n = cartTotals().count;
  const badge = $('#cartBadge');
  badge.hidden = n <= 0;
  badge.textContent = n > 99 ? '99+' : String(n);
  $('.nav-tab[data-view="cart"]').setAttribute('aria-label', n > 0 ? `${labels.cart}, ${n} ${n === 1 ? t('item') : t('items')}` : labels.cart);
  if (lastBadge >= 0 && n > lastBadge) pop(badge);
  lastBadge = n;
}

/** Floating "View cart · N items · ₹total" bar above the bottom navigation. */
function renderCartBar() {
  const bar = $('#cartBar');
  const c = totals();
  const show = !!c.count && !['account'].includes(currentScreen()) && !cartOpen();
  document.body.classList.toggle('has-cartbar', show);
  if (!show) { bar.hidden = true; return; }
  if (bar.hidden) { bar.classList.remove('pop-in'); void bar.offsetWidth; bar.classList.add('pop-in'); }
  bar.hidden = false;
  const thumbs = c.lines.filter(l => l.ok).slice(-3).reverse();
  bar.innerHTML = `<span class="cb-thumbs" aria-hidden="true">${thumbs.map(l => `<span>${productVisual(l.p)}</span>`).join('')}</span>
    <span class="cb-txt"><b>${esc(t('viewCart'))}</b><span class="num">${c.count} ${esc(c.count === 1 ? t('item') : t('items'))} · ${rupees(c.total)}</span></span>
    <span class="cb-go" aria-hidden="true">${icon('right', { size: 20, stroke: 2.6 })}</span>`;
  bar.setAttribute('aria-label', `${t('viewCart')}, ${c.count} ${c.count === 1 ? t('item') : t('items')}, ${rupees(c.total)}`);
  hydrateImages(bar);
}

/* ---------------- Navigation ---------------- */
function exitSearch() {
  S.query = ''; S.searchFocus = false;
  const si = $('#searchInput'); si.value = ''; si.blur();
  document.body.classList.remove('searching');
  $('#searchClear').hidden = true;
}
function setView(v, catId) {
  S.view = v; if (catId !== undefined) S.catId = catId;
  if (S.query || S.searchFocus) exitSearch();
  const hash = v === 'home' ? '' : '#' + v + (v === 'cats' && S.catId ? '/' + S.catId : '');
  if (location.hash !== hash) history.pushState(null, '', hash || location.pathname + location.search);
  render(); scrollTo({ top: 0 });
}
function fromHash() {
  const [v, id] = location.hash.slice(1).split('/');
  ready('orders')?.closeTracking(); // Back must not leave the tracking sheet over the new screen
  if (S.query || S.searchFocus) exitSearch();
  S.view = ['cats', 'orders', 'account', 'wishlist'].includes(v) ? v : 'home';
  if (v === 'cats') S.catId = id || null;
  render();
}
let deepLinkDone = false;
function handleDeepLink() {
  if (deepLinkDone) return;
  const id = new URLSearchParams(location.search).get('order');
  if (!id) { deepLinkDone = true; return; }
  if (!S.ordersLoaded) return;
  deepLinkDone = true;
  if (S.orders.some(o => o.id === id || o._key === id)) track(id);
}
const track = (key) => ordersMod().then(m => m.openTracking(key));
const login = (after) => accountMod().then(m => m.openLogin(after));

/* ---------------- Hooks used by the other modules ---------------- */
function onCartChange() { renderCartBar(); renderNav(); onCartChanged(); }
Object.assign(app, {
  render, setView, renderCartBar, renderNav, renderHeader, onCartChange, login, track, openCart,
  suggestPush: () => accountMod().then(m => m.suggestPush()),
  enablePush: () => accountMod().then(m => m.enablePush()),
  addressForm: (a, after) => accountMod().then(m => m.openAddressForm(a, after)),
  onAddressChange: () => { renderHeader(); onCartChanged(); }
});

/* ---------------- Catalogue ---------------- */
async function loadCatalog() {
  const ok = await fetchCatalog();
  S.catalogError = !ok && !S.list.length;
  render();
}

/* ---------------- Signed-in data ---------------- */
function syncProfile(name) { return api('/api/account/profile/sync', { body: name ? { name: String(name).slice(0, 60) } : {} }).catch(() => null); }
let unsubs = [];
function onUser(user) {
  unsubs.forEach(u => u()); unsubs = [];
  Object.assign(S, { user, authReady: true, profile: null, addresses: [], orders: [], ordersLoaded: false, offersOn: false, wishlist: {}, alerts: {} });
  resetLive();
  watchInbox(user?.uid);
  if (!user) { render(); return; }
  accountMod().then(m => m.refreshPush()); // signed in: the account screen and address picker will be needed
  syncProfile(user.displayName || '');
  const seen = new Map();
  const base = `users/${user.uid}`;
  const reacct = () => { if (currentScreen() === 'account') render(); };
  unsubs.push(onValue(ref(db, `${base}/profile`), (s) => { S.profile = s.val() || {}; reacct(); }));
  unsubs.push(onValue(ref(db, `${base}/notificationPreferences/offersAndReminders`), (s) => { S.offersOn = s.val() === true; reacct(); }));
  unsubs.push(onValue(ref(db, `${base}/wishlist`), (s) => { S.wishlist = s.val() || {}; if (currentScreen() === 'wishlist') render(); else $$('.fav').forEach(b => { const on = !!S.wishlist[b.dataset.id]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); }, () => {}));
  unsubs.push(onValue(ref(db, `${base}/stockAlerts`), (s) => { S.alerts = s.val() || {}; }, () => {}));
  unsubs.push(onValue(ref(db, `${base}/addresses`), (s) => {
    S.addresses = Object.entries(s.val() || {}).map(([id, a]) => ({ ...a, id })).filter(a => a && typeof a.address === 'string').sort((a, b) => (b.isDefault === true) - (a.isDefault === true) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    renderHeader(); onCartChanged();
  }));
  unsubs.push(onValue(query(ref(db, 'orders'), orderByChild('uid'), equalTo(user.uid)), (s) => {
    const arr = Object.entries(s.val() || {}).map(([k, o]) => ({ ...o, _key: k })).filter(o => o.status !== 'payment_pending' || o.paymentStatus === 'paid');
    arr.sort((a, b) => orderMs(b) - orderMs(a));
    for (const o of arr) {
      const prev = seen.get(o._key);
      // The live bar (or the open tracking screen) already shows the new step; toast only when neither is on screen.
      if (prev && prev !== o.status && !liveVisible() && ready('orders')?.trackingKey() !== o._key) toast(`#${o.id}: ${STATUS_LABEL[S.lang][o.status] || o.status}`, o.status === 'cancelled' ? 'warn' : 'ok', 5000);
      seen.set(o._key, o.status);
    }
    S.orders = arr; S.ordersLoaded = true;
    liveOrders(arr);
    if (['home', 'orders'].includes(currentScreen())) render(); else renderNav();
    ready('orders')?.renderTracking();
    handleDeepLink();
  }, () => { S.ordersLoaded = true; render(); }));
  get(ref(db, `${base}/cart`)).then((s) => { if (mergeRemoteCart(s.val())) { saveCart(); render(); } else pushCartRemote(); }).catch(() => {});
  render();
}

/* ---------------- Click router ---------------- */
function bannerTap(el) {
  const v = el.dataset.value, type = el.dataset.type;
  if (type === 'category' && v) setView('cats', v);
  else if (type === 'product' && v) openProduct(v);
  else if (type === 'search' && v) { setSearch(v); }
  else if (type === 'coupon' && v) { C.couponCode = v; sessionStorage.setItem('ss_coupon', v); C.coupon = null; toast(t('couponSaved', v), 'ok', 3500); }
}
function setSearch(q) {
  const si = $('#searchInput');
  si.value = q; S.query = q.trim(); S.searchFocus = true;
  document.body.classList.add('searching');
  $('#searchClear').hidden = !S.query;
  rememberSearch(q);
  render(); scrollTo({ top: 0 });
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) {
    if (e.target.closest('[data-retry]')) { S.catalogError = false; render(); loadCatalog(); }
    return;
  }
  const act = el.dataset.act, id = el.dataset.id, key = el.dataset.key, k = el.dataset.k;
  switch (act) {
    case 'inc': haptic(el.classList.contains('add-btn') ? 'medium' : 'light'); setQty(k, qtyOf(k) + 1); if (S.query) rememberSearch(S.query); return;
    case 'dec': haptic('light'); setQty(k, qtyOf(k) - 1); return;
    case 'add': { const p = S.products[id]; if (p && sizes(p).length === 1) { haptic('medium'); setQty(cartKey(id, sizes(p)[0].id), 1); } else openSizes(id); return; }
    case 'sizes': openSizes(id); return;
    case 'product': if (el.closest('.sheet')) closeTopSheet(); openProduct(id); return;
    case 'fav': toggleFav(id, el); return;
    case 'notify': toggleNotify(id); return;
    case 'cat': haptic('light'); closeAllSheets(); setView('cats', id); return;
    case 'view': closeAllSheets(); setView(el.dataset.view); return;
    case 'banner': haptic('light'); bannerTap(el); return;
    case 'q': setSearch(el.dataset.q || ''); return;
    case 'clear-recent': localStorage.removeItem('ss_recent_q'); render(); return;
    case 'login': login(); return;
    case 'lang': toggleLang(); return;
    case 'close-sheet': closeTopSheet(); return;
    case 'reload': location.reload(); return;
  }
  if (filterAction(act, () => { render(); })) return;
  if (cartAction(act, el)) return;
  if (['track', 'reorder', 'cancel-order', 'show-code', 'ofilter', 'omore', 'rate-star', 'rate-send'].includes(act)) {
    ordersMod().then((m) => {
      if (act === 'track') m.openTracking(key);
      else if (act === 'rate-star') { haptic('light'); m.pickStars(el.dataset.v); }
      else if (act === 'rate-send') m.sendRating(el, key);
      else if (act === 'reorder') m.reorder(key);
      else if (act === 'cancel-order') m.cancelOrder(key);
      else if (act === 'show-code') m.showDeliveryCode(el, key);
      else m.ordersAction(act, el);
    });
    return;
  }
  accountMod().then((m) => m.accountAction(act));
}, true);
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"][data-act]')) { e.preventDefault(); e.target.click(); } });
function closeAllSheets() { while (closeTopSheet()) { /* close every open sheet */ } }
function toggleLang() {
  S.lang = S.lang === 'te' ? 'en' : 'te';
  localStorage.setItem('ss_lang', S.lang);
  wordIdx = 0; $('#sWord').textContent = `"${WORDS[S.lang][0]}"`;
  render();
  if (S.user) update(ref(db, `users/${S.user.uid}/profile`), { lang: S.lang }).catch(() => {});
}

/* ---------------- Start ---------------- */
function init() {
  installTactile();
  watchNetwork({ offline: t('offline') });
  $('#langBtn').addEventListener('click', toggleLang);
  $('#bellBtn').addEventListener('click', () => (S.user ? openInbox() : login()));
  $('#addrBtn').onclick = () => (S.user ? accountMod().then(m => (S.addresses.length ? m.pickAddress(() => app.onAddressChange()) : m.openAddressForm(null, () => app.onAddressChange()))) : login());
  $('#cartBar').onclick = openCart;
  $$('.bnav .nav-tab').forEach(b => b.onclick = () => { if (b.dataset.view === 'cart') { if (!cartOpen()) openCart(); renderNav(); } else { closeAllSheets(); setView(b.dataset.view); } });
  const si = $('#searchInput');
  const onSearch = debounce(() => { S.query = si.value.trim(); $('#searchClear').hidden = !S.query; render(); if (S.query) rememberLater(S.query); }, 120);
  si.addEventListener('input', () => { document.body.classList.toggle('has-q', !!si.value); onSearch(); });
  si.addEventListener('focus', () => { if (!S.searchFocus) { S.searchFocus = true; document.body.classList.add('searching'); render(); } });
  si.addEventListener('keydown', (e) => { if (e.key === 'Enter') { rememberSearch(si.value); si.blur(); } if (e.key === 'Escape') { exitSearch(); render(); } });
  $('#searchClear').onclick = () => { si.value = ''; S.query = ''; document.body.classList.remove('has-q'); $('#searchClear').hidden = true; render(); si.focus(); };
  $('#searchBack').onclick = () => { exitSearch(); document.body.classList.remove('has-q'); render(); };
  $('#sWord').textContent = `"${WORDS[S.lang][0]}"`;
  setInterval(rotatePlaceholder, 2600);
  addEventListener('popstate', fromHash);
  addEventListener('storage', (e) => { if (e.key === 'ss_cart') { reloadCart(); render(); } });
  let lastCat = Date.now();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - lastCat > 120000) { lastCat = Date.now(); loadCatalog(); } });
  if (loadCachedCatalog()) S.catalogFresh = false;
  fromHash();
  loadCatalog();
  if (!NATIVE && redirectPending()) redirectResult().catch((e) => { const m = authErrorMessage(e, S.lang); if (m) toast(m, 'error', 6000); });
  // Signed-out visitors: get Google sign-in ready once the page has settled (signed-in ones never need it).
  addEventListener('load', () => setTimeout(() => { if (!NATIVE && !auth.currentUser) (window.requestIdleCallback || setTimeout)(() => { if (!auth.currentUser) warmUpSignIn(); }); }, 3000), { once: true });
  onAuthStateChanged(auth, onUser);
  // Android app: Back closes the top sheet, then search, then returns Home before leaving the app.
  startNativeApp({ closeTop: closeTopSheet, back: () => { if (S.query || S.searchFocus) { exitSearch(); render(); return true; } if (S.view !== 'home') { setView('home'); return true; } return false; } });
  // Not in the Android app: its files ship inside the app, and a cache there would outlive app updates.
  if ('serviceWorker' in navigator && !EMULATOR && !NATIVE && location.protocol === 'https:') {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'NAVIGATE_TO_ORDER' && e.data.orderId) { closeAllSheets(); track(String(e.data.orderId)); } });
  }
  setInterval(() => { if (S.list.length) renderHeader(); }, 60000);
}
init();
