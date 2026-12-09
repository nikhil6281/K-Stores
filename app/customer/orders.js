// Orders list (Active / Delivered / Cancelled) and the order tracking sheet.
import { api, esc, rupees, toast, sheet, confirmDialog, busy, STATUS_STEPS, STATUS_LABEL, itemsOf, orderMs, fmtDateTime, closeTopSheet } from '../shared/core.js';
import { icon } from '../shared/icons.js';
import { emptyState, skel } from '../shared/ui.js';
import { S, t, app, waLink, ACTIVE, CANCELLABLE, cartKey, lineInfo, saveCart } from './state.js';
import { productVisual, hydrateImages, refreshProduct } from './product.js';
import { STEP_PCT, STEP_ICON, minutesLeft, stepTitle, etaText } from './livebar.js';

const DONE = ['delivered'];
const ENDED = ['cancelled', 'expired'];
const label = (st) => STATUS_LABEL[S.lang][st] || st;
const PAGE = 15;
let filter = 'all', shown = PAGE;

export function statusBadge(st) {
  const cls = st === 'delivered' ? 'b-green' : ENDED.includes(st) ? 'b-red' : st === 'out_for_delivery' ? 'b-saffron' : st === 'pending_confirmation' ? 'b-amber' : 'b-blue';
  return `<span class="badge ${cls}">${esc(label(st))}</span>`;
}
const loginPrompt = (ic, title) => emptyState({ icon: ic, title, text: t('loginNote'), action: `<button class="btn btn-primary" data-act="login">${esc(t('login'))}</button>` });

export function ordersView() {
  if (!S.authReady) return `<section class="section">${skel.list(3)}</section>`;
  if (!S.user) return loginPrompt('receipt', t('myOrders'));
  if (!S.ordersLoaded) return `<section class="section"><div class="skel skel-line w35"></div>${[1, 2, 3].map(() => `<div class="card">${skel.list(1)}</div>`).join('')}</section>`;
  if (!S.orders.length) return emptyState({ icon: 'receipt', title: t('noOrders'), text: t('noOrdersSub'), action: `<button class="btn btn-primary" data-act="view" data-view="home">${esc(t('startShopping'))}</button>` });
  const groups = { all: S.orders, active: S.orders.filter(o => ACTIVE.includes(o.status)), delivered: S.orders.filter(o => DONE.includes(o.status)), cancelled: S.orders.filter(o => ENDED.includes(o.status)) };
  const list = groups[filter] || S.orders;
  return `<section class="section">
    <div class="section-head"><h1 class="h-page">${esc(t('myOrders'))}</h1></div>
    <div class="seg" role="tablist">${['all', 'active', 'delivered', 'cancelled'].map(f => `<button role="tab" aria-selected="${f === filter}" class="${f === filter ? 'on' : ''}" data-act="ofilter" data-v="${f}">${esc(t('of_' + f))}${groups[f].length ? ` <span class="num">${groups[f].length}</span>` : ''}</button>`).join('')}</div>
    ${list.length ? list.slice(0, shown).map(orderCard).join('') + (list.length > shown ? `<button class="btn btn-ghost btn-block mt" data-act="omore">${esc(t('showMore'))}</button>` : '') : emptyState({ icon: 'inbox', title: t('noOrdersHere') })}
  </section>`;
}
export function ordersAction(act, el) {
  if (act === 'ofilter') { filter = el.dataset.v; shown = PAGE; app.render(); return true; }
  if (act === 'omore') { shown += PAGE; app.render(); return true; }
  return false;
}

