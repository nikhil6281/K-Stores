// Live order bar: a card above the bottom navigation on every screen while an order is in progress.
// Fed by the same real-time order listener as the Orders screen (no refresh, no polling).
// Several orders: "2 orders in progress", swipe between them. When an order is delivered (or cancelled)
// the card says so for a few seconds, then goes away.
import { $, esc } from '../shared/core.js';
import { icon } from '../shared/icons.js';
import { S, t, ACTIVE } from './state.js';

const FLASH_MS = 5000;
const ENDED = ['cancelled', 'expired'];
export const STEP_PCT = { pending_confirmation: 6, placed: 12, accepted: 28, packing: 48, packed: 66, out_for_delivery: 86, delivered: 100, cancelled: 100, expired: 100 };
export const STEP_ICON = { pending_confirmation: 'clock', placed: 'receipt', accepted: 'check', packing: 'package', packed: 'packageCheck', out_for_delivery: 'bike', delivered: 'okBig', cancelled: 'fail', expired: 'fail' };

const last = new Map(); // order key -> last status seen
const flash = new Map(); // order key -> time until which a finished order stays on the bar
let primed = false, timer = null, slide = 0, sig = '';
const drawn = new Map(); // order key -> step on the card now, to pulse a card whose step changed
const step = (o) => `${o.status}:${o.arrivedAt ? 1 : 0}`;

/** Call with the customer's orders every time the listener fires. */
export function liveOrders(orders) {
  const now = Date.now();
  for (const o of orders) {
    const prev = last.get(o._key);
    if (primed && prev && ACTIVE.includes(prev) && !ACTIVE.includes(o.status)) {
      flash.set(o._key, now + FLASH_MS);
      setTimeout(renderLiveBar, FLASH_MS + 60);
    }
    last.set(o._key, o.status);
  }
  primed = true;
  renderLiveBar();
}

/** Signed out (or another account): forget everything. */
export function resetLive() { last.clear(); flash.clear(); drawn.clear(); primed = false; renderLiveBar(); }

/** True when the bar is on screen (not under a sheet or the search screen), so a status toast would repeat it. */
export function liveVisible() {
  const bar = $('#liveBar'), b = document.body.classList;
  return !!bar && !bar.hidden && !b.contains('no-scroll') && !b.contains('searching');
}

function shown() {
  const now = Date.now();
  for (const [k, until] of flash) if (until <= now) flash.delete(k);
  return S.orders.filter(o => ACTIVE.includes(o.status) || flash.has(o._key))
    .sort((a, b) => startMs(a) - startMs(b));
}
const startMs = (o) => Number(o.timeline?.placed) || Number(o.createdAtMs) || Date.parse(o.createdAt) || 0;

/** Minutes until the promised delivery time, or null when there is no live estimate (scheduled, waiting). */
export function minutesLeft(o) {
  if (!['placed', 'accepted', 'packing', 'packed', 'out_for_delivery'].includes(o.status)) return null;
  if (o.customer?.scheduledSlot && ['placed', 'accepted'].includes(o.status)) return null;
  const start = startMs(o) || Date.now();
  return Math.ceil((start + (Number(S.settings.etaMinutes) || 30) * 60000 - Date.now()) / 60000);
}

/** Title for an order's current step, e.g. "Order is being packed". */
export function stepTitle(o) {
  if (o.status === 'out_for_delivery' && o.arrivedAt) return t('lb_arrived');
  return t('lb_' + o.status);
}

/** "Arriving in 12 mins" from the store's delivery time; "Arriving soon" once that has passed. */
export function etaText(o) {
  const st = o.status;
  if (st === 'delivered') return t('lbDeliveredSub');
  if (ENDED.includes(st)) return t('lbCancelledSub');
  if (st === 'pending_confirmation') return t('lbWaiting');
  if (st === 'out_for_delivery' && o.arrivedAt) return t('lbShareCode');
  if (o.customer?.scheduledSlot && ['placed', 'accepted'].includes(st)) return t('lbScheduled', o.customer.scheduledSlot);
  const left = minutesLeft(o);
  return left > 0 ? t('lbArriving', left) : t('lbSoon');
}

