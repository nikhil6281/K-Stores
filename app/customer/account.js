// Account: profile, saved addresses (with map pin), wishlist link, notifications, language,
// help & support, policies, log out and account deletion. Also the sign-in sheet and push opt-in.
import { app as fbApp, auth, db, ref, update, set, remove, signOut, NATIVE } from '../shared/firebase.js';
import { nativePermission, nativePushToken, nativePushOff, nativeSignOut } from '../shared/native-app.js';
import { api, esc, h, toast, sheet, confirmDialog, busy } from '../shared/core.js';
import { icon } from '../shared/icons.js';
import { skel } from '../shared/ui.js';
import { authCard } from '../shared/auth-ui.js';
import { S, t, app, cfg, waLink, tel, DEFAULT_SETTINGS } from './state.js';
import { currentAddr } from './cart.js';
import { footerLinks } from './home.js';

export const tagLabel = (tag) => (tag === 'work' ? t('workTag') : tag === 'other' ? t('otherTag') : t('homeTag'));
const tagIcon = (tag) => (tag === 'work' ? 'store' : tag === 'other' ? 'pin' : 'home');
const mapsLink = (g) => `https://www.google.com/maps/search/?api=1&query=${g.lat},${g.lng}`;

/* ---------------- Sign in (Continue with Google) ---------------- */
export function openLogin(after) {
  const s = sheet({ title: t('loginTitle'), body: '<div class="lg"></div>' });
  const body = s.body.querySelector('.lg');
  body.appendChild(h(`<div class="login-hero">${icon('basket', { size: 34 })}<p>${esc(t('loginWhy'))}</p></div>`));
  body.appendChild(authCard({
    portal: 'customer', lang: S.lang,
    onSignedIn: () => { s.close(); toast(t('loggedIn'), 'ok'); if (after) setTimeout(after, 300); }
  }));
  body.appendChild(h(`<p class="tiny muted center mt">${esc(t('oldPhoneNote'))}</p>`));
}

