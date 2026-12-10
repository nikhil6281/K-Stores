// Shared helpers: API client, formatting, DOM, toasts, sheets, network state.
import { auth, API_BASE, appCheckHeader } from './firebase.js';

export class ApiFailure extends Error {
  constructor(message, code, status, data) { super(message); this.code = code; this.status = status; this.data = data || {}; }
}

/** Calls the Sri Sai API with the signed-in user's ID token. Never retries non-idempotent calls silently. */
export async function api(path, { body, method, timeoutMs = 20000, raw = false } = {}) {
  if (!navigator.onLine) throw new ApiFailure('You are offline. Check your internet connection and try again.', 'OFFLINE', 0);
  const headers = { 'Content-Type': 'application/json', ...(await appCheckHeader()) };
  const u = auth.currentUser;
  if (u) headers.Authorization = `Bearer ${await u.getIdToken()}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(API_BASE + path, { method: method || (body !== undefined ? 'POST' : 'GET'), headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctl.signal });
  } catch (e) {
    throw new ApiFailure(e.name === 'AbortError' ? 'The server is taking too long. Please check your connection and try again.' : 'Could not reach Sri Sai servers. Please check your internet and try again.', 'NETWORK', 0);
  } finally { clearTimeout(timer); }
  if (raw && res.ok) return res;
  let data = {};
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) throw new ApiFailure(data.error || `Request failed (${res.status})`, data.code || 'HTTP_' + res.status, res.status, data);
  return data;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function rupees(n, { decimals } = {}) {
  const v = Math.round(Number(n || 0) * 100) / 100;
  const d = decimals ?? (Number.isInteger(v) ? 0 : 2);
  return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function timeAgo(ms, lang = 'en') {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return lang === 'te' ? 'ఇప్పుడే' : 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} ${lang === 'te' ? 'ని. క్రితం' : 'min ago'}`;
  if (s < 86400) return `${Math.floor(s / 3600)} ${lang === 'te' ? 'గం. క్రితం' : 'h ago'}`;
  return new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function fmtTime(ms) {
  return new Date(ms).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
}
export function fmtDateTime(ms) {
  return new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
}
export function istToday(offsetDays = 0) {
  return new Date(Date.now() + 330 * 60000 + offsetDays * 86400000).toISOString().slice(0, 10);
}

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// ---- Toasts ----
let toastHost;
export function toast(msg, type = 'info', ms = 3200) {
  if (!toastHost || !toastHost.isConnected) { toastHost = h('<div class="toast-host" role="status" aria-live="polite"></div>'); document.body.appendChild(toastHost); }
  if ([...toastHost.children].some(c => c.textContent === String(msg) && c.classList.contains('show'))) return; // same message already showing
  while (toastHost.children.length >= 3) toastHost.firstElementChild.remove();
  const el = h(`<div class="toast toast-${type}">${esc(msg)}</div>`);
  toastHost.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 250); }, ms);
}

// ---- Bottom sheet / dialog ----
const openSheets = [];
export function sheet({ title, body, onClose, wide = false, dismissible = true }) {
  const el = h(`<div class="sheet-backdrop" role="dialog" aria-modal="true" aria-label="${esc(title || '')}">
    <div class="sheet ${wide ? 'sheet-wide' : ''}">
      <div class="sheet-grip" aria-hidden="true"></div>
      ${title ? `<div class="sheet-head"><h2>${esc(title)}</h2>${dismissible ? '<button class="icon-btn sheet-x" aria-label="Close">✕</button>' : ''}</div>` : ''}
      <div class="sheet-body"></div>
    </div></div>`);
  const bodyEl = el.querySelector('.sheet-body');
  if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
  const close = () => {
    if (!el.isConnected) return;
    el.classList.remove('open');
    setTimeout(() => el.remove(), 200);
    const i = openSheets.indexOf(api_);
    if (i >= 0) openSheets.splice(i, 1);
    document.body.classList.toggle('no-scroll', openSheets.length > 0);
    onClose && onClose();
  };
  const api_ = { el, body: bodyEl, close };
  if (dismissible) {
    el.addEventListener('click', (e) => { if (e.target === el) close(); });
    el.querySelector('.sheet-x')?.addEventListener('click', close);
  }
  document.body.appendChild(el);
  document.body.classList.add('no-scroll');
  openSheets.push(api_);
  requestAnimationFrame(() => el.classList.add('open'));
  return api_;
}
export function closeTopSheet() { const s = openSheets[openSheets.length - 1]; if (s) { s.close(); return true; } return false; }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTopSheet(); });

