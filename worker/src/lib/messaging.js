// Outbound messages: FCM push notifications. (WhatsApp/SMS codes were removed.)
import { getServiceAccessToken } from './google.js';

export async function sendPush(env, fcmToken, p, fetchImpl = fetch) {
  const accessToken = await getServiceAccessToken(env, fetchImpl);
  const tag = p.tag || 'sri-sai';
  return fetchImpl(`https://fcm.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/messages:send`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ message: {
      token: fcmToken,
      notification: { title: p.title, body: p.body },
      data: { title: p.title, body: p.body, url: p.url || './', orderId: String(p.orderId || ''), offerId: String(p.offerId || ''), tag, type: p.type || 'order_update' },
      webpush: { fcm_options: { link: p.url || './' }, notification: { title: p.title, body: p.body, icon: './icon-192.png', badge: './assets/logo/badge-96.png', tag, renotify: true } }
    } })
  });
}
