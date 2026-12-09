// Product cards, size picker, product details, wishlist and "Notify me".
import { db, ref, get, set, remove } from '../shared/firebase.js';
import { api, $$, esc, rupees, toast, sheet } from '../shared/core.js';
import { icon } from '../shared/icons.js';
import { haptic } from '../shared/tactile.js';
import { S, t, pName, app, cartKey, sizes, selectedSize, qtyOf, saveCart, lineInfo, maxQty, pct } from './state.js';

/* ---------------- Images (links, or pictures stored in the database, cached on the phone) ---------------- */
const imgMem = new Map();
function imgCacheGet(id, v) {
  if (imgMem.has(id)) return imgMem.get(id);
  try { const o = JSON.parse(localStorage.getItem('ss_img_' + id) || 'null'); if (o && o.v === v) { imgMem.set(id, o.d); return o.d; } } catch { /* ignore */ }
  return null;
}
function imgCachePut(id, v, d) {
  imgMem.set(id, d);
  try { localStorage.setItem('ss_img_' + id, JSON.stringify({ v, d })); } catch {
    try { Object.keys(localStorage).filter(k => k.startsWith('ss_img_')).slice(0, 15).forEach(k => localStorage.removeItem(k)); localStorage.setItem('ss_img_' + id, JSON.stringify({ v, d })); } catch { /* full */ }
  }
}
const phIcon = (p) => S.categories[p.categoryId]?.icon || '🛒';
const ph = (p) => `<span class="ph" aria-hidden="true">${esc(phIcon(p))}</span>`;

/*
 * A picture that fails to load (a dead or blocked link, a slow network) is hidden and, once none
 * is left in its box, replaced by the icon in its data-ph attribute, never shown as a broken image.
 * Images opt in with data-ph (empty = just hide); data-ph-cls sets the placeholder's class.
 */
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !('ph' in img.dataset) || img.dataset.failed) return;
  img.dataset.failed = '1';
  img.hidden = true;
  const box = img.parentElement;
  if (!img.dataset.ph || !box || box.querySelector('img:not([hidden]), .ph, .ce')) return;
  box.insertAdjacentHTML('beforeend', `<span class="${esc(img.dataset.phCls || 'ph')}" aria-hidden="true">${esc(img.dataset.ph)}</span>`);
}, true);

export function productVisual(p, { eager = false } = {}) {
  const alt = esc(pName(p));
  if (p.image) return `<img src="${esc(p.image)}" alt="${alt}" data-ph="${esc(phIcon(p))}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" width="160" height="160">`;
  if (p.hasImage) {
    const c = imgCacheGet(p.id, p.imageVersion);
    if (c) return `<img src="${esc(c)}" alt="${alt}" decoding="async" width="160" height="160">`;
    return `<img data-lazy-img="${esc(p.id)}" alt="${alt}" hidden width="160" height="160">${ph(p)}`;
  }
  return ph(p);
}
/** Any picture we can show for a product, for category tiles (or ''). */
export function productImageSrc(p) {
  if (p.image) return p.image;
  if (p.hasImage) return imgCacheGet(p.id, p.imageVersion) || '';
  return '';
}
const pending = new Set();
const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    const img = e.target.querySelector('img[data-lazy-img]');
    if (img) fetchImg(img.dataset.lazyImg);
  }
}, { rootMargin: '300px' }) : null;
export function hydrateImages(root = document) {
  $$('img[data-lazy-img]', root).forEach((img) => { if (io) io.observe(img.parentElement); else fetchImg(img.dataset.lazyImg); });
}
async function fetchImg(id) {
  if (!id || pending.has(id)) return;
  const p = S.products[id];
  if (!p) return;
  pending.add(id);
  try {
    const d = (await get(ref(db, 'productImages/' + id))).val();
    if (typeof d === 'string' && d.startsWith('data:image/')) {
      imgCachePut(id, p.imageVersion, d);
      $$(`img[data-lazy-img="${CSS.escape(id)}"]`).forEach((img) => { img.src = d; img.hidden = false; img.removeAttribute('data-lazy-img'); if (img.nextElementSibling?.classList.contains('ph')) img.nextElementSibling.remove(); });
    }
  } catch { /* keep the placeholder */ } finally { pending.delete(id); }
}

