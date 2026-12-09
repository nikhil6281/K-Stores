// Admin → Marketing: home-screen banners, deals of the day and coupons.
// Writes go straight to the database; the security rules allow owner/admin/manager for banners
// and deals, and owner/admin only for coupons. Prices and coupons are checked again by the API.
import { db, ref, onValue, set, remove } from '../shared/firebase.js';
import { esc, rupees, toast, sheet, confirmDialog, busy, fmtDateTime } from '../shared/core.js';

const M = { banners: {}, deals: {}, coupons: {}, subs: [], ctx: null };
const THEMES = [['green', 'Green'], ['saffron', 'Saffron'], ['leaf', 'Light green'], ['night', 'Dark green']];
const LINKS = [['', 'No link'], ['category', 'Open a category'], ['product', 'Open a product'], ['search', 'Search for a word'], ['coupon', 'Save a coupon code']];
const toLocal = (ms) => (ms ? new Date(ms + 330 * 60000).toISOString().slice(0, 16) : '');
const fromLocal = (v) => (v ? Date.parse(v + ':00+05:30') : 0);

/** ctx: { A, can, isOwnerOrAdmin, renderSoft } from main.js */
export function marketingView(body, ctx) {
  M.ctx = ctx;
  if (!M.subs.length) {
    M.subs.push(onValue(ref(db, 'banners'), (s) => { M.banners = s.val() || {}; redraw(); }, (e) => toast(e.message, 'error')));
    M.subs.push(onValue(ref(db, 'deals'), (s) => { M.deals = s.val() || {}; redraw(); }, (e) => toast(e.message, 'error')));
    if (ctx.isOwnerOrAdmin()) M.subs.push(onValue(ref(db, 'coupons'), (s) => { M.coupons = s.val() || {}; redraw(); }, (e) => toast(e.message, 'error')));
  }
  draw(body);
}
function redraw() { const b = document.querySelector('#mkt'); if (b) draw(b.parentElement); }

