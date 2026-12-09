// Cart sheet and checkout: lines, free-delivery progress, coupons, tip, delivery instructions,
// address, payment preference (cash / UPI at the door), bill details and placing the order.
// Every amount is checked again by the server (worker/src/lib/pricing.js); the server's numbers win.
import { NATIVE } from '../shared/firebase.js';
import { nativePermission } from '../shared/native-app.js';
import { api, ApiFailure, $, esc, rupees, toast, sheet, busy, debounce, newRequestId, closeTopSheet } from '../shared/core.js';
import { icon } from '../shared/icons.js';
import { emptyState, skel } from '../shared/ui.js';
import { haptic, btnSuccess } from '../shared/tactile.js';
import { S, t, pName, app, splitKey, cartTotals, saveCart, storeOpen, nextOpenLabel, r2, fetchCatalog } from './state.js';
import { productVisual, hydrateImages, refreshProduct } from './product.js';

/* ---------------- Checkout choices (kept for this browser session) ---------------- */
const ss = sessionStorage;
export const C = {
  coupon: null, // server-checked coupon { code, type, percent, maxDiscount, discount, freeDelivery, description }
  couponCode: ss.getItem('ss_coupon') || '',
  tip: Number(ss.getItem('ss_tip') || 0),
  instr: new Set(JSON.parse(ss.getItem('ss_instr') || '[]')),
  pay: localStorage.getItem('ss_pay') === 'upi' ? 'upi' : 'cash'
};
const INSTR = ['bell', 'door', 'call', 'pets'];
const INSTR_EN = { bell: "Don't ring the bell", door: 'Leave at the door', call: 'Call when you arrive', pets: 'Pets at home' };

/** Coupon amount for the current items total (same rounding as the server). */
function couponNow(subtotal) {
  const c = C.coupon;
  if (!c) return null;
  if (c.type === 'percent') {
    let d = r2(subtotal * Math.min(90, Math.max(0, Number(c.percent) || 0)) / 100);
    if (c.maxDiscount) d = Math.min(d, r2(c.maxDiscount));
    return { ...c, discount: d };
  }
  if (c.type === 'flat') return { ...c, discount: Math.min(c.flat ?? c.discount, subtotal) };
  return c;
}
export function totals() {
  const base = cartTotals({ tip: C.tip });
  return cartTotals({ coupon: couponNow(base.subtotal), tip: C.tip });
}
const itemsBody = () => cartTotals().lines.filter(l => l.ok).map(l => { const [id, vid] = splitKey(l.k); return { id, ...(vid ? { variantId: vid } : {}), quantity: l.qty }; });

/* ---------------- Server quote: re-checks the coupon when the cart changes ---------------- */
let quoteSeq = 0;
async function requote({ code = C.couponCode, announce = false } = {}) {
  const items = itemsBody();
  if (!code) { C.coupon = null; return; }
  if (!items.length) return;
  const seq = ++quoteSeq;
  try {
    const r = await api('/api/cart/quote', { body: { items, couponCode: code, tip: C.tip } });
    if (seq !== quoteSeq) return;
    if (r.couponError) {
      C.coupon = null;
      if (announce) toast(r.couponError.message, 'warn', 5000);
      else if (C.couponCode) toast(r.couponError.message, 'warn', 5000);
      setCouponCode('');
      return r.couponError;
    }
    C.coupon = { ...r.coupon, flat: r.coupon.type === 'flat' ? Number(r.coupon.discount) : undefined };
    // A flat coupon worth more than the current total is capped; keep the full value for later.
    if (r.coupon.type === 'flat') { const full = (couponList || []).find(x => x.code === r.coupon.code); if (full) C.coupon.flat = Number(full.value); }
    setCouponCode(r.coupon.code);
    if (announce) { haptic('success'); toast(t('couponApplied', r.coupon.code, couponSaveText()), 'ok', 3500); }
  } catch (e) {
    if (seq !== quoteSeq) return;
    if (announce) toast(e.message, 'error', 5000);
  } finally { if (seq === quoteSeq) renderCart(); }
}
const requoteSoon = debounce(() => { if (C.couponCode) requote(); }, 500);
function setCouponCode(code) { C.couponCode = code; if (code) ss.setItem('ss_coupon', code); else ss.removeItem('ss_coupon'); }
function couponSaveText() {
  const tt = totals();
  if (C.coupon?.freeDelivery) return t('freeDeliveryShort');
  return rupees(tt.discount);
}