function orderCard(o) {
  const its = itemsOf(o);
  const amt = o.status === 'delivered' && o.paymentCollection ? o.paymentCollection.collected ?? o.amountDue : (o.amountDue ?? o.total);
  const live = ACTIVE.includes(o.status);
  return `<div class="card order-card ${live ? 'live' : ''}" data-act="track" data-key="${esc(o._key)}" role="button" tabindex="0">
    <div class="oc-top"><span class="oc-ic ${live ? 'live' : o.status === 'delivered' ? 'ok' : 'end'}">${icon(o.status === 'delivered' ? 'packageCheck' : ENDED.includes(o.status) ? 'x' : o.status === 'out_for_delivery' ? 'bike' : 'package', { size: 20 })}</span>
      <div class="grow"><div class="strong">${esc(label(o.status))}</div><div class="tiny muted num">#${esc(o.id || o._key)} · ${esc(fmtDateTime(orderMs(o)))}</div></div>${icon('right', { size: 18, cls: 'muted' })}</div>
    <div class="thumbs">${its.slice(0, 5).map(it => { const p = S.products[it.id]; return `<span>${p ? productVisual(p) : esc((it.name || '?').slice(0, 2))}</span>`; }).join('')}${its.length > 5 ? `<span class="num">+${its.length - 5}</span>` : ''}</div>
    <div class="oc-foot"><span class="strong num">${rupees(amt)}</span>${o.status === 'delivered' || ENDED.includes(o.status) ? `<button class="btn btn-soft btn-sm" data-act="reorder" data-key="${esc(o._key)}">${icon('repeat', { size: 15 })}<span>${esc(t('reorder'))}</span></button>` : ''}</div>
  </div>`;
}

/* ---------------- Tracking ---------------- */
let trackSheet = null, etaTimer = null;
const rate = { key: null, stars: 0 };
export function openTracking(key) {
  if (trackSheet) trackSheet.close();
  trackSheet = sheet({ title: t('track'), wide: true, body: '<div id="trk"></div>', onClose: () => { trackSheet = null; clearInterval(etaTimer); etaTimer = null; } });
  trackSheet.key = key;
  renderTracking();
  // ETA countdown: the minutes tick down while the sheet is open.
  clearInterval(etaTimer);
  etaTimer = setInterval(() => {
    const o = trackSheet && S.orders.find(x => x._key === trackSheet.key);
    const el = document.querySelector('#trkEta');
    if (o && el) { el.innerHTML = etaHtml(o); const sub = document.querySelector('#trkEtaSub'); if (sub) sub.textContent = etaSub(o); }
  }, 15000);
}
function etaHtml(o) {
  const left = minutesLeft(o);
  if (left === null) return '';
  return left > 0 ? `<span class="tiny">${esc(t('arrivingIn'))}</span><b class="num">${esc(t('minsShort', left))}</b>` : `<b class="soon">${esc(t('lbSoon'))}</b>`;
}
/** The line under the status: how the estimate works, or what is happening when there is no countdown. */
function etaSub(o) {
  const left = minutesLeft(o);
  if (left === null || (o.status === 'out_for_delivery' && o.arrivedAt)) return etaText(o);
  return left > 0 ? t('etaNote') : t('etaLate');
}
const deliveredMs = (o) => Number(o.deliveredAtMs) || Date.parse(o.deliveredAt) || Number(o.timeline?.delivered) || 0;
const stars = (n, size = 18) => [1, 2, 3, 4, 5].map(i => `<span class="${i <= n ? 'on' : ''}">${icon('star', { size })}</span>`).join('');

/** Who has the order now, with a call button while it is being packed or delivered. */
function workerCard(o) {
  const st = o.status;
  if (!['packing', 'packed', 'out_for_delivery'].includes(st)) return '';
  const wc = o.workerContact || {};
  const name = wc.name || (st === 'out_for_delivery' ? o.deliveryBy?.name : '') || o.claimedBy?.name;
  if (!name) return '';
  const phone = String(wc.phone || '').replace(/\D/g, '').slice(-10);
  return `<div class="card wc-card"><span class="wc-av" aria-hidden="true">${esc(name.trim().charAt(0).toUpperCase() || '?')}</span>
    <div class="grow"><div class="strong">${esc(t('wc_' + st, name))}</div><div class="tiny muted">${esc(t('storeStaff'))}</div></div>
    ${phone.length === 10 ? `<a class="btn btn-soft wc-call" href="tel:+91${phone}" aria-label="${esc(t('callN', name))}">${icon('phone', { size: 18 })}<span>${esc(t('call'))}</span></a>` : ''}</div>`;
}

