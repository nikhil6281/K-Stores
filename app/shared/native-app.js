// Android app (Capacitor) only: order alerts through Firebase Cloud Messaging on the phone, and the
// phone's Back button. The website keeps using web push through the service worker; an app WebView
// has no web push, so the app asks the phone itself. Nothing here runs on the website.
import { NATIVE } from './firebase.js';

let perm = 'prompt'; // 'granted' | 'denied' | 'prompt'
let fmP;
const fm = () => (fmP ||= import('@capacitor-firebase/messaging').then(m => m.FirebaseMessaging));
const norm = (s) => (s === 'granted' ? 'granted' : s === 'denied' ? 'denied' : 'prompt');

/** Last known notification permission in the app (sync, for rendering). */
export const nativePermission = () => perm;

export async function refreshNativePermission() {
  if (!NATIVE) return perm;
  try { perm = norm((await (await fm()).checkPermissions()).receive); } catch { /* keep the last value */ }
  return perm;
}

let channelReady = false;
async function ensureChannel(m) {
  if (channelReady) return;
  channelReady = true;
  // Importance 4 = high: heads-up alert with sound and vibration. Matches default_notification_channel_id.
  await m.createChannel({ id: 'orders', name: 'Orders', description: 'Order updates and new orders', importance: 4, visibility: 1, vibration: true, lights: true }).catch(() => {});
}

/** Asks for permission if needed (call from a tap) and returns { perm, token }. */
export async function nativePushToken({ ask = true } = {}) {
  const m = await fm();
  let r = await m.checkPermissions();
  if (r.receive !== 'granted' && ask) r = await m.requestPermissions();
  perm = norm(r.receive);
  if (perm !== 'granted') return { perm, token: null };
  await ensureChannel(m);
  const { token } = await m.getToken();
  return { perm, token: token || null };
}

/** Removes this phone's token so it gets no more alerts. */
export async function nativePushOff() {
  try { await (await fm()).deleteToken(); } catch { /* the saved copy is removed by the caller */ }
}

let started = false;
/** Once per page: a tapped notification opens its link inside the app; Back closes sheets first. */
export async function startNativeApp({ closeTop, back } = {}) {
  if (!NATIVE || started) return;
  started = true;
  refreshNativePermission();
  fm().then(m => m.addListener('notificationActionPerformed', (e) => {
    const url = e?.notification?.data?.url;
    if (!url) return;
    try {
      const to = new URL(url, location.href);
      if (to.origin === location.origin) location.href = to.href;
    } catch { /* ignore a bad link */ }
  })).catch(() => {});
  try {
    const { App } = await import('@capacitor/app');
    App.addListener('backButton', ({ canGoBack }) => {
      if (closeTop && closeTop()) return;
      if (back && back()) return;
      if (canGoBack) history.back(); else App.exitApp();
    });
    // Coming back to the app after changing the setting in Android settings.
    App.addListener('resume', () => { refreshNativePermission(); });
  } catch { /* plugin missing in an old build: the system default (exit) applies */ }
}
