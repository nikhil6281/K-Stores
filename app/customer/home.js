// Home: offer banners, category grid, Buy again, Deals of the day (with countdown) and product rows.
import { esc, itemsOf } from '../shared/core.js';
import { icon } from '../shared/icons.js';
import { skel, emptyState } from '../shared/ui.js';
import { S, t, cName, cfg, storeOpen, nextOpenLabel } from './state.js';
import { cardHtml, productImageSrc } from './product.js';

const TILE_BG = ['#e9f6ec', '#fff3dc', '#eef1fd', '#fdecef', '#e8f5f4', '#f6efe4', '#eef6e1', '#f3ecfa'];

/** Banners from the admin, or two friendly defaults built from the store's own settings. */
function bannerList() {
  if (S.banners.length) return S.banners;
  const st = S.settings;
  const te = S.lang === 'te';
  return [
    { id: 'd1', theme: 'green', title: te ? 'తాజా కిరాణా, నిమిషాల్లో' : 'Fresh groceries in minutes', subtitle: te ? `${cfg.cityTelugu || 'అనంతపురం'} అంతటా · ${st.etaMinutes} నిమిషాల్లో డెలివరీ` : `Across ${cfg.city || 'Anantapur'} · delivery in about ${st.etaMinutes} mins`, linkType: 'category', linkValue: S.cats[0]?.id || '' },
    { id: 'd2', theme: 'saffron', title: te ? `₹${st.freeDeliveryThreshold} పైన ఉచిత డెలివరీ` : `Free delivery above ₹${st.freeDeliveryThreshold}`, subtitle: te ? 'డెలివరీ సమయంలో నగదు లేదా UPI' : 'Pay on delivery · Cash or UPI', linkType: '', linkValue: '' }
  ];
}
function bannerHtml(b, i) {
  const title = (S.lang === 'te' && b.titleTe) || b.title;
  const sub = (S.lang === 'te' && b.subtitleTe) || b.subtitle;
  const cta = b.linkType === 'coupon' ? `${icon('coupon', { size: 15 })}${esc(b.linkValue)}` : b.linkType ? `${esc(t('shopNow'))}${icon('right', { size: 15, stroke: 2.4 })}` : '';
  return `<button class="bn bn-${esc(b.theme || 'green')}" data-act="banner" data-type="${esc(b.linkType || '')}" data-value="${esc(b.linkValue || '')}" aria-label="${esc(title)}" ${i ? 'tabindex="-1"' : ''}><span class="bn-in">
    ${b.image ? `<img class="bn-img" src="${esc(b.image)}" alt="" data-ph="" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async">` : `<svg class="bn-art" viewBox="0 0 160 120" aria-hidden="true"><circle cx="118" cy="62" r="54" fill="currentColor" opacity=".12"/><path d="M96 84c-10-24 4-50 34-58-4 30-14 50-34 58z" fill="currentColor" opacity=".35"/><path d="M80 96c18-6 34-22 40-46" stroke="currentColor" stroke-width="3" fill="none" opacity=".45" stroke-linecap="round"/><circle cx="140" cy="22" r="6" fill="currentColor" opacity=".3"/></svg>`}
    <span class="bn-txt"><span class="bn-t">${esc(title)}</span>${sub ? `<span class="bn-s">${esc(sub)}</span>` : ''}${cta ? `<span class="bn-cta">${cta}</span>` : ''}</span></span></button>`;
}
function bannersHtml() {
  const list = bannerList();
  return `<section class="banners" aria-roledescription="carousel" aria-label="${esc(t('offers'))}"><div class="bn-track" id="bnTrack">${list.map(bannerHtml).join('')}</div>${list.length > 1 ? `<div class="bn-dots" aria-hidden="true">${list.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}</section>`;
}

/** Picture for a category tile: its own image, else a product photo from it, else its icon. */
function catVisual(c) {
  const fb = `data-ph="${esc(c.icon || '🛒')}" data-ph-cls="ce"`; // shown if the photos fail to load
  if (c.image) return `<img src="${esc(c.image)}" alt="" ${fb} loading="lazy" decoding="async">`;
  const ids = new Set([c.id, ...Object.values(S.categories).filter(x => x.parentId === c.id).map(x => x.id)]);
  const withImg = S.list.filter(p => ids.has(p.categoryId) && productImageSrc(p)).slice(0, 2);
  if (withImg.length) return withImg.map((p, i) => `<img class="ci ci-${i}" src="${esc(productImageSrc(p))}" alt="" ${fb} loading="lazy" decoding="async">`).join('');
  return `<span class="ce" aria-hidden="true">${esc(c.icon)}</span>`;
}
export function catGrid(cats = S.cats) {
  return `<div class="cat-grid">${cats.map((c, i) => `<button class="cat-tile" data-act="cat" data-id="${esc(c.id)}"><span class="cv" style="--tile:${TILE_BG[i % TILE_BG.length]}">${catVisual(c)}</span><span class="cn">${esc(cName(c))}</span></button>`).join('')}</div>`;
}

function buyAgain() {
  const freq = new Map();
  for (const o of S.orders.slice(0, 20)) for (const it of itemsOf(o)) if (it && it.id) freq.set(it.id, (freq.get(it.id) || 0) + 1);
  return Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).map(([id]) => S.products[id]).filter(p => p && p.inStock).slice(0, 14);
}
function deals() {
  return S.list.filter(p => p.inStock && (p.dealEndsAt || (p.variants || []).some(v => v.dealEndsAt)));
}
const dealEnd = (p) => p.dealEndsAt || Math.min(...(p.variants || []).filter(v => v.dealEndsAt).map(v => v.dealEndsAt));

