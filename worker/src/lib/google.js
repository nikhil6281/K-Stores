// Google / Firebase cryptography: ID token verification, service-account OAuth, custom tokens.
import { b64url, b64urlToBytes } from './util.js';

const SECURETOKEN_JWKS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const APPCHECK_JWKS = 'https://firebaseappcheck.googleapis.com/v1/jwks';

const jwksCache = new Map(); // url -> { keys: Map(kid -> CryptoKey), exp }

async function getJwks(url, fetchImpl = fetch) {
  const c = jwksCache.get(url);
  if (c && c.exp > Date.now()) return c.keys;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
  const body = await res.json();
  const keys = new Map();
  for (const jwk of body.keys || []) {
    if (!jwk.kid) continue;
    keys.set(jwk.kid, await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  const m = /max-age=(\d+)/.exec(res.headers.get('cache-control') || '');
  jwksCache.set(url, { keys, exp: Date.now() + Math.min(Number(m ? m[1] : 3600), 21600) * 1000 });
  return keys;
}

function decodeJson(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

/** Verifies an RS256 JWT against a JWKS. Returns the payload or null. */
export async function verifyRs256Jwt(token, jwksUrl, checks, fetchImpl) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try { header = decodeJson(parts[0]); payload = decodeJson(parts[1]); } catch { return null; }
  if (header.alg !== 'RS256' || !header.kid) return null;
  let keys = await getJwks(jwksUrl, fetchImpl);
  let key = keys.get(header.kid);
  if (!key) { jwksCache.delete(jwksUrl); keys = await getJwks(jwksUrl, fetchImpl); key = keys.get(header.kid); }
  if (!key) return null;
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
  if (typeof payload.iat === 'number' && payload.iat > now + 300) return null;
  return checks(payload) ? payload : null;
}

/** Verifies a Firebase Auth ID token (signature, expiry, audience, issuer). */
export async function verifyFirebaseIdToken(token, projectId, fetchImpl) {
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID is not configured');
  const p = await verifyRs256Jwt(token, SECURETOKEN_JWKS, (c) =>
    c.aud === projectId &&
    c.iss === `https://securetoken.google.com/${projectId}` &&
    typeof c.sub === 'string' && c.sub.length > 0 && c.sub.length <= 128 &&
    (typeof c.auth_time !== 'number' || c.auth_time <= Math.floor(Date.now() / 1000) + 300), fetchImpl);
  if (!p) return null;
  return { uid: p.sub, email: p.email || '', emailVerified: p.email_verified === true, phone: p.phone_number || p.ssPhone || '', signInProvider: p.firebase?.sign_in_provider || '' };
}

/** Verifies a Firebase App Check token. */
export async function verifyAppCheckToken(token, projectNumber, fetchImpl) {
  return !!(await verifyRs256Jwt(token, APPCHECK_JWKS, (c) =>
    Array.isArray(c.aud) && c.aud.includes(`projects/${projectNumber}`) &&
    c.iss === `https://firebaseappcheck.googleapis.com/${projectNumber}`, fetchImpl));
}

// ---- Service account signing ----
let signingKeyCache = null;
async function signingKey(privateKeyPem) {
  if (signingKeyCache && signingKeyCache.pem === privateKeyPem) return signingKeyCache.key;
  const clean = String(privateKeyPem).replace(/\\n/g, '\n').replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(clean), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der.buffer, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  signingKeyCache = { pem: privateKeyPem, key };
  return key;
}

async function signJwt(payload, privateKeyPem) {
  const input = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await signingKey(privateKeyPem), new TextEncoder().encode(input));
  return `${input}.${b64url(sig)}`;
}

let accessTokenCache = { token: null, exp: 0 };
export async function getServiceAccessToken(env, fetchImpl = fetch) {
  const now = Math.floor(Date.now() / 1000);
  if (accessTokenCache.token && now < accessTokenCache.exp - 120) return accessTokenCache.token;
  if (!env.FIREBASE_CLIENT_EMAIL || !env.FIREBASE_PRIVATE_KEY) throw new Error('Service account secrets are not configured');
  const assertion = await signJwt({
    iss: env.FIREBASE_CLIENT_EMAIL,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/identitytoolkit',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
  }, env.FIREBASE_PRIVATE_KEY);
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${assertion}`
  });
  if (!res.ok) throw new Error(`Google OAuth token error ${res.status}`);
  const data = await res.json();
  accessTokenCache = { token: data.access_token, exp: now + (data.expires_in || 3600) };
  return accessTokenCache.token;
}

export async function mintCustomToken(env, uid, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({
    iss: env.FIREBASE_CLIENT_EMAIL, sub: env.FIREBASE_CLIENT_EMAIL,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: now, exp: now + 3600, uid, claims
  }, env.FIREBASE_PRIVATE_KEY);
}
