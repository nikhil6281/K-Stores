// Outbound messages: OTP delivery (WhatsApp Cloud API -> Twilio SMS) and FCM push.
// OTP values are never logged.
import { getServiceAccessToken } from './google.js';

const GRAPH = 'https://graph.facebook.com/v21.0';

function e164(phone10) { return `91${phone10}`; }

async function body(res) { try { return await res.json(); } catch { return {}; } }

const TEXT = {
  login: (c) => `Your Sri Sai Stores login code is ${c}. It is valid for 5 minutes. Do not share it with anyone.`,
  order: (c) => `Your Sri Sai Stores order confirmation code is ${c}. It is valid for 10 minutes.`,
  delivery: (c) => `Your Sri Sai delivery partner has arrived. Share delivery code ${c} only after you receive your order. Valid for 15 minutes.`
};

/**
 * Sends a one-time code. purpose: 'login' | 'order' | 'delivery'.
 * Returns { success, method } or { success:false, error } (error never contains the code).
 */
export async function sendOtpMessage(env, phone10, code, purpose, fetchImpl = fetch) {
  const errors = [];
  const token = env.WHATSAPP_ACCESS_TOKEN && String(env.WHATSAPP_ACCESS_TOKEN).trim();
  const phoneId = env.WHATSAPP_PHONE_NUMBER_ID && String(env.WHATSAPP_PHONE_NUMBER_ID).trim();
  const to = e164(phone10);

  if (token && phoneId) {
    const templateName = (purpose === 'delivery' && env.WHATSAPP_DELIVERY_TEMPLATE_NAME) || env.WHATSAPP_TEMPLATE_NAME || 'sri_sai_login_otp';
    const lang = env.WHATSAPP_TEMPLATE_LANG || 'en';
    const send = (payload) => fetchImpl(`${GRAPH}/${phoneId}/messages`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload })
    });
    // 1) Approved authentication template (with copy-code / URL button variants)
    for (const button of [
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'copy_code', index: '0', parameters: [{ type: 'coupon_code', coupon_code: code }] },
      null
    ]) {
      try {
        const components = [{ type: 'body', parameters: [{ type: 'text', text: code }] }];
        if (button) components.push(button);
        const res = await send({ type: 'template', template: { name: templateName, language: { code: lang }, components } });
        const data = await body(res);
        if (res.ok && data?.messages?.[0]?.id) return { success: true, method: 'whatsapp_template' };
        errors.push(`template:${data?.error?.code || res.status}`);
        if (data?.error?.code !== 100 && data?.error?.code !== 132000 && data?.error?.code !== 132012) break;
      } catch (e) { errors.push(`template:exception`); break; }
    }
    // 2) Free-form text (works only inside a 24h customer service window)
    try {
      const res = await send({ type: 'text', text: { body: TEXT[purpose](code) } });
      const data = await body(res);
      if (res.ok && data?.messages?.[0]?.id) return { success: true, method: 'whatsapp_text' };
      errors.push(`text:${data?.error?.code || res.status}`);
    } catch { errors.push('text:exception'); }
  } else {
    errors.push('whatsapp:not_configured');
  }

  // 3) Twilio SMS fallback
  const sid = env.TWILIO_ACCOUNT_SID, tok = env.TWILIO_AUTH_TOKEN;
  const from = env.TWILIO_PHONE_NUMBER, msid = env.TWILIO_MESSAGING_SERVICE_SID;
  if (sid && tok && (from || msid)) {
    try {
      const form = new URLSearchParams({ To: `+${to}`, Body: TEXT[purpose](code) });
      if (msid) form.set('MessagingServiceSid', msid); else form.set('From', from.startsWith('+') ? from : `+${from}`);
      const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST', headers: { Authorization: `Basic ${btoa(`${sid}:${tok}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString()
      });
      const data = await body(res);
      if (res.ok && data?.sid) return { success: true, method: 'sms' };
      errors.push(`sms:${data?.code || res.status}`);
    } catch { errors.push('sms:exception'); }
  } else {
    errors.push('sms:not_configured');
  }
  console.warn(`[otp] delivery failed purpose=${purpose} to=••${phone10.slice(-3)} ${errors.join(',')}`);
  return { success: false, error: errors.join(',') };
}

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