/* ---------------- Account screen ---------------- */
export function accountView() {
  if (!S.authReady) return `<section class="section"><div class="card">${skel.list(1)}</div><div class="card">${skel.list(4)}</div></section>`;
  const pushOn = localStorage.getItem('ss_push') === '1' && pushPermission() === 'granted';
  const blocked = pushPermission() === 'denied';
  const nm = S.profile?.name || S.user?.displayName || '';
  const row = (act, ic, label, end = icon('right', { size: 18, cls: 'muted' }), extra = '') => `<button data-act="${act}" ${extra}><span class="mi">${icon(ic, { size: 20 })}</span><span class="grow">${label}</span>${end}</button>`;
  const link = (href, ic, label, ext) => `<a href="${esc(href)}" ${ext ? 'target="_blank" rel="noopener"' : ''}><span class="mi">${icon(ic, { size: 20 })}</span><span class="grow">${esc(label)}</span>${icon(ext ? 'external' : 'right', { size: 16, cls: 'muted' })}</a>`;
  return `<section class="section acct">
    ${S.user ? `<div class="acct-head card"><div class="avatar">${esc((nm || 'S').slice(0, 1).toUpperCase())}</div><div class="grow"><div class="strong">${esc(nm || t('hello'))}</div><div class="small muted ell">${esc(S.user.email || '')}</div></div><button class="icon-btn" data-act="edit-name" aria-label="${esc(t('editName'))}">${icon('edit', { size: 18 })}</button></div>
      <div class="quick">
        <button data-act="view" data-view="orders">${icon('receipt', { size: 22 })}<span>${esc(t('orders'))}</span></button>
        <button data-act="view" data-view="wishlist">${icon('heart', { size: 22 })}<span>${esc(t('myList'))}</span></button>
        <button data-act="addresses">${icon('pin', { size: 22 })}<span>${esc(t('addressesShort'))}</span></button>
      </div>`
    : `<div class="acct-head card guest"><div class="avatar">${icon('user', { size: 24 })}</div><div class="grow"><div class="strong">${esc(t('hello'))}, ${esc(t('guest'))}</div><div class="small muted">${esc(t('loginNote'))}</div></div></div><button class="btn btn-primary btn-block btn-lg" data-act="login">${esc(t('login'))}</button>`}

    <h2 class="list-h">${esc(t('settingsH'))}</h2>
    <div class="card menu-list">
      ${row('lang', 'lang', esc(t('language')), `<span class="muted small">${S.lang === 'te' ? 'తెలుగు' : 'English'}</span>`)}
      ${S.user && 'Notification' in window ? row('push', 'bell', esc(t('notifications')), `<span class="badge ${pushOn ? 'b-green' : 'b-gray'}">${esc(blocked ? t('notifBlocked') : pushOn ? t('notifOn') : t('notifOff'))}</span>`) : ''}
      ${S.user ? row('offers', 'tag', `${esc(t('offersOpt'))}<span class="tiny muted d-block">${esc(t('offersOptNote'))}</span>`, `<span class="badge ${S.offersOn ? 'b-green' : 'b-gray'}">${esc(S.offersOn ? t('notifOn') : t('notifOff'))}</span>`) : ''}
    </div>

    <h2 class="list-h">${esc(t('support'))}</h2>
    <div class="help-card card">
      <p class="small muted">${esc(t('helpSub'))}</p>
      <div class="row gap mt-s"><a class="btn btn-soft grow" href="${esc(tel())}">${icon('phone', { size: 18 })}<span>${esc(t('callUs'))}</span></a><a class="btn btn-soft grow" href="${esc(waLink('Hi Sri Sai, I need help.'))}" target="_blank" rel="noopener">${icon('chat', { size: 18 })}<span>WhatsApp</span></a></div>
      ${cfg.formattedPhone ? `<p class="tiny muted center mt-s num">${esc(cfg.formattedPhone)}</p>` : ''}
    </div>

    <h2 class="list-h">${esc(t('policies'))}</h2>
    <div class="card menu-list">
      ${link('privacy-policy.html', 'lock', 'Privacy policy')}
      ${link('terms.html', 'file', 'Terms of service')}
      ${link('refund-policy.html', 'repeat', 'Cancellation & refunds')}
      ${link('shipping-policy.html', 'truck', 'Delivery policy')}
      ${link('about-us.html', 'store', 'About us')}
      ${link('photo-credits.html', 'image', 'Photo credits')}
    </div>
    ${S.user ? `<div class="card menu-list">${row('logout', 'logout', esc(t('logout')), '')}${row('delete-account', 'trash', esc(t('deleteAccount')), '', 'class="danger"')}</div>` : `<p class="center small muted mt"><a href="delete-account.html">${esc(t('deleteAccount'))}</a></p>`}
  </section>${footerLinks()}`;
}