/* ---------------- Card ---------------- */
function stepper(k, q, label) {
  return `<div class="stepper" role="group" aria-label="${esc(t('qtyOf', label))}"><button data-act="dec" data-k="${esc(k)}" aria-label="${esc(t('removeOne'))}">${icon('minus', { size: 16, stroke: 2.6 })}</button><span class="num" aria-live="polite">${q}</span><button data-act="inc" data-k="${esc(k)}" aria-label="${esc(t('addOne'))}">${icon('plus', { size: 16, stroke: 2.6 })}</button></div>`;
}
/** The ADD button / stepper / Notify me control for a product card. */
export function controlHtml(p) {
  if (!p.inStock) {
    const on = !!S.alerts[p.id];
    return `<button class="notify-btn ${on ? 'on' : ''}" data-act="notify" data-id="${esc(p.id)}" aria-pressed="${on}">${icon(on ? 'bellRing' : 'bell', { size: 15 })}<span>${esc(on ? t('notifySet') : t('notifyMe'))}</span></button>`;
  }
  const vs = sizes(p);
  if (vs.length > 1) {
    const v = selectedSize(p);
    const k = cartKey(p.id, v.id);
    const q = qtyOf(k);
    if (q && v.inStock) return stepper(k, q, pName(p));
    return `<button class="add-btn" data-act="add" data-id="${esc(p.id)}" aria-label="${esc(t('addName', pName(p)))}">${esc(t('add'))}<small>${esc(t('options', vs.length))}</small></button>`;
  }
  const k = cartKey(p.id, vs[0]?.id);
  const q = qtyOf(k);
  if (q) return stepper(k, q, pName(p));
  return `<button class="add-btn" data-act="inc" data-k="${esc(k)}" aria-label="${esc(t('addName', pName(p)))}">${esc(t('add'))}</button>`;
}

function priceBlock(p) {
  const v = selectedSize(p);
  const price = v ? v.price : p.price, mrp = v ? v.mrp : p.mrp;
  return `<div class="pr"><span class="price num">${rupees(price)}</span>${mrp > price ? `<s class="mrp num">${rupees(mrp)}</s>` : ''}</div>`;
}
function unitBlock(p) {
  const vs = sizes(p);
  if (vs.length > 1) { const v = selectedSize(p); return `<button class="unit-pick" data-act="sizes" data-id="${esc(p.id)}" aria-haspopup="dialog">${esc(v.label)}${icon('down', { size: 14, stroke: 2.4 })}</button>`; }
  return `<div class="unit">${esc(vs[0]?.label || p.unit)}</div>`;
}

export function cardHtml(p, opts = {}) {
  const v = selectedSize(p);
  const price = v ? v.price : p.price, mrp = v ? v.mrp : p.mrp;
  const off = pct(price, mrp);
  const left = v ? v.left : p.left;
  const deal = v ? v.dealEndsAt : p.dealEndsAt;
  const fav = !!S.wishlist[p.id];
  return `<article class="pcard ${p.inStock ? '' : 'oos'}" data-pid="${esc(p.id)}">
    <div class="pimg" data-act="product" data-id="${esc(p.id)}" role="button" tabindex="0" aria-label="${esc(pName(p))}">
      ${productVisual(p, opts)}
      ${off >= 3 ? `<span class="off-tag num">${off}%<br>${esc(t('off'))}</span>` : ''}
      ${!p.inStock ? `<span class="oos-tag">${esc(t('outOfStock'))}</span>` : left ? `<span class="left-tag">${esc(t('onlyLeft', left))}</span>` : ''}
    </div>
    <button class="fav ${fav ? 'on' : ''}" data-act="fav" data-id="${esc(p.id)}" aria-pressed="${fav}" aria-label="${esc(fav ? t('favRemove') : t('favAdd'))}">${icon('heart', { size: 16, stroke: 2.2 })}</button>
    ${deal ? `<div class="deal-chip">${icon('timer', { size: 12, stroke: 2.4 })}${esc(t('deal'))}</div>` : ''}
    <div class="nm" data-act="product" data-id="${esc(p.id)}">${esc(pName(p))}</div>
    ${unitBlock(p)}
    <div class="foot">${priceBlock(p)}<div class="ctl">${controlHtml(p)}</div></div>
  </article>`;
}

/** Re-draws every on-screen control, price and size label of one product (no full re-render). */
export function refreshProduct(id) {
  const p = S.products[id];
  if (!p) return;
  $$(`[data-pid="${CSS.escape(id)}"]`).forEach((card) => {
    const ctl = card.querySelector('.ctl'); if (ctl) ctl.innerHTML = controlHtml(p);
    const pr = card.querySelector('.pr'); if (pr) pr.outerHTML = priceBlock(p);
    const u = card.querySelector('.unit-pick'); if (u) u.outerHTML = unitBlock(p);
  });
  $$(`[data-size-of="${CSS.escape(id)}"]`).forEach((row) => { row.innerHTML = sizeRowControl(p, row.dataset.vid); });
}

/* ---------------- Quantity changes ---------------- */
export function setQty(k, q) {
  const info = lineInfo(k);
  q = Math.max(0, Math.min(maxQty(info), q | 0));
  if (q > 0 && !info.ok) { toast(t('outOfStock'), 'warn'); return; }
  if (q > 0 && q === qtyOf(k) && info.left) toast(t('onlyLeft', info.left), 'warn', 2200);
  if (q === 0) S.cart.delete(k); else S.cart.set(k, q);
  saveCart();
  if (info.vid) S.sel[info.id] = info.vid;
  refreshProduct(info.id);
  app.onCartChange();
}

