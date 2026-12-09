// Local development / test harness: runs the real API code against the Firebase emulators.
// NEVER used in production: emulator token verification only exists in this file.
import { createApp } from '../../worker/src/app.js';
import { createRtdb } from '../../worker/src/lib/rtdb.js';
import { createIdentity } from '../../worker/src/lib/identity.js';

export const PROJECT = process.env.EMU_PROJECT || 'demo-srisai';
export const DB_HOST = process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000';
export const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
export const NS = `${PROJECT}-default-rtdb`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const identity = createIdentity({ base: `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}`, authHeader: async () => 'Bearer owner' });

export function adminDb() {
  return createRtdb({ baseUrl: `http://${DB_HOST}`, getAuthHeader: async () => 'Bearer owner', extraQuery: `ns=${NS}` });
}

/** Outbox of staff email sign-in codes the API would have sent (visible only to tests / local dev). */
export const outbox = [];

export function buildDevDeps({ env = {}, now } = {}) {
  return {
    env: { FIREBASE_PROJECT_ID: PROJECT, OTP_SEAL_KEY: 'dev-seal-key', ALLOW_DEV_ORIGINS: 'true', ...env },
    db: adminDb(),
    now: now || (() => Date.now()),
    async verifyIdToken(token) {
      // Auth emulator issues unsigned tokens; accept them only here.
      try {
        const [, p] = token.split('.');
        const c = JSON.parse(Buffer.from(p, 'base64url').toString());
        if (c.aud !== PROJECT || c.iss !== `https://securetoken.google.com/${PROJECT}`) return null;
        if (c.exp * 1000 < Date.now()) return null;
        return { uid: c.sub, email: c.email || '', emailVerified: c.email_verified === true, phone: c.phone_number || '', signInProvider: c.firebase?.sign_in_provider || '' };
      } catch { return null; }
    },
    async mintCustomToken(uid, claims) {
      const now = Math.floor(Date.now() / 1000);
      return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: 'dev', sub: 'dev', aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: now, exp: now + 3600, uid, claims })}.`;
    },
    async sendPush() { return { ok: true }; },
    // Same account logic as production, against the Auth emulator.
    deleteAuthUser: (uid) => identity.deleteUser(uid),
    findUserByEmail: (email) => identity.findUserByEmail(email),
    getAuthUser: (uid) => identity.getUser(uid),
    lookupOrCreateEmailUser: (email) => identity.lookupOrCreateEmailUser(email),
    async sendEmailCode(email, code) { outbox.push({ email, code, purpose: 'email', at: Date.now() }); }
  };
}

export function devApp(opts) { return createApp(buildDevDeps(opts)); }

// ---- Auth emulator helpers ----
const idt = (path) => `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/${path}?key=fake-api-key`;

export async function signInWithCustomToken(customToken) {
  const r = await fetch(idt('accounts:signInWithCustomToken'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: customToken, returnSecureToken: true }) });
  const d = await r.json();
  if (!d.idToken) throw new Error('custom token sign-in failed: ' + JSON.stringify(d));
  return d.idToken;
}

/** Email & password sign-up / sign-in against the Auth emulator, as the browser SDK does it. */
export async function passwordAuth(kind, email, password) {
  const r = await fetch(idt(kind === 'signup' ? 'accounts:signUp' : 'accounts:signInWithPassword'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const d = await r.json();
  return { ok: r.ok, idToken: d.idToken, uid: d.localId, error: d.error?.message };
}

/** Creates an Auth emulator user with a chosen uid (admin API). */
export async function createAuthUser(user) {
  const r = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify(user) });
  if (!r.ok) throw new Error('createAuthUser failed: ' + (await r.text()));
  return r.json();
}

/** Creates/signs in an emulator user with a given uid and claims, returns an ID token. */
export async function tokenFor(uid, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const ct = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: 'dev', sub: 'dev', aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: now, exp: now + 3600, uid, claims })}.`;
  return signInWithCustomToken(ct);
}

export async function resetEmulators() {
  await fetch(`http://${DB_HOST}/.json?ns=${NS}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
}

export async function loadRules(rulesJsonText) {
  const r = await fetch(`http://${DB_HOST}/.settings/rules.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: rulesJsonText });
  if (!r.ok) throw new Error('rules load failed: ' + (await r.text()));
}