function card(o, i, n) {
  const st = o.status;
  const done = st === 'delivered', ended = ENDED.includes(st);
  return `<div class="lb-card ${done ? 'is-done' : ended ? 'is-end' : ''}" role="button" tabindex="0" data-act="track" data-key="${esc(o._key)}" aria-label="${esc(`${stepTitle(o)}. ${etaText(o)}. ${t('lbTrack')}`)}"${n > 1 ? ` aria-roledescription="slide" data-i="${i}"` : ''}>
    <span class="lb-ic s-${esc(st)}${done || ended ? '' : ' live'}" aria-hidden="true">${icon(STEP_ICON[st] || 'package', { size: 20, stroke: 2.2 })}</span>
    <span class="lb-txt"><b>${esc(stepTitle(o))}</b><span class="num">${esc(etaText(o))}</span></span>
    ${done || ended ? '' : `<span class="lb-go" aria-hidden="true">${esc(t('lbTrack'))}${icon('right', { size: 15, stroke: 2.6 })}</span>`}
    <span class="lb-prog" aria-hidden="true"><i style="width:${STEP_PCT[st] || 10}%"></i></span>
  </div>`;
}

export function renderLiveBar() {
  const bar = $('#liveBar');
  if (!bar) return;
  const list = S.user ? shown() : [];
  const on = list.length > 0;
  document.body.classList.toggle('has-livebar', on);
  if (!on) { bar.hidden = true; bar.innerHTML = ''; sig = ''; stopTimer(); return; }
  // Same orders in the same steps: only the minutes change, so leave the cards (and any swipe) alone.
  const nextSig = `${S.lang}|${list.map(o => `${o._key}:${o.status}:${o.arrivedAt ? 1 : 0}`).join(',')}`;
  if (nextSig === sig && !bar.hidden) {
    for (const o of list) {
      const c = bar.querySelector(`.lb-card[data-key="${CSS.escape(o._key)}"]`);
      if (!c) continue;
      c.querySelector('.lb-txt .num').textContent = etaText(o);
      c.setAttribute('aria-label', `${stepTitle(o)}. ${etaText(o)}. ${t('lbTrack')}`);
    }
    return;
  }
  sig = nextSig;
  const multi = list.length > 1;
  // An order whose step just changed comes into view, so the customer sees what changed.
  const changed = list.findIndex(o => drawn.has(o._key) && drawn.get(o._key) !== step(o));
  if (changed >= 0) slide = changed;
  slide = Math.max(0, Math.min(slide, list.length - 1));
  const wasHidden = bar.hidden;
  bar.hidden = false;
  bar.innerHTML = `${multi ? `<div class="lb-head"><span>${esc(t('lbMany', list.length))}</span><span class="lb-dots" aria-hidden="true">${list.map((_, i) => `<i class="${i === slide ? 'on' : ''}"></i>`).join('')}</span></div>` : ''}
    <div class="lb-track"${multi ? ` role="group" aria-roledescription="carousel" aria-label="${esc(t('lbMany', list.length))}"` : ''}>${list.map((o, i) => card(o, i, list.length)).join('')}</div>`;
  if (wasHidden) { bar.classList.remove('pop-in'); void bar.offsetWidth; bar.classList.add('pop-in'); }
  else for (const o of list) if (drawn.has(o._key) && drawn.get(o._key) !== step(o)) bar.querySelector(`.lb-card[data-key="${CSS.escape(o._key)}"]`)?.classList.add('bump');
  drawn.clear(); for (const o of list) drawn.set(o._key, step(o));
  document.body.style.setProperty('--lb-h', `${bar.offsetHeight}px`);
  const track = bar.querySelector('.lb-track');
  if (multi) {
    track.scrollLeft = slide * track.clientWidth;
    track.onscroll = () => {
      const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      if (i === slide) return;
      slide = i;
      bar.querySelectorAll('.lb-dots i').forEach((d, j) => d.classList.toggle('on', j === i));
    };
  }
  startTimer();
}

// The minutes left change even when no order does.
function startTimer() {
  if (timer) return;
  timer = setInterval(() => { if (!document.hidden) renderLiveBar(); }, 20000);
}
function stopTimer() { clearInterval(timer); timer = null; }
