// Cloudflare Worker entry point for the Sri Sai API.
import { createApp } from './app.js';
import { createRtdb } from './lib/rtdb.js';
import { verifyFirebaseIdToken, verifyAppCheckToken, getServiceAccessToken, mintCustomToken } from './lib/google.js';
import { sendPush } from './lib/messaging.js';
import { createIdentity } from './lib/identity.js';

function buildDeps(env) {
  const db = createRtdb({
    baseUrl: env.FIREBASE_DATABASE_URL || `https://${env.FIREBASE_PROJECT_ID}-default-rtdb.firebaseio.com`,
    getAuthHeader: async () => `Bearer ${await getServiceAccessToken(env)}`
  });
  const identity = createIdentity({
    base: `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}`,
    authHeader: async () => `Bearer ${await getServiceAccessToken(env)}`
  });
  return {
    env, db,
    now: () => Date.now(),
    verifyIdToken: (t) => verifyFirebaseIdToken(t, env.FIREBASE_PROJECT_ID),
    verifyAppCheck: env.FIREBASE_PROJECT_NUMBER ? (t) => verifyAppCheckToken(t, env.FIREBASE_PROJECT_NUMBER) : null,
    mintCustomToken: (uid, claims) => mintCustomToken(env, uid, claims),
    sendPush: (token, payload) => sendPush(env, token, payload),
    deleteAuthUser: (uid) => identity.deleteUser(uid),
    findUserByEmail: (email) => identity.findUserByEmail(email),
    getAuthUser: (uid) => identity.getUser(uid),
    lookupOrCreateEmailUser: (email) => identity.lookupOrCreateEmailUser(email),
    async sendEmailCode(email, code) {
      if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY not configured');
      const text = `Your Sri Sai sign-in code is ${code}.\n\nIt works for 5 minutes. If you did not ask for it, you can ignore this email.\nSri Sai staff will never ask you for this code.`;
      const html = `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;color:#17201c"><h2 style="color:#146c36;margin:0 0 12px">Sri Sai</h2><p>Your sign-in code is</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:8px 0 16px">${code}</p><p style="color:#66726d;font-size:13px">It works for 5 minutes. If you did not ask for it, you can ignore this email. Sri Sai staff will never ask you for this code.</p></div>`;
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.EMAIL_FROM || 'Sri Sai Stores <onboarding@resend.dev>', to: [email], subject: 'Your Sri Sai sign-in code', text, html })
      });
      if (!r.ok) throw new Error(`resend ${r.status}`);
    }
  };
}

export default {
  fetch(request, env) { return createApp(buildDeps(env)).fetch(request); },
  scheduled(event, env, ctx) { ctx.waitUntil(createApp(buildDeps(env)).scheduled()); }
};
