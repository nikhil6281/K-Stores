// Cloudflare Worker entry point for the Sri Sai API.
import { createApp } from './app.js';
import { createRtdb } from './lib/rtdb.js';
import { verifyFirebaseIdToken, verifyAppCheckToken, getServiceAccessToken, mintCustomToken } from './lib/google.js';
import { sendOtpMessage, sendPush } from './lib/messaging.js';
import { sha256Hex } from './lib/util.js';

function buildDeps(env) {
  const db = createRtdb({
    baseUrl: env.FIREBASE_DATABASE_URL || `https://${env.FIREBASE_PROJECT_ID}-default-rtdb.firebaseio.com`,
    getAuthHeader: async () => `Bearer ${await getServiceAccessToken(env)}`
  });
  return {
    env, db,
    now: () => Date.now(),
    verifyIdToken: (t) => verifyFirebaseIdToken(t, env.FIREBASE_PROJECT_ID),
    verifyAppCheck: env.FIREBASE_PROJECT_NUMBER ? (t) => verifyAppCheckToken(t, env.FIREBASE_PROJECT_NUMBER) : null,
    mintCustomToken: (uid, claims) => mintCustomToken(env, uid, claims),
    sendOtp: (p10, code, purpose) => sendOtpMessage(env, p10, code, purpose),
    sendPush: (token, payload) => sendPush(env, token, payload),
    async deleteAuthUser(uid) {
      const t = await getServiceAccessToken(env);
      const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:delete`, {
        method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ localId: uid })
      });
      if (!r.ok) throw new Error(`accounts:delete ${r.status}`);
    },
    async lookupOrCreateEmailUser(email) {
      const t = await getServiceAccessToken(env);
      const h = { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' };
      const base = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}`;
      const look = await fetch(`${base}/accounts:lookup`, { method: 'POST', headers: h, body: JSON.stringify({ email: [email] }) });
      if (look.ok) { const d = await look.json(); if (d.users && d.users[0]) return d.users[0].localId; }
      const mk = await fetch(`${base}/accounts`, { method: 'POST', headers: h, body: JSON.stringify({ email, emailVerified: true }) });
      if (mk.ok) { const d = await mk.json(); if (d.localId) return d.localId; }
      return 'usr_' + (await sha256Hex(email)).slice(0, 24);
    },
    async sendEmailCode(email, code) {
      if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY not configured');
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.EMAIL_FROM || 'Sri Sai Stores <onboarding@resend.dev>', to: [email], subject: 'Your Sri Sai staff sign-in code',
          text: `Your Sri Sai staff sign-in code is ${code}. It is valid for 10 minutes. Do not share it with anyone.` })
      });
      if (!r.ok) throw new Error(`resend ${r.status}`);
    }
  };
}

export default {
  fetch(request, env) { return createApp(buildDeps(env)).fetch(request); },
  scheduled(event, env, ctx) { ctx.waitUntil(createApp(buildDeps(env)).scheduled()); }
};