/* ---------------- Addresses ---------------- */
export function pickAddress(after) {
  if (!S.user) { openLogin(); return; }
  const cur = currentAddr();
  const s = sheet({ title: t('chooseAddress'), body: `${S.addresses.map(a => `<button class="addr-opt ${cur?.id === a.id ? 'on' : ''}" data-id="${esc(a.id)}"><span class="ao-ic">${icon(tagIcon(a.tag), { size: 20 })}</span><span class="grow"><b>${esc(tagLabel(a.tag))}</b>${a.geo ? `<span class="pin-ok">${icon('nav', { size: 12 })}${esc(t('pinSaved'))}</span>` : ''}<br><span class="small muted">${esc(a.name)} · ${esc(a.phone)}<br>${esc(a.address)}${a.landmark ? ', ' + esc(a.landmark) : ''}</span></span><span class="icon-btn" data-edit="${esc(a.id)}" role="button" aria-label="${esc(t('editAddress'))}">${icon('edit', { size: 18 })}</span></button>`).join('')}<button class="btn btn-soft btn-block" id="addNew">${icon('plus', { size: 18 })}<span>${esc(t('newAddress'))}</span></button>` });
  s.body.addEventListener('click', (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) { e.stopPropagation(); s.close(); openAddressForm(S.addresses.find(a => a.id === ed.dataset.edit), after); return; }
    const b = e.target.closest('.addr-opt');
    if (b) { S.addrId = b.dataset.id; localStorage.setItem('ss_addr', S.addrId); s.close(); app.renderHeader(); if (after) after(); }
  });
  s.body.querySelector('#addNew').onclick = () => { s.close(); openAddressForm(null, after); };
}
export function openAddressForm(a, after) {
  if (!S.user) { openLogin(() => openAddressForm(a, after)); return; }
  const pins = S.settings.servicePins || DEFAULT_SETTINGS.servicePins;
  const defPhone = String(S.profile?.phone || S.addresses[0]?.phone || '').replace(/^\+?91/, '');
  let tag = a?.tag || 'home';
  let geo = a?.geo || null;
  const geoHtml = () => (geo ? `<div class="geo-ok">${icon('nav', { size: 18 })}<span class="grow">${esc(t('pinSaved'))}<span class="tiny muted d-block num">±${Number(geo.accuracy) || 0} m</span></span><a class="link-btn" href="${esc(mapsLink(geo))}" target="_blank" rel="noopener">${esc(t('viewOnMap'))}</a></div>` : '');
  const s = sheet({ title: a ? t('editAddress') : t('newAddress'), body: `
    <div class="field"><span>${esc(t('mapPin'))}</span><div id="geoBox">${geoHtml()}</div><button type="button" class="btn btn-ghost btn-block" id="aGeo">${icon('nav', { size: 18 })}<span>${esc(geo ? t('updatePin') : t('useLocation'))}</span></button><span class="tiny muted">${esc(t('pinWhy'))}</span></div>
    <label class="field"><span>${esc(t('houseStreet'))}</span><textarea id="aAddr" maxlength="240" rows="2" autocomplete="street-address">${esc(a?.address || '')}</textarea></label>
    <label class="field"><span>${esc(t('landmark'))}</span><input id="aLm" maxlength="60" value="${esc(a?.landmark || '')}"></label>
    <label class="field"><span>${esc(t('pin'))}</span><select id="aPin">${pins.map(p => `<option ${String(a?.pin || cfg.defaultPin) === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
    <div class="field"><span>${esc(t('tag'))}</span><div class="tag-pick">${['home', 'work', 'other'].map(x => `<button type="button" data-tag="${x}" class="${x === tag ? 'on' : ''}" aria-pressed="${x === tag}">${icon(tagIcon(x), { size: 16 })}<span>${esc(tagLabel(x))}</span></button>`).join('')}</div></div>
    <label class="field"><span>${esc(t('name'))}</span><input id="aName" maxlength="60" autocomplete="name" value="${esc(a?.name || S.profile?.name || '')}"></label>
    <label class="field"><span>${esc(t('phoneLabel'))}</span><input id="aPhone" inputmode="numeric" maxlength="10" autocomplete="tel-national" value="${esc(a?.phone || defPhone)}"></label>
    <div class="row gap mt">${a ? `<button class="btn btn-danger-ghost" id="aDel">${esc(t('deleteAddr'))}</button>` : ''}<button class="btn btn-primary grow btn-lg" id="aSave">${esc(t('saveAddress'))}</button></div>` });
  const B = s.body;
  B.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => { tag = b.dataset.tag; B.querySelectorAll('[data-tag]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); });
  B.querySelector('#aPhone').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 10); });
  B.querySelector('#aGeo').onclick = (e) => {
    const btn = e.currentTarget;
    if (!navigator.geolocation) return toast(t('noGeo'), 'warn');
    busy(btn, () => new Promise((res) => navigator.geolocation.getCurrentPosition((p) => {
      geo = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) };
      B.querySelector('#geoBox').innerHTML = geoHtml();
      btn.querySelector('span').textContent = t('updatePin');
      res();
    }, () => { toast(t('geoDenied'), 'warn'); res(); }, { enableHighAccuracy: true, timeout: 12000 })));
  };
  B.querySelector('#aDel')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('deleteAddrQ'), { danger: true, okText: t('deleteAddr') }))) return;
    await remove(ref(db, `users/${S.user.uid}/addresses/${a.id}`)); s.close();
  });
  B.querySelector('#aSave').onclick = (e) => busy(e.currentTarget, async () => {
    const name = B.querySelector('#aName').value.trim(), phone = B.querySelector('#aPhone').value.trim(), address = B.querySelector('#aAddr').value.trim();
    if (address.length < 10) return toast(t('needAddress'), 'warn');
    if (name.length < 2) return toast(t('needName'), 'warn');
    if (!/^[6-9]\d{9}$/.test(phone)) return toast(t('needPhone'), 'warn');
    const id = a?.id || ('addr_' + Date.now());
    const rec = { id, tag, name, phone, address, landmark: B.querySelector('#aLm').value.trim(), pin: B.querySelector('#aPin').value, isDefault: a ? a.isDefault === true : S.addresses.length === 0, geo: geo || null, updatedAt: new Date().toISOString() };
    try {
      await set(ref(db, `users/${S.user.uid}/addresses/${id}`), rec);
      if (!S.profile?.name) await update(ref(db, `users/${S.user.uid}/profile`), { name }).catch(() => {});
      S.addrId = id; localStorage.setItem('ss_addr', id);
      s.close(); toast(t('saved'), 'ok'); if (after) after();
    } catch (err) { toast(err.message, 'error'); }
  });
}

/* ---------------- Profile and account ---------------- */
export async function editName() {
  const v = await confirmDialog(t('profile'), { okText: t('save'), input: { label: t('name'), min: 2, minMsg: t('name') } });
  if (!v) return;
  await update(ref(db, `users/${S.user.uid}/profile`), { name: v.slice(0, 60) }).then(() => toast(t('saved'), 'ok')).catch((e) => toast(e.message, 'error'));
}
/** Turning notifications off needs the signed-in user, so it runs first, but it may never hold up signing out. */
const pushOffQuickly = () => Promise.race([disablePush(true).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
export async function logout() {
  if (!(await confirmDialog(t('logout') + '?', { okText: t('logout') }))) return;
  await pushOffQuickly();
  nativeSignOut();
  await signOut(auth).catch(() => {});
  localStorage.removeItem('ss_addr');
  app.setView('home');
  toast(t('loggedOut'), 'ok');
}
export async function deleteAccount() {
  const v = await confirmDialog(t('deleteWarn'), { danger: true, okText: t('deleteAccount'), input: { label: t('typeDelete'), min: 6 } });
  if (v === null) return;
  if (v.trim().toUpperCase() !== 'DELETE') { toast(t('typeDelete'), 'warn'); return; }
  try {
    await api('/api/account/delete', { body: { confirm: true } });
    await pushOffQuickly();
    localStorage.removeItem('ss_addr'); localStorage.removeItem('ss_cart'); S.cart.clear();
    nativeSignOut();
    await signOut(auth).catch(() => {});
    toast(t('deleted'), 'ok', 6000);
    app.setView('home');
  } catch (e) { toast(e.message, 'error', 7000); }
}

/* ---------------- Notifications (asked after the first order, never on first load) ---------------- */
/** 'granted' | 'denied' | 'default' | 'unsupported', for the app (phone) or the browser. */
export function pushPermission() {
  if (NATIVE) { const p = nativePermission(); return p === 'prompt' ? 'default' : p; }
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}
async function tokenHash(tok) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tok)); return Array.from(new Uint8Array(b)).slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join(''); }
async function savePushToken(tok, platform) {
  const hsh = await tokenHash(tok), old = localStorage.getItem('ss_push_h');
  const upd = { [`fcmTokens/${hsh}`]: { token: tok, lang: S.lang, platform, updatedAt: new Date().toISOString() }, 'notificationPreferences/orderUpdates': true };
  if (old && old !== hsh) upd[`fcmTokens/${old}`] = null;
  await update(ref(db, `users/${S.user.uid}`), upd);
  localStorage.setItem('ss_push', '1'); localStorage.setItem('ss_push_h', hsh);
}
/** App only: phone tokens can change; keep the saved one current without asking again. */
export async function refreshPush() {
  if (!NATIVE || !S.user || localStorage.getItem('ss_push') !== '1') return;
  try { const r = await nativePushToken({ ask: false }); if (r.token) await savePushToken(r.token, 'android'); } catch { /* next start tries again */ }
}
export async function enablePush() {
  if (NATIVE) {
    try {
      const r = await nativePushToken();
      if (r.perm !== 'granted') { toast(t('notifBlocked'), 'warn'); return false; }
      if (!r.token) throw new Error('No token');
      await savePushToken(r.token, 'android');
      toast(t('pushOn'), 'ok');
      return true;
    } catch (e) { console.warn('[push]', e); toast(t('pushFail'), 'error'); return false; } finally { app.render(); }
  }
  try {
    const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
    if (!(await isSupported()) || !('serviceWorker' in navigator)) { toast(t('pushUnsupported'), 'warn'); return false; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast(t('notifBlocked'), 'warn'); app.render(); return false; }
    const reg = await navigator.serviceWorker.ready;
    const tok = await getToken(getMessaging(fbApp), { vapidKey: cfg.fcmVapidKey, serviceWorkerRegistration: reg });
    if (!tok) throw new Error('No token');
    await savePushToken(tok, 'web');
    toast(t('pushOn'), 'ok');
    return true;
  } catch (e) { console.warn('[push]', e); toast(t('pushFail'), 'error'); return false; } finally { app.render(); }
}
export async function disablePush(silent) {
  const hsh = localStorage.getItem('ss_push_h');
  if (S.user && hsh) await remove(ref(db, `users/${S.user.uid}/fcmTokens/${hsh}`)).catch(() => {});
  if (NATIVE) await nativePushOff();
  localStorage.removeItem('ss_push'); localStorage.removeItem('ss_push_h');
  if (!silent) { toast(t('pushOff')); app.render(); }
}
/** Friendly prompt before the browser's own permission dialog. Shown once (after an order or "Notify me"). */
export function suggestPush() {
  if (!S.user || pushPermission() !== 'default') return;
  if (localStorage.getItem('ss_push') === '1' || localStorage.getItem('ss_push_asked')) return;
  localStorage.setItem('ss_push_asked', String(Date.now()));
  const s = sheet({ title: '', body: `<div class="ask-push"><div class="ap-ic">${icon('bellRing', { size: 34 })}</div><h2>${esc(t('pushAskT'))}</h2><p class="small muted">${esc(t('pushAskP'))}</p><div class="row gap mt"><button class="btn btn-ghost grow" data-x>${esc(t('notNow'))}</button><button class="btn btn-primary grow" data-y>${esc(t('turnOn'))}</button></div></div>` });
  s.body.querySelector('[data-x]').onclick = () => s.close();
  s.body.querySelector('[data-y]').onclick = () => { s.close(); enablePush(); };
}

/** Account-related actions from the click router. */
export function accountAction(act) {
  switch (act) {
    case 'addresses': case 'pick-addr': pickAddress(() => app.onAddressChange()); return true;
    case 'new-addr': openAddressForm(null, () => app.onAddressChange()); return true;
    case 'edit-name': editName(); return true;
    case 'logout': logout(); return true;
    case 'delete-account': deleteAccount(); return true;
    case 'offers': if (S.user) update(ref(db, `users/${S.user.uid}/notificationPreferences`), { offersAndReminders: !S.offersOn }).catch(e => toast(e.message, 'error')); return true;
    case 'push': if (localStorage.getItem('ss_push') === '1') disablePush(); else enablePush(); return true;
  }
  return false;
}