function draw(body) {
  const { A } = M.ctx;
  const now = Date.now();
  const banners = Object.entries(M.banners).sort((a, b) => (a[1].order || 0) - (b[1].order || 0));
  const deals = Object.entries(M.deals).sort((a, b) => (a[1].endsAt || 0) - (b[1].endsAt || 0));
  const coupons = Object.entries(M.coupons).sort((a, b) => a[0].localeCompare(b[0]));
  const live = (x) => x.active !== false && !(x.startsAt && x.startsAt > now) && !(x.endsAt && x.endsAt <= now) && !(x.expiresAt && x.expiresAt <= now);
  const pname = (id) => A.products[id]?.name || id;
  body.innerHTML = `<div id="mkt">
    <div class="panel mb"><div class="panel-h"><h3>Home banners</h3><button class="btn btn-primary btn-sm" id="bnNew">＋ Banner</button></div>
      <div class="panel-b">${banners.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Banner</th><th>Opens</th><th>Shows</th><th>Status</th><th></th></tr></thead><tbody>${banners.map(([id, b]) => `<tr><td><span class="bn-dot bn-${esc(b.theme || 'green')}"></span><b>${esc(b.title)}</b><div class="tiny muted">${esc(b.subtitle || '')}</div></td><td class="small">${esc(LINKS.find(l => l[0] === (b.linkType || ''))?.[1] || '')}${b.linkValue ? `: ${esc(b.linkType === 'category' ? (A.categories[b.linkValue]?.name || b.linkValue) : b.linkType === 'product' ? pname(b.linkValue) : b.linkValue)}` : ''}</td><td class="small">${b.startsAt ? esc(fmtDateTime(b.startsAt)) : 'Now'} → ${b.endsAt ? esc(fmtDateTime(b.endsAt)) : 'No end'}</td><td>${live(b) ? '<span class="badge b-green">Live</span>' : '<span class="badge b-gray">Off</span>'}</td><td><button class="btn btn-ghost btn-sm" data-bn="${esc(id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="hint" style="margin:0">No banners yet. The store shows two built-in banners (fast delivery and free-delivery amount) until you add one.</p>'}</div></div>

    <div class="panel mb"><div class="panel-h"><h3>Deals of the day</h3><button class="btn btn-primary btn-sm" id="dlNew">＋ Deal</button></div>
      <div class="panel-b">${deals.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Product</th><th class="r">Normal</th><th class="r">Deal price</th><th>Ends</th><th>Status</th><th></th></tr></thead><tbody>${deals.map(([pid, d]) => { const p = A.products[pid] || {}; const v = d.variantId ? (p.variants || {})[d.variantId] : null; const normal = v ? v.price : p.price; return `<tr><td><b>${esc(pname(pid))}</b>${v ? `<div class="tiny muted">${esc(v.label)}</div>` : ''}</td><td class="r num">${rupees(normal || 0)}</td><td class="r num"><b>${rupees(d.price)}</b>${normal && d.price >= normal ? '<div class="tiny err">Not lower than normal price — not shown</div>' : ''}</td><td class="small">${esc(fmtDateTime(d.endsAt))}</td><td>${live(d) ? '<span class="badge b-green">Live</span>' : '<span class="badge b-gray">Ended</span>'}</td><td><button class="btn btn-ghost btn-sm" data-dl="${esc(pid)}">Edit</button></td></tr>`; }).join('')}</tbody></table></div>` : '<p class="hint" style="margin:0">No deals. A deal shows a lower price with a countdown in “Deals of the day” until it ends.</p>'}</div></div>

    ${M.ctx.isOwnerOrAdmin() ? `<div class="panel"><div class="panel-h"><h3>Coupons</h3><button class="btn btn-primary btn-sm" id="cpNew">＋ Coupon</button></div>
      <div class="panel-b">${coupons.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Code</th><th>Offer</th><th class="r">Min order</th><th class="r">Used</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>${coupons.map(([code, c]) => `<tr><td><b class="num">${esc(code)}</b>${c.hidden ? '<div class="tiny muted">Hidden (code only)</div>' : ''}</td><td class="small">${c.type === 'percent' ? `${c.value}% off${c.maxDiscount ? ` up to ${rupees(c.maxDiscount)}` : ''}` : c.type === 'flat' ? `${rupees(c.value)} off` : 'Free delivery'}<div class="tiny muted">${c.perUserLimit > 1 ? `${c.perUserLimit} uses per customer` : 'Once per customer'}</div></td><td class="r num">${rupees(c.minOrder || 0)}</td><td class="r num">${Number(c.usedCount || 0)}${c.totalLimit ? ` / ${c.totalLimit}` : ''}</td><td class="small">${c.expiresAt ? esc(fmtDateTime(c.expiresAt)) : 'Never'}</td><td>${live(c) && !(c.totalLimit && c.usedCount >= c.totalLimit) ? '<span class="badge b-green">Active</span>' : '<span class="badge b-gray">Off</span>'}</td><td><button class="btn btn-ghost btn-sm" data-cp="${esc(code)}">Edit</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="hint" style="margin:0">No coupons yet.</p>'}
      <p class="hint">The server checks every coupon when an order is placed: minimum order, expiry, uses per customer and total uses. Customers see coupons in the cart unless you hide them.</p></div></div>` : ''}
  </div>`;
  body.querySelector('#bnNew').onclick = () => editBanner(null);
  body.querySelector('#dlNew').onclick = () => editDeal(null);
  body.querySelector('#cpNew')?.addEventListener('click', () => editCoupon(null));
  body.querySelectorAll('[data-bn]').forEach(b => b.onclick = () => editBanner(b.dataset.bn));
  body.querySelectorAll('[data-dl]').forEach(b => b.onclick = () => editDeal(b.dataset.dl));
  body.querySelectorAll('[data-cp]').forEach(b => b.onclick = () => editCoupon(b.dataset.cp));
}

/* ---------------- Banners ---------------- */
function linkValueField(type, value) {
  const { A } = M.ctx;
  if (type === 'category') return `<select id="bLv">${Object.entries(A.categories).sort((a, b) => (a[1].order || 99) - (b[1].order || 99)).map(([id, c]) => `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
  if (type === 'product') return `<select id="bLv">${Object.entries(A.products).filter(([, p]) => !p.archived).sort((a, b) => String(a[1].name).localeCompare(String(b[1].name))).map(([id, p]) => `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`;
  if (type === 'search' || type === 'coupon') return `<input id="bLv" maxlength="40" value="${esc(value || '')}" placeholder="${type === 'coupon' ? 'WELCOME50' : 'milk'}">`;
  return '<input id="bLv" disabled value="">';
}
function editBanner(id) {
  const b = id ? { ...M.banners[id] } : { theme: 'green', active: true, order: Object.keys(M.banners).length + 1 };
  const s = sheet({ title: id ? 'Edit banner' : 'New banner', wide: true, body: `<div class="form-grid">
    <label class="field"><span>Title (English)</span><input id="bT" maxlength="60" value="${esc(b.title || '')}" placeholder="Fresh vegetables daily"></label>
    <label class="field"><span>Title (Telugu)</span><input id="bTt" maxlength="60" value="${esc(b.titleTe || '')}"></label>
    <label class="field"><span>Line below (English)</span><input id="bS" maxlength="90" value="${esc(b.subtitle || '')}"></label>
    <label class="field"><span>Line below (Telugu)</span><input id="bSt" maxlength="90" value="${esc(b.subtitleTe || '')}"></label>
    <label class="field"><span>Colour</span><select id="bTh">${THEMES.map(([v, l]) => `<option value="${v}" ${b.theme === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Photo link (optional, https://)</span><input id="bI" maxlength="500" value="${esc(b.image || '')}" placeholder="https://…"></label>
    <label class="field"><span>When tapped</span><select id="bL">${LINKS.map(([v, l]) => `<option value="${v}" ${(b.linkType || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Target</span><span id="bLvBox">${linkValueField(b.linkType || '', b.linkValue)}</span></label>
    <label class="field"><span>Show from (optional)</span><input id="bFrom" type="datetime-local" value="${esc(toLocal(b.startsAt))}"></label>
    <label class="field"><span>Show until (optional)</span><input id="bTo" type="datetime-local" value="${esc(toLocal(b.endsAt))}"></label>
    <label class="field"><span>Order (1 = first)</span><input id="bO" inputmode="numeric" value="${esc(b.order ?? 1)}"></label>
    <label class="row gap"><input type="checkbox" id="bA" ${b.active !== false ? 'checked' : ''}> Show this banner</label>
  </div><div class="row gap mt">${id ? '<button class="btn btn-danger-ghost" id="bDel">Delete</button>' : ''}<button class="btn btn-primary btn-lg grow" id="bGo">Save banner</button></div>` });
  const B = s.body;
  B.querySelector('#bL').onchange = (e) => { B.querySelector('#bLvBox').innerHTML = linkValueField(e.target.value, ''); };
  B.querySelector('#bDel')?.addEventListener('click', async () => { if (await confirmDialog('Delete this banner?', { danger: true, okText: 'Delete' })) { await remove(ref(db, `banners/${id}`)).then(() => { toast('Deleted', 'ok'); s.close(); }).catch(e => toast(e.message, 'error')); } });
  B.querySelector('#bGo').onclick = (e) => busy(e.currentTarget, async () => {
    const v = (x) => B.querySelector(x).value.trim();
    const title = v('#bT'), image = v('#bI'), linkType = v('#bL'), linkValue = linkType ? v('#bLv') : '';
    if (title.length < 2) return toast('Enter a title', 'warn');
    if (image && !/^https:\/\/\S+$/.test(image)) return toast('The photo link must start with https://', 'warn');
    if (linkType === 'coupon' && !/^[A-Za-z0-9]{3,20}$/.test(linkValue)) return toast('Enter a coupon code (letters and numbers)', 'warn');
    if (linkType && !linkValue) return toast('Choose where the banner opens', 'warn');
    const startsAt = fromLocal(v('#bFrom')), endsAt = fromLocal(v('#bTo'));
    if (startsAt && endsAt && endsAt <= startsAt) return toast('"Show until" must be after "Show from"', 'warn');
    const rec = { title, titleTe: v('#bTt'), subtitle: v('#bS'), subtitleTe: v('#bSt'), theme: v('#bTh'), linkType, linkValue: linkType === 'coupon' ? linkValue.toUpperCase() : linkValue, order: Number(v('#bO')) || 1, active: B.querySelector('#bA').checked, updatedAt: Date.now() };
    if (image) rec.image = image;
    if (startsAt) rec.startsAt = startsAt;
    if (endsAt) rec.endsAt = endsAt;
    try { await set(ref(db, `banners/${id || 'bn_' + Date.now().toString(36)}`), rec); toast('Banner saved', 'ok'); s.close(); } catch (err) { toast(err.message, 'error', 6000); }
  });
}

/* ---------------- Deals ---------------- */
function editDeal(pid) {
  const { A } = M.ctx;
  const d = pid ? { ...M.deals[pid] } : { endsAt: Date.now() + 12 * 3600000, active: true };
  const prods = Object.entries(A.products).filter(([, p]) => !p.archived).sort((a, b) => String(a[1].name).localeCompare(String(b[1].name)));
  const sizeOpts = (id, sel) => { const vs = Object.entries(A.products[id]?.variants || {}); return vs.length ? `<option value="">— choose a size —</option>${vs.map(([vid, v]) => `<option value="${esc(vid)}" ${vid === sel ? 'selected' : ''}>${esc(v.label)} · ${rupees(v.price)}</option>`).join('')}` : '<option value="">Whole product</option>'; };
  const first = pid || prods[0]?.[0] || '';
  const s = sheet({ title: pid ? 'Edit deal' : 'New deal of the day', body: `
    <label class="field"><span>Product</span><select id="dP" ${pid ? 'disabled' : ''}>${prods.map(([id, p]) => `<option value="${esc(id)}" ${id === first ? 'selected' : ''}>${esc(p.name)} · ${rupees(p.price)}</option>`).join('')}</select></label>
    <label class="field"><span>Size</span><select id="dV">${sizeOpts(first, d.variantId)}</select></label>
    <div class="form-grid"><label class="field"><span>Deal price (₹)</span><input id="dPr" inputmode="decimal" value="${esc(d.price ?? '')}"></label>
    <label class="field"><span>Ends at (IST)</span><input id="dE" type="datetime-local" value="${esc(toLocal(d.endsAt))}"></label></div>
    <label class="row gap"><input type="checkbox" id="dA" ${d.active !== false ? 'checked' : ''}> Deal is on</label>
    <p class="hint">The deal price must be lower than the normal price. Customers pay the deal price only until it ends; the server checks this on every order.</p>
    <div class="row gap mt">${pid ? '<button class="btn btn-danger-ghost" id="dDel">End and remove</button>' : ''}<button class="btn btn-primary btn-lg grow" id="dGo">Save deal</button></div>` });
  const B = s.body;
  B.querySelector('#dP').onchange = (e) => { B.querySelector('#dV').innerHTML = sizeOpts(e.target.value, ''); };
  B.querySelector('#dDel')?.addEventListener('click', async () => { if (await confirmDialog('Remove this deal? The normal price applies again.', { danger: true, okText: 'Remove' })) { await remove(ref(db, `deals/${pid}`)).then(() => { toast('Deal removed', 'ok'); s.close(); }).catch(e => toast(e.message, 'error')); } });
  B.querySelector('#dGo').onclick = (e) => busy(e.currentTarget, async () => {
    const id = B.querySelector('#dP').value, vid = B.querySelector('#dV').value;
    const p = A.products[id];
    if (!p) return toast('Choose a product', 'warn');
    const hasSizes = Object.keys(p.variants || {}).length > 0;
    if (hasSizes && !vid) return toast('Choose the size this deal is for', 'warn');
    const normal = hasSizes ? Number(p.variants[vid].price) : Number(p.price);
    const price = Math.round(Number(B.querySelector('#dPr').value) * 100) / 100;
    if (!(price > 0)) return toast('Enter the deal price', 'warn');
    if (price >= normal) return toast(`The deal price must be lower than the normal price (${rupees(normal)})`, 'warn');
    const endsAt = fromLocal(B.querySelector('#dE').value);
    if (!endsAt || endsAt <= Date.now()) return toast('Choose an end time in the future', 'warn');
    const rec = { price, endsAt, active: B.querySelector('#dA').checked, updatedAt: Date.now() };
    if (vid) rec.variantId = vid;
    try { await set(ref(db, `deals/${id}`), rec); toast('Deal saved', 'ok'); s.close(); } catch (err) { toast(err.message, 'error', 6000); }
  });
}

/* ---------------- Coupons ---------------- */
function editCoupon(code) {
  const c = code ? { ...M.coupons[code] } : { type: 'flat', perUserLimit: 1, active: true };
  const s = sheet({ title: code ? `Edit ${code}` : 'New coupon', wide: true, body: `<div class="form-grid">
    <label class="field"><span>Code (letters and numbers)</span><input id="cC" maxlength="20" value="${esc(code || '')}" ${code ? 'disabled' : ''} style="text-transform:uppercase" placeholder="WELCOME50"></label>
    <label class="field"><span>Type</span><select id="cT"><option value="flat" ${c.type === 'flat' ? 'selected' : ''}>₹ off</option><option value="percent" ${c.type === 'percent' ? 'selected' : ''}>% off</option><option value="free_delivery" ${c.type === 'free_delivery' ? 'selected' : ''}>Free delivery</option></select></label>
    <label class="field"><span id="cVl">Amount</span><input id="cV" inputmode="decimal" value="${esc(c.value ?? '')}"></label>
    <label class="field"><span>Maximum discount (₹, for % off)</span><input id="cMx" inputmode="decimal" value="${esc(c.maxDiscount ?? '')}"></label>
    <label class="field"><span>Minimum order (₹)</span><input id="cMin" inputmode="decimal" value="${esc(c.minOrder ?? 0)}"></label>
    <label class="field"><span>Uses per customer</span><input id="cPu" inputmode="numeric" value="${esc(c.perUserLimit ?? 1)}"></label>
    <label class="field"><span>Total uses (empty = no limit)</span><input id="cTl" inputmode="numeric" value="${esc(c.totalLimit ?? '')}"></label>
    <label class="field"><span>Expires (IST, optional)</span><input id="cE" type="datetime-local" value="${esc(toLocal(c.expiresAt))}"></label>
    <label class="field full"><span>Description (English)</span><input id="cD" maxlength="120" value="${esc(c.description || '')}" placeholder="₹50 off on orders above ₹299"></label>
    <label class="field full"><span>Description (Telugu)</span><input id="cDt" maxlength="120" value="${esc(c.descriptionTe || '')}"></label>
    <label class="row gap"><input type="checkbox" id="cA" ${c.active !== false ? 'checked' : ''}> Coupon is on</label>
    <label class="row gap"><input type="checkbox" id="cH" ${c.hidden ? 'checked' : ''}> Hide from the coupon list (works only when typed)</label>
  </div>${code ? `<p class="hint">Used ${Number(c.usedCount || 0)} time(s). Coupon codes cannot be renamed or deleted once used; switch it off instead.</p>` : ''}
  <div class="row gap mt">${code && !c.usedCount ? '<button class="btn btn-danger-ghost" id="cDel">Delete</button>' : ''}<button class="btn btn-primary btn-lg grow" id="cGo">Save coupon</button></div>` });
  const B = s.body;
  const syncType = () => { const t = B.querySelector('#cT').value; B.querySelector('#cVl').textContent = t === 'percent' ? 'Percent off (1–90)' : t === 'flat' ? 'Amount off (₹)' : 'Not needed'; B.querySelector('#cV').disabled = t === 'free_delivery'; B.querySelector('#cMx').disabled = t !== 'percent'; };
  B.querySelector('#cT').onchange = syncType; syncType();
  B.querySelector('#cDel')?.addEventListener('click', async () => { if (await confirmDialog(`Delete coupon ${code}?`, { danger: true, okText: 'Delete' })) { await remove(ref(db, `coupons/${code}`)).then(() => { toast('Deleted', 'ok'); s.close(); }).catch(e => toast(e.message, 'error')); } });
  B.querySelector('#cGo').onclick = (e) => busy(e.currentTarget, async () => {
    const v = (x) => B.querySelector(x).value.trim();
    const cc = (code || v('#cC')).toUpperCase();
    if (!/^[A-Z0-9]{3,20}$/.test(cc)) return toast('Code: 3–20 letters or numbers, no spaces', 'warn');
    if (!code && M.coupons[cc]) return toast('A coupon with this code already exists', 'warn');
    const type = v('#cT');
    const value = type === 'free_delivery' ? 0 : Number(v('#cV'));
    if (type === 'percent' && !(value >= 1 && value <= 90)) return toast('Percent off must be between 1 and 90', 'warn');
    if (type === 'flat' && !(value > 0)) return toast('Enter the amount off', 'warn');
    const minOrder = Number(v('#cMin') || 0), perUserLimit = Math.max(1, Math.min(100, Math.floor(Number(v('#cPu')) || 1)));
    if (!(minOrder >= 0)) return toast('Minimum order must be zero or more', 'warn');
    if (type === 'flat' && minOrder && value >= minOrder) return toast('The amount off should be less than the minimum order', 'warn');
    const rec = { type, value, minOrder, perUserLimit, active: B.querySelector('#cA').checked, hidden: B.querySelector('#cH').checked, description: v('#cD'), descriptionTe: v('#cDt'), updatedAt: Date.now() };
    if (type === 'percent' && Number(v('#cMx')) > 0) rec.maxDiscount = Number(v('#cMx'));
    if (v('#cTl')) rec.totalLimit = Math.max(1, Math.floor(Number(v('#cTl'))));
    const exp = fromLocal(v('#cE')); if (exp) rec.expiresAt = exp;
    if (code && c.usedCount !== undefined) rec.usedCount = c.usedCount; // the server counts uses; keep it unchanged
    if (code && c.createdAt) rec.createdAt = c.createdAt; else rec.createdAt = Date.now();
    try { await set(ref(db, `coupons/${cc}`), rec); toast('Coupon saved', 'ok'); s.close(); } catch (err) { toast(err.message, 'error', 6000); }
  });
}