/* ---------------- Size picker ---------------- */
function sizeRowControl(p, vid) {
  const v = sizes(p).find(x => x.id === vid);
  if (!v || !v.inStock || !p.inStock) return `<span class="muted small">${esc(t('outOfStock'))}</span>`;
  const k = cartKey(p.id, vid);
  const q = qtyOf(k);
  return q ? stepper(k, q, `${pName(p)} ${v.label}`) : `<button class="add-btn" data-act="inc" data-k="${esc(k)}">${esc(t('add'))}</button>`;
}
function sizeList(p) {
  return `<div class="size-list">${sizes(p).map(v => {
    const off = pct(v.price, v.mrp);
    return `<div class="size-row ${v.inStock ? '' : 'na'}"><div class="grow"><div class="strong">${esc(v.label)}</div><div class="small"><b class="num">${rupees(v.price)}</b> ${v.mrp > v.price ? `<s class="muted num">${rupees(v.mrp)}</s> <span class="save-txt">${off}% ${esc(t('off'))}</span>` : ''}${v.left ? ` · <span class="left-txt">${esc(t('onlyLeft', v.left))}</span>` : ''}</div></div><div data-size-of="${esc(p.id)}" data-vid="${esc(v.id)}">${sizeRowControl(p, v.id)}</div></div>`;
  }).join('')}</div>`;
}
export function openSizes(id) {
  const p = S.products[id];
  if (!p) return;
  haptic('light');
  sheet({ title: pName(p), body: `<div class="size-head"><div class="thumb">${productVisual(p)}</div><p class="small muted">${esc(t('chooseSize'))}</p></div>${sizeList(p)}<button class="btn btn-primary btn-block mt-l" data-act="close-sheet">${esc(t('done'))}</button>` });
  hydrateImages(document.querySelector('.sheet-backdrop:last-of-type'));
}

/* ---------------- Product details ---------------- */
export function openProduct(id) {
  const p = S.products[id];
  if (!p) return;
  const v = selectedSize(p);
  const price = v ? v.price : p.price, mrp = v ? v.mrp : p.mrp;
  const similar = S.list.filter(x => x.id !== p.id && x.categoryId === p.categoryId && x.inStock).slice(0, 10);
  const alt = S.lang === 'te' ? p.name : p.nameTe;
  const s = sheet({ title: '', wide: true, body: `<div class="pd" data-pid="${esc(p.id)}">
      <div class="pd-img">${productVisual(p, { eager: true })}${pct(price, mrp) >= 3 ? `<span class="off-tag num">${pct(price, mrp)}%<br>${esc(t('off'))}</span>` : ''}</div>
      <div class="pd-body">
        <h2 class="pd-name">${esc(pName(p))}</h2>${alt ? `<div class="muted small">${esc(alt)}</div>` : ''}
        ${sizes(p).length ? `<div class="small muted mt">${esc(t('chooseSize'))}</div>${sizeList(p)}` : `<div class="unit mt-s">${esc(p.unit)}</div><div class="foot mt">${priceBlock(p)}<div class="ctl">${controlHtml(p)}</div></div>${p.left ? `<div class="left-txt small mt-s">${esc(t('onlyLeft', p.left))}</div>` : ''}`}
        ${p.description ? `<p class="pd-desc">${esc(p.description)}</p>` : ''}
        <ul class="pd-points"><li>${icon('cash', { size: 16 })}${esc(t('payOnDelivery'))} · Cash / UPI</li><li>${icon('zap', { size: 16 })}${esc(t('etaShort', S.settings.etaMinutes))}</li></ul>
      </div></div>
    ${similar.length ? `<section class="section"><div class="section-head"><h3>${esc(t('similar'))}</h3></div><div class="rail">${similar.map(x => cardHtml(x)).join('')}</div></section>` : ''}` });
  hydrateImages(s.el);
}

/* ---------------- Wishlist and Notify me ---------------- */
export async function toggleFav(id, btn) {
  if (!S.user) { app.login(() => toggleFav(id)); return; }
  const on = !S.wishlist[id];
  haptic(on ? 'medium' : 'light');
  if (on) S.wishlist[id] = Date.now(); else delete S.wishlist[id];
  $$(`.fav[data-id="${CSS.escape(id)}"]`).forEach(b => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? t('favRemove') : t('favAdd')); });
  if (btn && on) { btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop'); }
  try {
    if (on) await set(ref(db, `users/${S.user.uid}/wishlist/${id}`), Date.now()); else await remove(ref(db, `users/${S.user.uid}/wishlist/${id}`));
    toast(on ? t('savedToList') : t('removedFromList'), on ? 'ok' : 'info', 1800);
  } catch (e) { toast(e.message, 'error'); }
}
export async function toggleNotify(id) {
  if (!S.user) { app.login(() => toggleNotify(id)); return; }
  const on = !S.alerts[id];
  if (on) S.alerts[id] = Date.now(); else delete S.alerts[id];
  refreshProduct(id);
  try {
    await api('/api/notify-me', { body: { productId: id, on } });
    toast(on ? t('notifyOk') : t('notifyOff'), 'ok', 2600);
    if (on) app.suggestPush?.();
  } catch (e) { if (on) delete S.alerts[id]; else S.alerts[id] = Date.now(); refreshProduct(id); toast(e.message, 'error'); }
}