/* ---------------- Sheet ---------------- */
let cartSheet = null;
export const cartOpen = () => !!cartSheet;
export function openCart() {
  if (cartSheet) return;
  haptic('light');
  cartSheet = sheet({ title: t('yourCart'), wide: true, body: '<div id="cartBody"></div>', onClose: () => { cartSheet = null; document.body.classList.remove('cart-open'); app.renderNav(); app.renderCartBar(); } });
  cartSheet.el.classList.add('sheet-full');
  document.body.classList.add('cart-open');
  renderCart();
  app.renderCartBar();
  if (C.couponCode && !C.coupon) requote();
}
/** Called after every cart change. */
export function onCartChanged() {
  if (cartSheet) renderCart();
  requoteSoon();
}

const tagLabel = (tag) => (tag === 'work' ? t('workTag') : tag === 'other' ? t('otherTag') : t('homeTag'));
export function currentAddr() {
  if (!S.user || !S.addresses.length) return null;
  return S.addresses.find(a => a.id === S.addrId) || S.addresses.find(a => a.isDefault) || S.addresses[0];
}

function lineHtml(l) {
  if (!l.p) return `<div class="cline na"><div class="thumb">${icon('package', { size: 22 })}</div><div class="grow"><div class="nm">${esc(t('noLongerSold'))}</div></div><button class="icon-btn" data-act="rm" data-k="${esc(l.k)}" aria-label="${esc(t('remove'))}">${icon('trash', { size: 18 })}</button></div>`;
  const ok = l.ok;
  return `<div class="cline ${ok ? '' : 'na'}" data-pid="${esc(l.p.id)}">
    <div class="thumb">${productVisual(l.p)}</div>
    <div class="grow"><div class="nm">${esc(pName(l.p))}</div><div class="meta">${esc(l.label || l.p.unit || '')}${ok ? '' : ` · <span class="err">${esc(l.vid || !l.p.variants?.length ? t('outOfStock') : t('chooseSizeAgain'))}</span>`}</div>
      ${ok && l.left ? `<div class="left-txt tiny">${esc(t('onlyLeft', l.left))}</div>` : ''}</div>
    <div class="cl-end">${ok ? `<div class="stepper sm" role="group" aria-label="${esc(t('qtyOf', pName(l.p)))}"><button data-act="dec" data-k="${esc(l.k)}" aria-label="${esc(t('removeOne'))}">${icon('minus', { size: 15, stroke: 2.6 })}</button><span class="num">${l.qty}</span><button data-act="inc" data-k="${esc(l.k)}" aria-label="${esc(t('addOne'))}">${icon('plus', { size: 15, stroke: 2.6 })}</button></div>
      <div class="cl-pr num">${l.mrp > l.price ? `<s>${rupees(l.mrp * l.qty)}</s>` : ''}<b>${rupees(l.price * l.qty)}</b></div>` : `<button class="btn btn-ghost btn-sm" data-act="rm" data-k="${esc(l.k)}">${esc(t('remove'))}</button>`}</div>
  </div>`;
}

