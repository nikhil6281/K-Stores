// Categories (side bar + product grid with filters and sort) and search (instant, recent, trending).
import { esc, sheet, debounce } from '../shared/core.js';
import { push, ref, db } from '../shared/firebase.js';
import { icon } from '../shared/icons.js';
import { emptyState } from '../shared/ui.js';
import { S, t, cName, waLink, selectedSize, pct } from './state.js';
import { cardHtml } from './product.js';
import { search } from './search.js';

/* ---------------- Filters and sort ---------------- */
const PRICE_BANDS = { u50: [0, 50], '50-100': [50, 100], '100-200': [100, 200], o200: [200, Infinity] };
const priceOf = (p) => { const v = selectedSize(p); return v ? v.price : p.price; };
const offOf = (p) => { const v = selectedSize(p); return v ? pct(v.price, v.mrp) : pct(p.price, p.mrp); };

export function applyFilters(list, { keepOrder = false } = {}) {
  const f = S.filters;
  let out = list;
  if (f.stock) out = out.filter(p => p.inStock);
  if (f.price && PRICE_BANDS[f.price]) { const [lo, hi] = PRICE_BANDS[f.price]; out = out.filter(p => priceOf(p) >= lo && priceOf(p) < hi); }
  if (f.disc) out = out.filter(p => offOf(p) >= f.disc);
  const cmp = {
    low: (a, b) => priceOf(a) - priceOf(b),
    high: (a, b) => priceOf(b) - priceOf(a),
    disc: (a, b) => offOf(b) - offOf(a),
    name: (a, b) => a.name.localeCompare(b.name)
  }[f.sort];
  if (cmp) out = [...out].sort((a, b) => (b.inStock - a.inStock) || cmp(a, b));
  else if (!keepOrder) out = [...out].sort((a, b) => (b.inStock - a.inStock));
  return out;
}
const activeCount = () => (S.filters.sort !== 'rel') + !!S.filters.price + !!S.filters.disc + !!S.filters.stock;

function filterBar() {
  const f = S.filters;
  const chip = (act, label, on, ic) => `<button class="fchip ${on ? 'on' : ''}" data-act="${act}" aria-pressed="${on}">${ic ? icon(ic, { size: 15 }) : ''}<span>${esc(label)}</span>${act === 'f-sort' || act === 'f-price' ? icon('down', { size: 14 }) : ''}</button>`;
  const sortLbl = f.sort === 'rel' ? t('sort') : t('sort_' + f.sort);
  const priceLbl = f.price ? t('price_' + f.price) : t('price');
  return `<div class="fbar" role="toolbar" aria-label="${esc(t('filters'))}">
    ${chip('f-sort', sortLbl, f.sort !== 'rel', 'sort')}
    ${chip('f-price', priceLbl, !!f.price)}
    ${chip('f-disc', t('discAbove', 10), f.disc === 10)}
    ${chip('f-disc20', t('discAbove', 20), f.disc === 20)}
    ${chip('f-stock', t('inStockOnly'), f.stock)}
    ${activeCount() ? `<button class="fchip fchip-clear" data-act="f-clear">${icon('x', { size: 14 })}<span>${esc(t('clear'))}</span></button>` : ''}
  </div>`;
}
function pickSheet(title, options, current, onPick) {
  const s = sheet({ title, body: `<div class="opt-list" role="radiogroup">${options.map(([v, l]) => `<button class="opt ${v === current ? 'on' : ''}" role="radio" aria-checked="${v === current}" data-v="${esc(v)}"><span>${esc(l)}</span>${v === current ? icon('check', { size: 18, stroke: 2.6 }) : ''}</button>`).join('')}</div>` });
  s.body.addEventListener('click', (e) => { const b = e.target.closest('.opt'); if (!b) return; onPick(b.dataset.v); s.close(); });
}
/** Handles filter chip taps. Returns true when the action was a filter action. */
export function filterAction(act, rerender) {
  const f = S.filters;
  switch (act) {
    case 'f-sort': pickSheet(t('sortBy'), [['rel', t('sort_rel')], ['low', t('sort_low')], ['high', t('sort_high')], ['disc', t('sort_disc')], ['name', t('sort_name')]], f.sort, (v) => { f.sort = v; rerender(); }); return true;
    case 'f-price': pickSheet(t('price'), [['', t('anyPrice')], ...Object.keys(PRICE_BANDS).map(k => [k, t('price_' + k)])], f.price, (v) => { f.price = v; rerender(); }); return true;
    case 'f-disc': f.disc = f.disc === 10 ? 0 : 10; rerender(); return true;
    case 'f-disc20': f.disc = f.disc === 20 ? 0 : 20; rerender(); return true;
    case 'f-stock': f.stock = !f.stock; rerender(); return true;
    case 'f-clear': S.filters = { sort: 'rel', price: '', disc: 0, stock: false }; rerender(); return true;
  }
  return false;
}

