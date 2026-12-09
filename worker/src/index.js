// Cloudflare Worker entry point for the Sri Sai API.
import { createApp } from './app.js';
import { createRtdb } from './lib/rtdb.js';
import { verifyFirebaseIdToken, verifyAppCheckToken, getServiceAccessToken } from './lib/google.js';
import { sendPush } from './lib/messaging.js';
import { createIdentity } from './lib/identity.js';

function buildDeps(env, ectx) {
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
    sendPush: (token, payload) => sendPush(env, token, payload),
    deleteAuthUser: (uid) => identity.deleteUser(uid),
    findUserByEmail: (email) => identity.findUserByEmail(email),
    getAuthUser: (uid) => identity.getUser(uid),
    // Notifications run after the response is sent.
    waitUntil: ectx && typeof ectx.waitUntil === 'function' ? (p) => ectx.waitUntil(p) : null
  };
}

export default {
  fetch(request, env, ectx) { return createApp(buildDeps(env, ectx)).fetch(request); },
  scheduled(event, env, ctx) { ctx.waitUntil(createApp(buildDeps(env)).scheduled()); }
};