/** Stars and an optional comment once the order is delivered; the saved rating afterwards. */
function ratingCard(o) {
  if (o.status !== 'delivered') return '';
  if (o.rating) {
    return `<div class="card rate-card done"><div class="card-title">${esc(t('yourRating'))}</div><div class="stars" role="img" aria-label="${esc(t('starN', o.rating.stars))}">${stars(o.rating.stars, 22)}</div>${o.rating.comment ? `<p class="small muted mt-s">${esc(o.rating.comment)}</p>` : ''}</div>`;
  }
  const d = deliveredMs(o);
  if (d && Date.now() - d > 30 * 86400000) return '';
  if (rate.key !== o._key) { rate.key = o._key; rate.stars = 0; }
  return `<div class="card rate-card"><div class="card-title">${esc(t('rateTitle'))}</div><p class="small muted">${esc(t('rateSub'))}</p>
    <div class="stars pick" role="radiogroup" aria-label="${esc(t('rateTitle'))}">${[1, 2, 3, 4, 5].map(i => `<button type="button" role="radio" aria-checked="${i === rate.stars}" aria-label="${esc(t('starN', i))}" class="${i <= rate.stars ? 'on' : ''}" data-act="rate-star" data-v="${i}">${icon('star', { size: 30 })}</button>`).join('')}</div>
    <label class="field mt"><span class="sr-only">${esc(t('rateCommentPh'))}</span><textarea id="rateCmt" rows="2" maxlength="300" placeholder="${esc(t('rateCommentPh'))}"></textarea></label>
    <button class="btn btn-primary btn-block" data-act="rate-send" data-key="${esc(o._key)}">${esc(t('rateSend'))}</button></div>`;
}
export function pickStars(n) {
  rate.stars = Math.max(1, Math.min(5, Number(n) || 0));
  document.querySelectorAll('.rate-card .stars.pick button').forEach((b) => { const i = Number(b.dataset.v); b.classList.toggle('on', i <= rate.stars); b.setAttribute('aria-checked', String(i === rate.stars)); });
}
export async function sendRating(btn, key) {
  if (!rate.stars || rate.key !== key) { toast(t('rateNeedStars'), 'warn'); return; }
  const comment = (document.querySelector('#rateCmt')?.value || '').trim().slice(0, 300);
  await busy(btn, async () => {
    try {
      const r = await api('/api/order/rate', { body: { pushKey: key, stars: rate.stars, ...(comment ? { comment } : {}) } });
      const o = S.orders.find(x => x._key === key);
      if (o && !o.rating) o.rating = r.rating; // the order listener brings the same value moments later
      toast(t('rateThanks'), 'ok');
      renderTracking();
    } catch (e) { toast(e.message, 'error', 5000); }
  });
}
export function closeTracking() { if (trackSheet) trackSheet.close(); }
export const trackingKey = () => trackSheet?.key || null;
export function renderTracking() {
  if (!trackSheet) return;
  const el = trackSheet.body.querySelector('#trk');
  const o = S.orders.find(x => x._key === trackSheet.key || x.id === trackSheet.key);
  if (!o) { el.innerHTML = S.ordersLoaded ? emptyState({ icon: 'search', title: t('orderNotFound') }) : skel.block(220); return; }
  trackSheet.key = o._key;
  const st = o.status;
  const tl = o.timeline || {};
  const curIdx = STATUS_STEPS.indexOf(st);
  const its = itemsOf(o);
  const unav = o.unavailableItems || {};
  const stepsHtml = ENDED.includes(st) ? `<div class="notice notice-danger">${esc(label(st))}${o.cancelReason ? ' — ' + esc(o.cancelReason) : ''}</div>`
    : st === 'pending_confirmation' ? `<div class="notice notice-warn">${esc(label(st))}</div>`
    : `<div class="steps">${STATUS_STEPS.map((s, i) => `<div class="step ${i < curIdx || st === 'delivered' ? 'done' : i === curIdx ? 'now' : ''}"><div class="dot">${icon('check', { size: 14, stroke: 3 })}</div><div><div class="lbl">${esc(label(s))}</div>${tl[s] ? `<div class="sub num">${esc(fmtDateTime(tl[s]))}</div>` : ''}</div></div>`).join('')}</div>`;
  const paid = o.paymentCollection;
  const payTxt = paid ? (paid.method === 'upi' ? t('paidUpi') : paid.method === 'cash' ? t('paidCash') : 'Cash + UPI') : `${t('cod')}${o.payPref ? ` · ${t(o.payPref === 'upi' ? 'payUpi' : 'payCash')}` : ''}`;
  const draft = el.querySelector('#rateCmt')?.value || '';
  const live = ACTIVE.includes(st);
  el.innerHTML = `<div class="trk-hero ${st === 'delivered' ? 'is-done' : ENDED.includes(st) ? 'is-end' : ''}">
      <div class="trk-top"><span class="lb-ic s-${esc(st)}${live ? ' live' : ''}" aria-hidden="true">${icon(STEP_ICON[st] || 'package', { size: 22, stroke: 2.2 })}</span>
        <div class="grow"><h2 class="trk-title">${esc(stepTitle(o))}</h2>${live ? `<div class="trk-sub small" id="trkEtaSub">${esc(etaSub(o))}</div>` : ''}</div>
        <div class="trk-eta" id="trkEta" aria-live="polite">${live ? etaHtml(o) : statusBadge(st)}</div></div>
      <div class="lb-prog trk-prog" aria-hidden="true"><i style="width:${STEP_PCT[st] || 10}%"></i></div>
      <div class="trk-meta tiny muted num"><span>#${esc(o.id)}</span><span>${esc(fmtDateTime(orderMs(o)))}</span></div>
    </div>
    ${workerCard(o)}
    <div class="card mt">${stepsHtml}${o.customer?.scheduledSlot && !['delivered', 'cancelled'].includes(st) ? `<div class="small mt muted">${esc(t('scheduled'))}: ${esc(o.customer.scheduledSlot)}</div>` : ''}</div>
    ${ratingCard(o)}
    ${st === 'out_for_delivery' ? `<div class="card code-card"><div class="card-title">${icon('lock', { size: 18 })} ${esc(t('deliveryCode'))}</div><p class="small muted">${esc(t('deliveryCodeNote'))}</p><div id="codeBox" class="mt"></div><button class="btn btn-accent btn-block mt" data-act="show-code" data-key="${esc(o._key)}">${esc(t('deliveryCodeShow'))}</button></div>` : ''}
    ${Object.keys(unav).length ? `<div class="notice notice-warn">${esc(t('itemsUnavailableAtPacking'))}</div>` : ''}
    <div class="card"><div class="card-title">${its.length} ${esc(its.length === 1 ? t('item') : t('items'))}</div>
      ${its.map((it, i) => `<div class="bill-row ${unav[i] ? 'struck' : ''}"><span>${esc((S.lang === 'te' && it.nameTe) || it.name)}${it.variantLabel ? ` <span class="muted small">${esc(it.variantLabel)}</span>` : ''} <span class="muted small num">× ${Number(it.quantity) || 0}</span></span><span class="num">${rupees((Number(it.price) || 0) * (Number(it.quantity) || 0))}</span></div>`).join('')}
      <div class="divider"></div>
      <div class="bill-row"><span>${esc(t('itemsTotal'))}</span><span class="num">${rupees(o.subtotal)}</span></div>
      ${Number(o.discount) ? `<div class="bill-row good"><span>${esc(t('couponDiscount'))}${o.couponCode ? ` (${esc(o.couponCode)})` : ''}</span><span class="num">−${rupees(o.discount)}</span></div>` : ''}
      <div class="bill-row"><span>${esc(t('deliveryFee'))}</span><span class="num">${Number(o.deliveryFee) ? rupees(o.deliveryFee) : esc(t('free'))}</span></div>
      ${Number(o.handlingFee) ? `<div class="bill-row"><span>${esc(t('handlingFee'))}</span><span class="num">${rupees(o.handlingFee)}</span></div>` : ''}
      ${Number(o.tip) ? `<div class="bill-row"><span>${esc(t('tipRow'))}</span><span class="num">${rupees(o.tip)}</span></div>` : ''}
      <div class="bill-row total"><span>${esc(st === 'delivered' ? t('total') : t('amountToPay'))}</span><span class="num">${rupees(paid ? paid.collected : (o.amountDue ?? o.total))}</span></div>
      <div class="small muted mt">${esc(t('paymentMethod'))}: ${esc(payTxt)}</div>
    </div>
    <div class="card small"><div class="strong">${icon('pin', { size: 16 })} ${esc(t('deliveringTo'))}</div><div class="muted">${esc(o.customer?.name || '')} · ${esc(o.customer?.phone || '')}<br>${esc(o.customer?.address || '')}</div>${o.customer?.notes ? `<div class="tiny muted mt-s">${esc(o.customer.notes)}</div>` : ''}</div>
    <div class="col gap mt">
      ${CANCELLABLE.includes(st) ? `<button class="btn btn-danger-ghost btn-block" data-act="cancel-order" data-key="${esc(o._key)}">${esc(t('cancelOrder'))}</button>` : ''}
      ${['delivered', 'cancelled', 'expired'].includes(st) ? `<button class="btn btn-soft btn-block" data-act="reorder" data-key="${esc(o._key)}">${icon('repeat', { size: 16 })}<span>${esc(t('reorder'))}</span></button>` : ''}
      <a class="btn btn-ghost btn-block" target="_blank" rel="noopener" href="${esc(waLink(`Hi Sri Sai, I need help with order #${o.id}`))}">${icon('chat', { size: 16 })}<span>${esc(t('help'))}</span></a>
    </div>`;
  const cmt = el.querySelector('#rateCmt');
  if (cmt && draft) cmt.value = draft;
  hydrateImages(el);
}
export async function showDeliveryCode(btn, key) {
  await busy(btn, async () => {
    try {
      const r = await api('/api/order/delivery-code', { body: { pushKey: key } });
      const box = document.querySelector('#codeBox');
      if (box) box.innerHTML = `<div class="code-box num" aria-live="polite">${esc(r.code)}</div>`;
      btn.hidden = true;
    } catch (e) { toast(e.message, 'error', 5000); }
  });
}
export async function cancelOrder(key) {
  const reason = await confirmDialog(t('cancelConfirm'), { danger: true, okText: t('cancelOrder'), cancelText: t('keepOrder'), input: { label: t('reasonOpt'), min: 0 } });
  if (reason === null) return;
  try { await api('/api/cancel-order', { body: { pushKey: key, reason: reason || 'Cancelled by customer' } }); toast(t('cancelled'), 'ok'); } catch (e) { toast(e.message, 'error', 5000); }
}
export function reorder(key) {
  const o = S.orders.find(x => x._key === key);
  if (!o) return;
  let added = 0, missing = 0;
  for (const it of itemsOf(o)) {
    const k = cartKey(it.id, it.variantId);
    const info = lineInfo(k);
    if (info.ok) { S.cart.set(k, Math.min(50, (S.cart.get(k) || 0) + (Number(it.quantity) || 1))); refreshProduct(it.id); added++; } else missing++;
  }
  saveCart(); app.onCartChange();
  if (added) { toast(t('reorderAdded', added, missing), 'ok'); closeTopSheet(); app.openCart(); }
  else toast(t('reorderNone'), 'warn');
}
