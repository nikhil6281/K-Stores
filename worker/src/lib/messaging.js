// Outbound messages: FCM push notifications. (WhatsApp/SMS codes were removed.)
import { getServiceAccessToken } from './google.js';

/** FCM wants full https links; the app's own links are relative to the site (FRONTEND_URL). */
export function absoluteUrl(env, rel) {
  try {
    const u = new URL(rel, String(env.FRONTEND_URL || 'https://srisaistores.in').replace(/\/?$/, '/'));
    return u.protocol === 'https:' ? u.href : undefined;
  } catch { return undefined; }
}

export async function sendPush(env, fcmToken, p, fetchImpl = fetch) {
  const accessToken = await getServiceAccessToken(env, fetchImpl);
  const tag = p.tag || 'sri-sai';
  const link = absoluteUrl(env, p.url || './');
  return fetchImpl(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ message: {
      token: fcmToken,
      notification: { title: p.title, body: p.body },
      data: { title: p.title, body: p.body, url: p.url || './', orderId: String(p.orderId || ''), offerId: String(p.offerId || ''), tag, type: p.type || 'order_update' },
      webpush: { ...(link ? { fcm_options: { link } } : {}), notification: { title: p.title, body: p.body, icon: absoluteUrl(env, './assets/logo/app-icon-192.png'), badge: absoluteUrl(env, './assets/logo/badge-96.png'), tag, renotify: true } }
    } })
  });
}