/* ---------------- Categories ---------------- */
const childrenOf = (id) => Object.values(S.categories).filter(c => c.parentId === id && S.list.some(p => p.categoryId === c.id)).sort((a, b) => a.order - b.order);
function catThumb(c) {
  if (c.image) return `<img src="${esc(c.image)}" alt="" data-ph="${esc(c.icon || '🛒')}" data-ph-cls="ce" loading="lazy" decoding="async">`;
  return `<span aria-hidden="true">${esc(c.icon)}</span>`;
}
export function catsView() {
  if (!S.cats.length) return `<div class="catview"><nav class="cat-side">${Array.from({ length: 7 }, () => '<div class="cs-skel"><div class="skel skel-avatar"></div><div class="skel skel-line w70"></div></div>').join('')}</nav><div class="cat-main"><div class="pgrid">${Array.from({ length: 6 }, () => '<div class="pcard pcard-skel"><div class="skel skel-img"></div><div class="skel skel-line w70"></div><div class="skel skel-line w40"></div></div>').join('')}</div></div></div>`;
  // S.catId may be a top-level category or one of its sub-categories.
  const sel = S.categories[S.catId] ? S.categories[S.catId] : S.cats[0];
  const top = sel.parentId && S.categories[sel.parentId] ? S.categories[sel.parentId] : sel;
  const subs = childrenOf(top.id);
  const ids = sel === top ? new Set([top.id, ...subs.map(c => c.id)]) : new Set([sel.id]);
  const all = S.list.filter(p => ids.has(p.categoryId));
  const ps = applyFilters(all, { keepOrder: true });
  return `<div class="catview">
    <nav class="cat-side" aria-label="${esc(t('categories'))}">${S.cats.map(c => `<button class="${c.id === top.id ? 'on' : ''}" data-act="cat" data-id="${esc(c.id)}" ${c.id === top.id ? 'aria-current="true"' : ''}><span class="cs-ic">${catThumb(c)}</span><span class="cs-nm">${esc(cName(c))}</span></button>`).join('')}</nav>
    <div class="cat-main">
      <div class="cat-title"><h1>${esc(cName(top))}</h1><span class="muted small num">${ps.length} ${esc(t('items'))}</span></div>
      ${subs.length ? `<div class="sub-chips">${[top, ...subs].map(c => `<button class="schip ${c.id === sel.id ? 'on' : ''}" data-act="cat" data-id="${esc(c.id)}">${esc(c === top ? t('all') : cName(c))}</button>`).join('')}</div>` : ''}
      ${filterBar()}
      ${ps.length ? `<div class="pgrid">${ps.map(p => cardHtml(p)).join('')}</div>` : emptyState({ icon: 'filter', title: t('noMatch'), text: t('noMatchSub'), action: `<button class="btn btn-soft" data-act="f-clear">${esc(t('clearFilters'))}</button>` })}
    </div></div>`;
}