function row(title, list, { id = '', cat = '', sub = '', accent = '' } = {}) {
  if (!list.length) return '';
  return `<section class="section ${accent}" ${id ? `id="${id}"` : ''}><div class="section-head"><div><h2>${title}</h2>${sub ? `<div class="sec-sub">${sub}</div>` : ''}</div>${cat ? `<button class="see-all" data-act="cat" data-id="${esc(cat)}">${esc(t('seeAll'))}${icon('right', { size: 15, stroke: 2.4 })}</button>` : ''}</div><div class="rail">${list.map(p => cardHtml(p)).join('')}</div></section>`;
}
const catMatch = (re) => S.cats.find(c => re.test(`${c.name} ${c.nameTe}`));
const inCats = (ids) => S.list.filter(p => p.inStock && ids.has(p.categoryId));
const withChildren = (c) => new Set([c.id, ...Object.values(S.categories).filter(x => x.parentId === c.id).map(x => x.id)]);

export function homeView() {
  if (!S.list.length) return `<div class="home">${skel.banner()}<section class="section">${skel.tiles(8)}</section><section class="section">${skel.productRow(3)}</section></div>`;
  let html = '<div class="home">';
  if (!storeOpen()) html += `<div class="closed-card">${icon('clock', { size: 22 })}<div><b>${esc(S.settings.acceptingOrders === false ? t('notAcceptingShort') : t('closedNow'))}</b><span>${esc(S.settings.acceptingOrders === false ? t('notAccepting') : t('closedSub', nextOpenLabel()))}</span></div></div>`;
  const ann = S.lang === 'te' ? (S.settings.announcementTe || S.settings.announcement) : S.settings.announcement;
  if (ann) html += `<div class="ann">${icon('megaphone', { size: 16 })}<span>${esc(ann)}</span></div>`;
  html += bannersHtml();
  html += `<section class="section"><div class="section-head"><h2>${esc(t('shopByCat'))}</h2></div>${catGrid()}</section>`;
  const again = buyAgain();
  html += row(esc(t('buyAgain')), again, { sub: esc(t('buyAgainSub')) });
  const ds = deals();
  if (ds.length) {
    const end = Math.min(...ds.map(dealEnd));
    html += `<section class="section deals"><div class="section-head"><div><h2>${icon('flame', { size: 20, cls: 'flame' })}${esc(t('dealsOfDay'))}</h2><div class="sec-sub">${esc(t('endsIn'))} <b class="countdown num" data-ends="${end}">${fmtLeft(end - Date.now())}</b></div></div></div><div class="rail">${ds.map(p => cardHtml(p)).join('')}</div></section>`;
  }
  const best = S.list.filter(p => p.bestseller && p.inStock);
  html += row(esc(t('bestSellers')), (best.length >= 4 ? best : S.list.filter(p => p.inStock)).slice(0, 14));
  const veg = catMatch(/veg|fruit|కూర|పండ్లు/i);
  const shown = new Set();
  if (veg) { html += row(esc(t('freshVeg')), inCats(withChildren(veg)).slice(0, 14), { cat: veg.id, accent: 'tint-green' }); shown.add(veg.id); }
  const ess = S.cats.filter(c => /milk|dairy|rice|atta|dal|staple|oil|essential|పాలు|బియ్యం|పప్పు/i.test(`${c.name} ${c.nameTe}`));
  if (ess.length) {
    const lists = ess.map(c => inCats(withChildren(c)));
    const mix = [];
    for (let i = 0; mix.length < 14 && lists.some(l => l[i]); i++) for (const l of lists) if (l[i] && mix.length < 14) mix.push(l[i]);
    html += row(esc(t('dailyEssentials')), mix);
  }
  for (const c of S.cats) {
    if (shown.has(c.id)) continue;
    const ps = S.list.filter(p => withChildren(c).has(p.categoryId)).slice(0, 12);
    html += row(esc(cName(c)), ps, { cat: c.id });
  }
  return html + '</div>' + footerLinks();
}