export function renderCart() {
  const el = cartSheet && cartSheet.body.querySelector('#cartBody');
  if (!el) return;
  const c = totals();
  if (!c.lines.length) {
    el.innerHTML = emptyState({ icon: 'basket', title: t('cartEmpty'), text: t('cartEmptySub'), action: `<button class="btn btn-primary" data-act="close-sheet">${esc(t('startShopping'))}</button>` });
    return;
  }
  const st = S.settings;
  const need = Math.max(0, r2(st.freeDeliveryThreshold - c.subtotal));
  const minNeed = Math.max(0, r2((st.minOrderValue || 0) - c.subtotal));
  const addr = currentAddr();
  const open = storeOpen();
  const feeSaved = c.fee === 0 && c.baseFee > 0 ? c.baseFee : 0;
  const saving = r2(c.mrp - c.subtotal + c.discount + feeSaved);
  const tips = st.tipEnabled !== false ? (st.tipOptions || []).map(Number).filter(x => x > 0).slice(0, 4) : [];
  const blocked = minNeed > 0 || st.acceptingOrders === false || !c.count;
  el.innerHTML = `
    <div class="eta-card">${icon('zap', { size: 22, cls: 'eta-ic' })}<div><b>${open ? esc(t('etaTitle', st.etaMinutes)) : esc(t('scheduledFor', nextOpenLabel()))}</b><span>${esc(t('shipmentOf', c.count))}</span></div></div>
    ${saving > 0 ? `<div class="save-banner">${icon('sparkles', { size: 18 })}<span>${t('savingBanner', `<b class="num">${rupees(saving)}</b>`)}</span></div>` : ''}
    <div class="card cart-card">${c.lines.map(lineHtml).join('')}
      <button class="add-more" data-act="close-sheet">${icon('plus', { size: 16, stroke: 2.4 })}<span>${esc(t('addMoreItems'))}</span></button></div>

    <div class="card fd-card ${need > 0 ? '' : 'done'}">
      ${need > 0 ? `<div class="fd-row">${icon('truck', { size: 20 })}<span>${t('addMoreFreeHtml', `<b class="num">${rupees(Math.ceil(need))}</b>`)}</span></div><div class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="${st.freeDeliveryThreshold}" aria-valuenow="${c.subtotal}"><i style="width:${Math.min(100, c.subtotal / st.freeDeliveryThreshold * 100)}%"></i></div>`
      : `<div class="fd-row">${icon('ok', { size: 20 })}<span>${esc(t('freeUnlocked'))}</span></div>`}
    </div>

    <div class="card">
      ${C.coupon ? `<div class="cp-applied">${icon('badgePercent', { size: 22 })}<div class="grow"><b>${esc(C.coupon.code)}</b> ${esc(t('applied'))}<div class="small save-txt">${esc(t('youSaveWith', couponSaveText()))}</div></div><button class="link-btn" data-act="coupon-remove">${esc(t('removeCoupon'))}</button></div>`
      : `<button class="row-btn" data-act="coupons">${icon('coupon', { size: 22 })}<span class="grow"><b>${esc(t('applyCoupon'))}</b><span class="small muted">${esc(t('viewOffers'))}</span></span>${icon('right', { size: 18 })}</button>`}
    </div>

    ${tips.length ? `<div class="card"><div class="card-title">${esc(t('tipTitle'))}</div><p class="small muted">${esc(t('tipSub'))}</p>
      <div class="chips mt-s" role="radiogroup" aria-label="${esc(t('tipTitle'))}">${[0, ...tips].map(v => `<button class="chip-opt ${C.tip === v ? 'on' : ''}" role="radio" aria-checked="${C.tip === v}" data-act="tip" data-v="${v}">${v ? `<span class="num">${rupees(v)}</span>` : esc(t('noTip'))}</button>`).join('')}</div></div>` : ''}

    <div class="card"><div class="card-title">${esc(t('instructions'))}</div>
      <div class="chips" role="group">${INSTR.map(k => `<button class="chip-opt ${C.instr.has(k) ? 'on' : ''}" aria-pressed="${C.instr.has(k)}" data-act="instr" data-v="${k}">${icon({ bell: 'bell', door: 'home', call: 'phone', pets: 'heart' }[k], { size: 15 })}<span>${esc(t('instr_' + k))}</span></button>`).join('')}</div>
      <label class="field mt-s" style="margin-bottom:0"><span class="sr-only">${esc(t('notes'))}</span><input id="orderNotes" maxlength="140" value="${esc(ss.getItem('ss_notes') || '')}" placeholder="${esc(t('notesPh'))}"></label></div>

    <div class="card bill" id="billCard"><div class="card-title">${esc(t('billDetails'))}</div>
      <div class="bill-row"><span>${icon('receipt', { size: 16 })}${esc(t('itemsTotal'))}</span><span class="num">${c.mrp > c.subtotal ? `<s class="muted">${rupees(c.mrp)}</s> ` : ''}${rupees(c.subtotal)}</span></div>
      ${c.discount > 0 ? `<div class="bill-row good"><span>${icon('badgePercent', { size: 16 })}${esc(t('couponDiscount'))} (${esc(C.coupon.code)})</span><span class="num">−${rupees(c.discount)}</span></div>` : ''}
      <div class="bill-row"><span>${icon('bike', { size: 16 })}${esc(t('deliveryFee'))}</span><span class="num">${c.fee === 0 ? `${c.baseFee ? `<s class="muted">${rupees(c.baseFee)}</s> ` : ''}<b class="free">${esc(t('free'))}</b>` : rupees(c.fee)}</span></div>
      ${c.handling > 0 ? `<div class="bill-row"><span>${icon('package', { size: 16 })}${esc(t('handlingFee'))}</span><span class="num">${rupees(c.handling)}</span></div>` : ''}
      ${c.tip > 0 ? `<div class="bill-row"><span>${icon('heart', { size: 16 })}${esc(t('tipRow'))}</span><span class="num">${rupees(c.tip)}</span></div>` : ''}
      <div class="bill-row total"><span>${esc(t('grandTotal'))}</span><span class="num">${rupees(c.total)}</span></div>
      ${saving > 0 ? `<div class="bill-save">${esc(t('totalSavings'))}<b class="num">${rupees(saving)}</b></div>` : ''}
    </div>

    <div class="card"><div class="card-title">${esc(t('paymentMethod'))}</div>
      <div class="pay-opts" role="radiogroup" aria-label="${esc(t('paymentMethod'))}">
        ${['cash', 'upi'].map(m => `<button class="pay-opt ${C.pay === m ? 'on' : ''}" role="radio" aria-checked="${C.pay === m}" data-act="pay" data-v="${m}">${icon(m === 'cash' ? 'cash' : 'qr', { size: 22 })}<span class="grow"><b>${esc(t(m === 'cash' ? 'payCash' : 'payUpi'))}</b><span class="small muted">${esc(t(m === 'cash' ? 'payCashSub' : 'payUpiSub'))}</span></span><span class="radio" aria-hidden="true"></span></button>`).join('')}
      </div>
      ${C.pay === 'upi' ? `<p class="tiny muted mt-s">${icon('shield', { size: 14 })} ${esc(t('upiNote'))}</p>` : ''}
    </div>

    ${!open && st.acceptingOrders !== false ? `<div class="notice notice-warn">${icon('clock', { size: 18 })} ${esc(t('storeClosed', nextOpenLabel()))}</div>` : ''}
    ${st.acceptingOrders === false ? `<div class="notice notice-danger">${esc(t('notAccepting'))}</div>` : ''}
    ${minNeed > 0 ? `<div class="notice notice-warn">${esc(t('minOrder', st.minOrderValue, Math.ceil(minNeed)))}</div>` : ''}
    <p class="tiny muted center mt-s">${esc(t('cancelPolicy'))}</p>

    <div class="place-bar">
      ${S.user ? `<button class="addr-row" data-act="${addr ? 'pick-addr' : 'new-addr'}">${icon('pin', { size: 20 })}<span class="grow">${addr ? `<b>${esc(t('deliveringToTag', tagLabel(addr.tag)))}</b><span class="small muted ell">${esc(addr.address)}${addr.landmark ? ', ' + esc(addr.landmark) : ''}</span>` : `<b>${esc(t('addAddress'))}</b>`}</span><span class="link-btn">${esc(addr ? t('change') : t('add'))}</span></button>` : ''}
      <button class="btn btn-primary btn-lg btn-block place-btn" id="placeBtn" data-act="place" ${blocked ? 'disabled' : ''}>
        <span class="pb-amt"><b class="num">${rupees(c.total)}</b><span>${esc(t('total'))}</span></span>
        <span class="pb-go">${esc(!S.user ? t('loginToOrder') : !addr ? t('addAddress') : t('placeOrder'))}${icon('right', { size: 18, stroke: 2.6 })}</span>
      </button>
    </div>`;
  el.querySelector('#orderNotes')?.addEventListener('input', (e) => ss.setItem('ss_notes', e.target.value));
  hydrateImages(el);
}

