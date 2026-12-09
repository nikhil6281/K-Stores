// Phone / desktop alerts for the worker and admin panels ("New order", "Order assigned to you", ...).
// The device's FCM token is saved under staffTokens/{uid}/{hash} (rules: own uid, active staff only,
// write-only). The API reads it to send pushes; nobody can read it from a browser.
import { app as fbApp, db, ref, set, remove, EMULATOR } from './firebase.js';

const cfg = window.APP_CONFIG || {};
const key = (appName) => `ss_spush_${appName}`;

async function tokenHash(tok) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tok));
  return Array.from(new Uint8Array(b)).slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
}

/** 'on' | 'off' | 'blocked' | 'unsupported' for this browser and panel. */
export function staffPushState(appName) {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !cfg.fcmVapidKey) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && localStorage.getItem(key(appName)) ? 'on' : 'off';
}

async function deviceToken() {
  const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
  if (!(await isSupported())) return null;
  // The same service worker as the storefront (it never caches the staff pages).
  const reg = (await navigator.serviceWorker.getRegistration('./')) || (await navigator.serviceWorker.register('./sw.js', { scope: './' }));
  await navigator.serviceWorker.ready;
  return getToken(getMessaging(fbApp), { vapidKey: cfg.fcmVapidKey, serviceWorkerRegistration: reg });
}

/** Asks for permission (call from a tap) and saves this device. Returns the new state. */
export async function enableStaffPush(uid, appName) {
  if (staffPushState(appName) === 'unsupported') return 'unsupported';
  if (EMULATOR) return 'unsupported'; // FCM needs the real project
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'blocked' : 'off';
  const tok = await deviceToken();
  if (!tok) return 'unsupported';
  const hsh = await tokenHash(tok);
  await set(ref(db, `staffTokens/${uid}/${hsh}`), { token: tok, app: appName, updatedAt: Date.now() });
  localStorage.setItem(key(appName), hsh);
  return 'on';
}

export async function disableStaffPush(uid, appName) {
  const hsh = localStorage.getItem(key(appName));
  localStorage.removeItem(key(appName));
  if (hsh) await remove(ref(db, `staffTokens/${uid}/${hsh}`)).catch(() => {});
  return staffPushState(appName);
}

/** On each visit: FCM tokens can change; keep the saved one current without asking again. */
export async function refreshStaffPush(uid, appName) {
  if (EMULATOR || staffPushState(appName) !== 'on') return;
  try {
    const tok = await deviceToken();
    if (!tok) return;
    const hsh = await tokenHash(tok), old = localStorage.getItem(key(appName));
    if (old && old !== hsh) await remove(ref(db, `staffTokens/${uid}/${old}`)).catch(() => {});
    await set(ref(db, `staffTokens/${uid}/${hsh}`), { token: tok, app: appName, updatedAt: Date.now() });
    localStorage.setItem(key(appName), hsh);
  } catch { /* stays as it was; the next visit tries again */ }
}