export function footerLinks() {
  return `<footer class="footer-links"><span>© ${new Date().getFullYear()} ${esc(cfg.storeName || 'Sri Sai')}, ${esc(cfg.city || 'Anantapur')}</span><a href="privacy-policy.html">Privacy</a><a href="terms.html">Terms</a><a href="refund-policy.html">Refunds</a><a href="contact-us.html">Contact</a><a href="delete-account.html">Delete account</a></footer>`;
}

export function fmtLeft(ms) {
  if (ms <= 0) return '00:00:00';
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':');
}

/* ---------------- Banner auto-slide and deal countdown ---------------- */
let slideTimer = 0, tickTimer = 0;
export function startHomeTimers(root) {
  clearInterval(slideTimer); clearInterval(tickTimer);
  const track = root.querySelector('#bnTrack');
  if (track && track.children.length > 1) {
    const dots = root.querySelectorAll('.bn-dots i');
    const idx = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    track.addEventListener('scroll', () => { const i = idx(); dots.forEach((d, j) => d.classList.toggle('on', i === j)); Array.from(track.children).forEach((b, j) => b.tabIndex = i === j ? 0 : -1); }, { passive: true });
    let paused = false;
    track.addEventListener('pointerdown', () => { paused = true; }, { passive: true });
    track.addEventListener('focusin', () => { paused = true; });
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      slideTimer = setInterval(() => {
        if (paused || document.hidden || !track.isConnected) return;
        const next = (idx() + 1) % track.children.length;
        track.scrollTo({ left: next * track.clientWidth, behavior: 'smooth' });
      }, 4500);
    }
  }
  const cds = root.querySelectorAll('.countdown[data-ends]');
  if (cds.length) tickTimer = setInterval(() => { cds.forEach(el => { const left = Number(el.dataset.ends) - Date.now(); el.textContent = fmtLeft(left); }); }, 1000);
}

/** Wishlist screen (Account → My list). */
export function wishlistView() {
  const ps = Object.keys(S.wishlist).map(id => S.products[id]).filter(Boolean);
  if (!ps.length) return emptyState({ icon: 'heart', title: t('listEmpty'), text: t('listEmptySub'), action: `<button class="btn btn-primary" data-act="view" data-view="home">${esc(t('startShopping'))}</button>` });
  return `<section class="section"><div class="section-head"><h2>${esc(t('myList'))}</h2><span class="muted small">${ps.length}</span></div><div class="pgrid">${ps.map(p => cardHtml(p)).join('')}</div></section>`;
}