/* ---------------- Cart actions (called from main.js click router) ---------------- */
export function cartAction(act, el) {
  switch (act) {
    case 'rm': { const k = el.dataset.k; S.cart.delete(k); saveCart(); refreshProduct(splitKey(k)[0]); app.onCartChange(); return true; }
    case 'tip': C.tip = Number(el.dataset.v) || 0; ss.setItem('ss_tip', String(C.tip)); haptic('light'); renderCart(); return true;
    case 'instr': { const k = el.dataset.v; if (C.instr.has(k)) C.instr.delete(k); else C.instr.add(k); ss.setItem('ss_instr', JSON.stringify([...C.instr])); haptic('light'); renderCart(); return true; }
    case 'pay': C.pay = el.dataset.v === 'upi' ? 'upi' : 'cash'; localStorage.setItem('ss_pay', C.pay); haptic('light'); renderCart(); return true;
    case 'coupons': openCoupons(); return true;
    case 'coupon-remove': C.coupon = null; setCouponCode(''); haptic('light'); renderCart(); return true;
    case 'place': placeOrder(el); return true;
  }
  return false;
}

/* ---------------- Coupons ---------------- */
let couponList = null;
async function openCoupons() {
  if (!S.user) { app.login(() => openCoupons()); return; }
  const s = sheet({ title: t('coupons'), body: `<form class="cp-form" id="cpForm"><label class="sr-only" for="cpCode">${esc(t('enterCode'))}</label><input id="cpCode" maxlength="20" autocomplete="off" autocapitalize="characters" placeholder="${esc(t('enterCode'))}"><button class="btn btn-primary" type="submit">${esc(t('apply'))}</button></form><div id="cpList">${skel.list(3)}</div>` });
  const form = s.body.querySelector('#cpForm');
  const apply = async (code, btn) => {
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{3,20}$/.test(code)) { toast(t('couponInvalid'), 'warn'); return; }
    await busy(btn, async () => { const err = await requote({ code, announce: true }); if (!err && C.coupon) s.close(); });
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(form.querySelector('#cpCode').value, form.querySelector('button')); });
  const list = s.body.querySelector('#cpList');
  try {
    const r = await api('/api/coupons', { method: 'GET' });
    couponList = r.coupons || [];
  } catch { couponList = couponList || []; }
  const sub = cartTotals().subtotal;
  list.innerHTML = couponList.length ? couponList.map(cp => {
    const short = Math.max(0, r2(cp.minOrder - sub));
    const title = cp.type === 'percent' ? t('cpPercent', cp.value, cp.maxDiscount) : cp.type === 'flat' ? t('cpFlat', cp.value) : t('cpFreeDel');
    const desc = (S.lang === 'te' && cp.descriptionTe) || cp.description;
    return `<div class="cp ${cp.used || short ? 'dim' : ''}"><div class="cp-l">${icon(cp.type === 'free_delivery' ? 'truck' : 'percent', { size: 20 })}</div><div class="grow"><div class="cp-t">${esc(title)}</div><div class="cp-code">${esc(cp.code)}</div>${desc ? `<div class="small muted">${esc(desc)}</div>` : ''}<div class="tiny muted">${cp.minOrder ? esc(t('cpMin', cp.minOrder)) : ''}${cp.expiresAt ? ` · ${esc(t('cpValidTill', new Date(cp.expiresAt).toLocaleDateString(S.lang === 'te' ? 'te-IN' : 'en-IN', { day: 'numeric', month: 'short' })))}` : ''}</div>
      ${cp.used ? `<div class="tiny err">${esc(t('cpUsed'))}</div>` : short ? `<div class="tiny warn-txt">${esc(t('cpAddMore', Math.ceil(short)))}</div>` : ''}</div>
      <button class="btn btn-soft btn-sm" data-code="${esc(cp.code)}" ${cp.used || short ? 'disabled' : ''}>${esc(t('apply'))}</button></div>`;
  }).join('') : emptyState({ icon: 'coupon', title: t('noCoupons'), text: t('noCouponsSub') });
  list.addEventListener('click', (e) => { const b = e.target.closest('[data-code]'); if (b) apply(b.dataset.code, b); });
}