export function confirmDialog(message, { okText = 'Yes', cancelText = 'Cancel', danger = false, input = null } = {}) {
  toastHost?.replaceChildren(); // an older message ("Logged in") would sit over the question and the text box
  return new Promise((resolve) => {
    let done = false;
    const s = sheet({
      title: '', body: `<p class="confirm-msg">${esc(message)}</p>
        ${input ? `<label class="field"><span>${esc(input.label)}</span><textarea rows="2" maxlength="200" class="confirm-input" placeholder="${esc(input.placeholder || '')}"></textarea></label>` : ''}
        <div class="row gap"><button class="btn btn-ghost grow c-no">${esc(cancelText)}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'} grow c-yes">${esc(okText)}</button></div>`,
      onClose: () => { if (!done) resolve(null); }
    });
    s.body.querySelector('.c-no').onclick = () => { done = true; resolve(null); s.close(); };
    s.body.querySelector('.c-yes').onclick = () => {
      const val = input ? s.body.querySelector('.confirm-input').value.trim() : true;
      if (input && val.length < (input.min || 0)) { s.body.querySelector('.confirm-input').focus(); toast(input.minMsg || 'Please fill this in', 'warn'); return; }
      done = true; resolve(val); s.close();
    };
  });
}

/** Disables a button while an async action runs; shows a spinner. */
export async function busy(btn, fn) {
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.classList.add('is-busy');
  const sp = h('<span class="spinner" aria-hidden="true"></span>');
  btn.prepend(sp);
  // Only the spinner is removed afterwards, so live updates to the button's label are kept.
  try { return await fn(); } finally { btn.disabled = false; btn.classList.remove('is-busy'); sp.remove(); }
}

// ---- Network banner ----
export function watchNetwork(messages = { offline: 'You are offline. Showing saved information — it may be out of date.' }) {
  const bar = h(`<div class="net-banner" hidden role="alert">${esc(messages.offline)}</div>`);
  document.body.prepend(bar);
  const set_ = () => { bar.hidden = navigator.onLine; document.body.classList.toggle('is-offline', !navigator.onLine); };
  addEventListener('online', set_); addEventListener('offline', set_); set_();
  return bar;
}

export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

export function newRequestId() {
  const a = new Uint8Array(10); crypto.getRandomValues(a);
  return 'r' + Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const STATUS_STEPS = ['placed', 'accepted', 'packing', 'packed', 'out_for_delivery', 'delivered'];
export const STATUS_LABEL = {
  en: { pending_confirmation: 'Awaiting confirmation', placed: 'Placed', accepted: 'Accepted', packing: 'Packing', packed: 'Packed', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Expired', payment_pending: 'Payment pending (old)' },
  te: { pending_confirmation: 'నిర్ధారణ కోసం', placed: 'ఆర్డర్ వచ్చింది', accepted: 'అంగీకరించబడింది', packing: 'ప్యాకింగ్', packed: 'ప్యాక్ అయింది', out_for_delivery: 'డెలివరీకి బయలుదేరింది', delivered: 'డెలివరీ అయింది', cancelled: 'రద్దు', expired: 'గడువు ముగిసింది', payment_pending: 'చెల్లింపు పెండింగ్' }
};

export function itemsOf(o) { return Array.isArray(o?.items) ? o.items : Object.values(o?.items || {}); }
export function orderMs(o) { return o?.createdAtMs || Date.parse(o?.createdAt) || 0; }
