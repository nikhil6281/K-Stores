// Notifications inbox: the order updates and offers the store sent, newest first, with an unread badge
// on the bell in the header. Written by the API (users/{uid}/inbox); the customer can only mark them read.
import { db, ref, onValue, query, limitToLast, update } from '../shared/firebase.js';
import { $, esc, sheet, timeAgo, closeTopSheet } from '../shared/core.js';
import { icon } from '../shared/icons.js';
import { emptyState } from '../shared/ui.js';
import { S, t, app } from './state.js';
import { openProduct } from './product.js';

const SHOW = 40;
let list = [], unsub = null, uid = null, box = null;

/** Starts (or stops, with no uid) the live inbox for the signed-in customer. */
export function watchInbox(nextUid) {
  if (unsub) unsub();
  unsub = null; list = []; uid = nextUid || null;
  renderBell();
  if (!uid) return;
  unsub = onValue(query(ref(db, `users/${uid}/inbox`), limitToLast(SHOW)), (s) => {
    list = Object.entries(s.val() || {}).map(([id, n]) => ({ ...n, id })).filter(n => n && n.title).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
    renderBell();
    if (box?.isConnected) renderList();
  }, () => {});
}

const unread = () => list.filter(n => n.read !== true).length;

export function renderBell() {
  const b = $('#bellBtn');
  if (!b) return;
  b.hidden = !S.user;
  const n = unread();
  const badge = $('#bellBadge');
  badge.hidden = !n;
  badge.textContent = n > 9 ? '9+' : String(n);
  b.setAttribute('aria-label', n ? `${t('notifications')}, ${t('unreadN', n)}` : t('notifications'));
}

export function openInbox() {
  const s = sheet({ title: t('notifications'), body: '<div id="inbox" class="inbox"></div>', onClose: () => { box = null; } });
  box = s.body.querySelector('#inbox');
  box.addEventListener('click', (e) => {
    const all = e.target.closest('[data-nt-all]');
    if (all) { markRead(list.filter(n => n.read !== true)); return; }
    const it = e.target.closest('[data-nt]');
    if (it) openItem(it.dataset.nt);
  });
  renderList();
}

function kindIcon(n) {
  if (n.orderId || /order/.test(n.type || '')) return 'package';
  if (/offer/.test(n.type || '')) return 'gift';
  if (/product=/.test(n.url || '')) return 'bellRing';
  return 'bell';
}

function renderList() {
  if (!box) return;
  if (!list.length) { box.innerHTML = emptyState({ icon: 'bell', title: t('noNotifs'), text: t('noNotifsSub') }); return; }
  const n = unread();
  box.innerHTML = `${n ? `<div class="nt-head"><span class="small muted">${esc(t('unreadN', n))}</span><button class="btn btn-sm btn-soft" data-nt-all>${icon('check', { size: 15 })}<span>${esc(t('markAllRead'))}</span></button></div>` : ''}
    <ul class="nt-list" role="list">${list.map(item).join('')}</ul>`;
}

function item(n) {
  const on = n.read !== true;
  return `<li><button class="nt ${on ? 'unread' : ''}" data-nt="${esc(n.id)}">
    <span class="nt-ic k-${esc(kindIcon(n))}" aria-hidden="true">${icon(kindIcon(n), { size: 19 })}</span>
    <span class="nt-txt"><b>${esc(n.title)}</b><span>${esc(n.body || '')}</span><time class="tiny muted">${esc(timeAgo(Number(n.at) || 0, S.lang))}</time></span>
    ${on ? `<span class="nt-dot"><span class="sr-only">${esc(t('unreadN', 1))}</span></span>` : ''}
  </button></li>`;
}

function markRead(items) {
  if (!uid || !items.length) return;
  for (const n of items) n.read = true; // shown at once; the listener confirms
  renderBell(); renderList();
  update(ref(db), Object.fromEntries(items.map(n => [`users/${uid}/inbox/${n.id}/read`, true]))).catch(() => {});
}

function openItem(id) {
  const n = list.find(x => x.id === id);
  if (!n) return;
  if (n.read !== true) markRead([n]);
  const product = /[?&]product=([^&#]+)/.exec(n.url || '')?.[1];
  if (n.orderId && S.orders.some(o => o.id === n.orderId || o._key === n.orderId)) { closeTopSheet(); app.track(n.orderId); }
  else if (product && S.products[decodeURIComponent(product)]) { closeTopSheet(); openProduct(decodeURIComponent(product)); }
}