/* ---------------- Search ---------------- */
const RECENT_KEY = 'ss_recent_q';
export function recentSearches() { try { const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(0, 8) : []; } catch { return []; } }
export function rememberSearch(q) {
  q = String(q || '').trim().slice(0, 40);
  if (q.length < 2) return;
  const a = [q, ...recentSearches().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(a)); } catch { /* full */ }
}
export const rememberLater = debounce((q) => { if (S.query === q && search(S.index, q).length) rememberSearch(q); }, 1800);
function trending() {
  const set = Array.isArray(S.settings.trendingSearches) ? S.settings.trendingSearches.filter(Boolean) : [];
  if (set.length) return set.slice(0, 10);
  const best = S.list.filter(p => p.bestseller && p.inStock);
  return (best.length ? best : S.list.filter(p => p.inStock)).slice(0, 8).map(p => (S.lang === 'te' && p.nameTe) || p.name);
}
const missesSent = new Set();
const recordMiss = debounce((q) => {
  if (missesSent.has(q) || q.length < 3) return;
  missesSent.add(q);
  push(ref(db, 'searchMisses'), { term: q.slice(0, 60), timestamp: Date.now() }).catch(() => {});
}, 1500);

/** Shown when the search box is focused but empty. */
export function searchHome() {
  const rec = recentSearches();
  const tr = trending();
  return `<div class="search-home">
    ${rec.length ? `<section class="section"><div class="section-head"><h2>${esc(t('recentSearches'))}</h2><button class="see-all" data-act="clear-recent">${esc(t('clear'))}</button></div><div class="q-chips">${rec.map(q => `<button class="qchip" data-act="q" data-q="${esc(q)}">${icon('history', { size: 15 })}<span>${esc(q)}</span></button>`).join('')}</div></section>` : ''}
    ${tr.length ? `<section class="section"><div class="section-head"><h2>${esc(t('trending'))}</h2></div><div class="q-chips">${tr.map(q => `<button class="qchip" data-act="q" data-q="${esc(q)}">${icon('trend', { size: 15 })}<span>${esc(q)}</span></button>`).join('')}</div></section>` : ''}
    <section class="section"><div class="section-head"><h2>${esc(t('shopByCat'))}</h2></div><div class="q-chips">${S.cats.map(c => `<button class="qchip" data-act="cat" data-id="${esc(c.id)}"><span aria-hidden="true">${esc(c.icon)}</span><span>${esc(cName(c))}</span></button>`).join('')}</div></section>
  </div>`;
}

export function searchView() {
  const q = S.query;
  const res = applyFilters(search(S.index, q), { keepOrder: true });
  if (!res.length && !activeCount()) {
    recordMiss(q.trim().toLowerCase());
    return emptyState({ icon: 'search', title: t('noResults', q), text: t('noResultsSub'), action: `<a class="btn btn-soft" target="_blank" rel="noopener" href="${esc(waLink(`Hi Sri Sai, do you have "${q}"?`))}">${icon('chat', { size: 18 })}<span>${esc(t('askWhatsApp'))}</span></a>` }) + `<section class="section"><div class="section-head"><h2>${esc(t('trending'))}</h2></div><div class="q-chips">${trending().map(x => `<button class="qchip" data-act="q" data-q="${esc(x)}">${icon('trend', { size: 15 })}<span>${esc(x)}</span></button>`).join('')}</div></section>`;
  }
  const catHits = S.cats.filter(c => res.some(p => p.categoryId === c.id || S.categories[p.categoryId]?.parentId === c.id)).slice(0, 6);
  return `<section class="section">
    <div class="section-head"><h2 class="sr-h">${esc(t('resultsFor', q))}</h2><span class="muted small num">${res.length}</span></div>
    ${catHits.length > 1 ? `<div class="q-chips mb">${catHits.map(c => `<button class="qchip" data-act="cat" data-id="${esc(c.id)}"><span aria-hidden="true">${esc(c.icon)}</span><span>${esc(cName(c))}</span></button>`).join('')}</div>` : ''}
    ${filterBar()}
    ${res.length ? `<div class="pgrid">${res.map(p => cardHtml(p)).join('')}</div>` : emptyState({ icon: 'filter', title: t('noMatch'), text: t('noMatchSub'), action: `<button class="btn btn-soft" data-act="f-clear">${esc(t('clearFilters'))}</button>` })}
  </section>`;
}