/* ---------------- Place order ---------------- */
export async function placeOrder(btn) {
  if (btn.disabled || btn.classList.contains('is-busy')) return; // no double orders from a double tap
  if (!S.authReady) return;
  if (!S.user) { app.login(() => renderCart()); return; }
  const addr = currentAddr();
  if (!addr) { app.addressForm(null, () => renderCart()); return; }
  const c = totals();
  const items = itemsBody();
  if (!items.length) return;
  let requestId = ss.getItem('ss_req');
  if (!requestId) { requestId = newRequestId(); ss.setItem('ss_req', requestId); }
  const pin = addr.pin || (addr.address.match(/\b(5\d{5})\b/) || [])[1] || '';
  const notes = [...C.instr].map(k => INSTR_EN[k]).concat((($('#orderNotes')?.value) || '').trim()).filter(Boolean).join('. ').slice(0, 200);
  const body = {
    items, expectedTotal: c.total, requestId, paymentMethod: 'cod', payPref: C.pay, source: window.Capacitor ? 'android' : 'web',
    ...(C.coupon ? { couponCode: C.coupon.code } : {}), ...(c.tip ? { tip: c.tip } : {}),
    customer: { name: addr.name, phone: addr.phone, address: addr.address, landmark: addr.landmark || '', pin, tag: addr.tag || 'home', notes, geo: addr.geo || null, scheduledSlot: storeOpen() ? null : nextOpenLabel() }
  };
  await busy(btn, async () => {
    try {
      const r = await api('/api/create-order', { body, timeoutMs: 30000 });
      haptic('success');
      await btnSuccess(btn);
      orderDone(r);
    } catch (e) {
      if (!(e instanceof ApiFailure)) throw e;
      if (e.code === 'PRICE_CHANGED') { ss.removeItem('ss_req'); await fetchCatalog(); if (C.couponCode) await requote(); app.render(); renderCart(); toast(t('priceChanged'), 'warn', 5000); return; }
      if (e.code === 'OUT_OF_STOCK') {
        for (const u of e.data.unavailable || []) {
          const k = u.variantId ? `${u.id}~${u.variantId}` : u.id;
          if (u.available > 0) S.cart.set(k, Math.min(S.cart.get(k) || 1, u.available));
          else S.cart.delete(k);
          refreshProduct(u.id);
        }
        saveCart(); app.onCartChange(); toast(e.message + ' ' + t('cartUpdated'), 'warn', 6000); return;
      }
      if (/^COUPON_/.test(e.code)) { C.coupon = null; setCouponCode(''); renderCart(); toast(e.message, 'warn', 6000); return; }
      if (e.code === 'NETWORK') { toast(e.message + ' ' + t('safeRetry'), 'warn', 7000); return; }
      toast(e.message, 'error', 6000);
    }
  });
}
/** Ask for notifications after an order (never on first load), once, inside the "Order placed" screen. */
function pushAskable() {
  if (NATIVE ? nativePermission() !== 'prompt' : (typeof Notification === 'undefined' || Notification.permission !== 'default' || !('serviceWorker' in navigator))) return false;
  if (localStorage.getItem('ss_push') === '1' || localStorage.getItem('ss_push_asked')) return false;
  localStorage.setItem('ss_push_asked', String(Date.now()));
  return true;
}
function orderDone(r) {
  const askPush = pushAskable();
  S.cart.clear(); saveCart();
  ['ss_req', 'ss_notes', 'ss_coupon', 'ss_tip', 'ss_instr'].forEach(k => ss.removeItem(k));
  C.coupon = null; C.couponCode = ''; C.tip = 0; C.instr.clear();
  closeTopSheet();
  app.render();
  const s = sheet({ title: '', body: `<div class="done-screen">
      <div class="done-check" aria-hidden="true">${icon('check', { size: 44, stroke: 3 })}</div>
      <h2>${esc(t('orderPlaced'))}</h2>
      <p class="muted num">#${esc(r.orderId)} · ${rupees(r.total)}</p>
      <p class="small mt-s">${esc(t('orderPlacedSub'))}</p>
      <div class="pay-note">${icon(C.pay === 'upi' ? 'qr' : 'cash', { size: 22 })}<div><b>${esc(t('payOnDelivery'))}</b><span class="small">${esc(t('payOnDeliverySub'))}</span></div></div>
      ${askPush ? `<div class="push-inline" id="pushInline">${icon('bellRing', { size: 22 })}<div class="grow"><b>${esc(t('pushAskT'))}</b><span class="small muted">${esc(t('pushAskShort'))}</span></div><button class="btn btn-soft btn-sm" id="pushYes">${esc(t('turnOn'))}</button></div>` : ''}
      <button class="btn btn-primary btn-lg btn-block" id="goTrack">${esc(t('track'))}</button>
    </div>` });
  s.body.querySelector('#goTrack').onclick = () => { s.close(); app.track(r.pushKey); };
  s.body.querySelector('#pushYes')?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; const ok = await app.enablePush(); const box = s.body.querySelector('#pushInline'); if (box && ok) box.remove(); });
}
