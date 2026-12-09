// Shared UI building blocks: skeleton loaders, empty and error states, theme, staff alert sound.
import { esc } from './core.js';
import { icon } from './icons.js';

/* ---------- Skeletons (shown instead of spinners while data loads) ---------- */
export const skel = {
  /** Horizontal row of product cards. */
  productRow: (n = 4) => `<div class="skel-row" aria-hidden="true">${Array.from({ length: n }, () => skel.productCard()).join('')}</div>`,
  productGrid: (n = 6) => `<div class="pgrid" aria-hidden="true">${Array.from({ length: n }, () => skel.productCard()).join('')}</div>`,
  productCard: () => `<div class="pcard pcard-skel"><div class="skel skel-img"></div><div class="skel skel-line w70"></div><div class="skel skel-line w40"></div><div class="row between mt-s"><div class="skel skel-line w30"></div><div class="skel skel-btn"></div></div></div>`,
  list: (n = 4) => `<div aria-hidden="true">${Array.from({ length: n }, () => `<div class="skel-item"><div class="skel skel-avatar"></div><div class="grow"><div class="skel skel-line w60"></div><div class="skel skel-line w35"></div></div></div>`).join('')}</div>`,
  kpis: (n = 4) => `<div class="kpis" aria-hidden="true">${Array.from({ length: n }, () => `<div class="kpi"><div class="skel skel-line w50"></div><div class="skel skel-line skel-big w40"></div></div>`).join('')}</div>`,
  tiles: (n = 8) => `<div class="cat-grid" aria-hidden="true">${Array.from({ length: n }, () => `<div class="cat-tile"><div class="skel skel-tile"></div><div class="skel skel-line w70"></div></div>`).join('')}</div>`,
  banner: () => `<div class="skel skel-banner" aria-hidden="true"></div>`,
  block: (h = 120) => `<div class="skel" style="height:${Number(h)}px" aria-hidden="true"></div>`
};

/* ---------- Empty states: an icon "spot illustration" in brand colours ---------- */
function spot(name) {
  return `<div class="spot" aria-hidden="true">
    <svg class="spot-bg" viewBox="0 0 120 120"><circle cx="60" cy="60" r="56" fill="var(--brand-50)"/><circle cx="96" cy="26" r="7" fill="var(--saffron-200)"/><circle cx="22" cy="92" r="4" fill="var(--brand-200)"/><path d="M100 84l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="var(--saffron-400)"/></svg>
    <span class="spot-ic">${icon(name, { size: 46, stroke: 1.6 })}</span></div>`;
}

/** Empty state block. `action` is trusted HTML (a button) built by the caller. */
export function emptyState({ icon: ic = 'inbox', title, text = '', action = '' }) {
  return `<div class="empty">${spot(ic)}<h3 class="empty-t">${esc(title)}</h3>${text ? `<p class="empty-p">${esc(text)}</p>` : ''}${action ? `<div class="empty-a">${action}</div>` : ''}</div>`;
}

/** Friendly error with a retry button (data-retry). Wire it with onRetry(). */
export function errorState({ title = 'Something went wrong', text = 'Please check your internet connection and try again.', retry = 'Try again', offline = !navigator.onLine } = {}) {
  return `<div class="empty empty-error" role="alert">${spot(offline ? 'offline' : 'warn')}<h3 class="empty-t">${esc(title)}</h3><p class="empty-p">${esc(text)}</p>
    <div class="empty-a"><button class="btn btn-primary" data-retry>${icon('retry', { size: 18 })}<span>${esc(retry)}</span></button></div></div>`;
}

/** Loads into `el`: skeleton first, then the rendered result, or an error state with a working retry. */
export async function loadInto(el, { skeleton, load, render, error = {} }) {
  if (skeleton) el.innerHTML = skeleton;
  try {
    const data = await load();
    el.innerHTML = render(data);
    return data;
  } catch (e) {
    el.innerHTML = errorState({ ...error, text: error.text || e.message });
    el.querySelector('[data-retry]')?.addEventListener('click', () => loadInto(el, { skeleton, load, render, error }), { once: true });
    return null;
  }
}

/* ---------- Theme (worker and admin) ---------- */
const THEME_KEY = 'ss_theme';
export function initTheme() {
  const t = localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  return t;
}
export function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem(THEME_KEY, next);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'dark' ? '#0d1411' : '#0b3a1e');
  return next;
}
export function themeButton() {
  const dark = document.documentElement.dataset.theme === 'dark';
  return `<button class="icon-btn theme-btn" data-theme-toggle aria-label="${dark ? 'Switch to light mode' : 'Switch to dark mode'}" title="${dark ? 'Light mode' : 'Dark mode'}">${icon(dark ? 'sun' : 'moon')}</button>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-theme-toggle]');
  if (!b) return;
  const t = toggleTheme();
  b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
  b.setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
});

/* ---------- New-order alert for staff: a short two-tone chime plus vibration ---------- */
let audioCtx = null;
export function unlockSound() {
  // Browsers only allow sound after a tap; call this from any click handler.
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch { /* no audio */ }
}
export function chime({ vibrate = true } = {}) {
  if (vibrate && navigator.vibrate) navigator.vibrate([180, 80, 180]);
  if (!audioCtx || audioCtx.state !== 'running') return false;
  const t0 = audioCtx.currentTime;
  [[880, 0], [1318.5, 0.16]].forEach(([f, d]) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + d);
    g.gain.exponentialRampToValueAtTime(0.35, t0 + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.32);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + d); o.stop(t0 + d + 0.34);
  });
  return true;
}
document.addEventListener('pointerdown', unlockSound, { once: true, capture: true });
