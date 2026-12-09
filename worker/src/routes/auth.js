// Sign-in endpoints. Everyone signs in with Firebase Auth: Google, email & password (handled by
// Firebase in the browser), or a 6-digit code this API emails (Email OTP). There is no phone,
// PIN, WhatsApp or SMS sign-in. Staff access is decided by verifyStaff, never by the client.
import { json, roleOf, ROLE_PERMS, ROLE_LABELS } from '../app.js';
import { fail, sha256Hex, hmacHex, randomHex, randomOtp6, constantTimeEqual, cleanText } from '../lib/util.js';
import { rateLimit } from '../lib/ratelimit.js';

export const OTP_TTL_MS = 5 * 60000;       // a code works for 5 minutes
export const OTP_RESEND_MS = 60000;        // a new code can be requested after 60 seconds
export const OTP_MAX_ATTEMPTS = 5;         // wrong tries before the code is thrown away
const OTP_MAX_PER_HOUR = 5;                // codes per email address per hour
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const normEmail = (v) => cleanText(v, 120).toLowerCase();
const otpId = async (email) => (await sha256Hex(email)).slice(0, 32);
// The server secret is mixed into the code hash, so reading the database alone is not enough to
// recover a live code by trying all one million.
const codeHash = (ctx, salt, code) => hmacHex(`${ctx.env.OTP_SEAL_KEY || ''}:${salt}`, code);

export function authRoutes(api) {
  // Old phone / PIN / WhatsApp endpoints: tell outdated pages and app copies to refresh.
  const gone = () => fail(410, 'LOGIN_CHANGED', 'Sign-in has changed. Please refresh the page (or update the app) and sign in with Google or your email.');
  for (const p of ['/api/auth/phone/check', '/api/auth/phone/login', '/api/auth/whatsapp/send-otp', '/api/send-whatsapp-otp', '/api/send-otp', '/api/auth/whatsapp/verify-otp', '/api/verify-whatsapp-otp', '/api/verify-otp']) api.post(p, gone);
  api.post('/api/auth/email-otp/send', sendEmailOtp);
  api.post('/api/auth/email-otp/verify', verifyEmailOtp);
  // Older staff paths kept as aliases.
  api.post('/api/send-email-otp', (ctx) => { ctx.body.portal = 'staff'; return sendEmailOtp(ctx); });
  api.post('/api/verify-email-otp', verifyEmailOtp);
  api.post('/api/worker/verify-staff', verifyStaff);
}

/** True when this email belongs to the owner or an active staff member (or an unused staff invite). */
async function isStaffEmail(ctx, email) {
  const staff = await ctx.db.query('staff', { orderBy: 'email', equalTo: email });
  if (Object.values(staff).some(s => s && s.active === true)) return true;
  const uid = ctx.findUserByEmail ? await ctx.findUserByEmail(email) : null;
  if (!uid) return false;
  if ((await ctx.db.get(`admins/${uid}`)) === true) return true;
  return (await ctx.db.get(`staff/${uid}/active`)) === true;
}

/**
 * Emails a 6-digit sign-in code. portal "customer": anyone may ask (new accounts are created on verify).
 * portal "staff": a code is sent only to staff emails, but the reply is the same either way.
 */
async function sendEmailOtp(ctx) {
  const portal = ctx.body.portal === 'customer' ? 'customer' : 'staff';
  const email = normEmail(ctx.body.email);
  if (!EMAIL_RE.test(email)) fail(400, 'INVALID_EMAIL', 'Please enter a valid email address.');
  await rateLimit(ctx, 'email-otp-ip', ctx.ip, 20, 3600, 'Too many codes requested from this network. Please try again later.');
  const timing = { expiresInSec: OTP_TTL_MS / 1000, resendInSec: OTP_RESEND_MS / 1000 };
  const generic = json({ success: true, ...timing, message: 'If this email belongs to Sri Sai staff, a sign-in code has been sent.' });
  if (portal === 'staff' && !(await isStaffEmail(ctx, email))) return generic;

  const id = await otpId(email);
  const prev = await ctx.db.get(`emailOtps/${id}`);
  if (prev && ctx.nowMs - prev.createdAt < OTP_RESEND_MS) {
    const wait = Math.ceil((OTP_RESEND_MS - (ctx.nowMs - prev.createdAt)) / 1000);
    fail(429, 'RESEND_TOO_SOON', `Please wait ${wait} seconds before asking for a new code.`, { retryAfterSec: wait });
  }
  const inWindow = prev && ctx.nowMs - (prev.windowStart || 0) < 3600000;
  if (inWindow && prev.count >= OTP_MAX_PER_HOUR) fail(429, 'TOO_MANY_CODES', 'Too many codes for this email. Please try again in an hour, or use another sign-in method.');
  const code = randomOtp6();
  const salt = randomHex(16);
  await ctx.db.put(`emailOtps/${id}`, {
    hash: await codeHash(ctx, salt, code), salt, email, portal, createdAt: ctx.nowMs, expiresAt: ctx.nowMs + OTP_TTL_MS, attempts: 0,
    count: (inWindow ? prev.count : 0) + 1, windowStart: inWindow ? prev.windowStart : ctx.nowMs
  });
  let sent = true;
  if (ctx.sendEmailCode) await ctx.sendEmailCode(email, code).catch((e) => { sent = false; console.warn('[email-otp] send failed', e.message); });
  else sent = false;
  if (portal === 'staff') return generic;
  if (!sent) {
    await ctx.db.remove(`emailOtps/${id}`);
    fail(502, 'EMAIL_NOT_SENT', 'We could not send the email right now. Please try again, or continue with Google.');
  }
  return json({ success: true, ...timing, message: `We sent a 6-digit code to ${email}.` });
}

async function verifyEmailOtp(ctx) {
  const email = normEmail(ctx.body.email);
  const code = String(ctx.body.otp ?? ctx.body.code ?? '').trim();
  if (!EMAIL_RE.test(email)) fail(400, 'INVALID_EMAIL', 'Please enter a valid email address.');
  if (!/^\d{6}$/.test(code)) fail(400, 'INVALID_FORMAT', 'Please enter the 6-digit code.');
  await rateLimit(ctx, 'email-verify-ip', ctx.ip, 40, 3600, 'Too many attempts from this network. Please try again later.');
  const id = await otpId(email);
  const { value: rec, etag } = await ctx.db.getWithEtag(`emailOtps/${id}`);
  if (!rec || !rec.hash || ctx.nowMs > rec.expiresAt) fail(400, 'CODE_EXPIRED', 'This code has expired or was already used. Please ask for a new code.');
  if (!constantTimeEqual(await codeHash(ctx, rec.salt, code), rec.hash)) {
    const n = (rec.attempts || 0) + 1;
    if (n >= OTP_MAX_ATTEMPTS) {
      await ctx.db.remove(`emailOtps/${id}`);
      fail(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong codes. Please ask for a new code.');
    }
    await ctx.db.putIfMatch(`emailOtps/${id}`, { ...rec, attempts: n }, etag);
    fail(400, 'INCORRECT_CODE', `Incorrect code. ${OTP_MAX_ATTEMPTS - n} attempt(s) left.`, { attemptsLeft: OTP_MAX_ATTEMPTS - n });
  }
  // Single use: only the request that removes the record wins.
  if (!(await ctx.db.putIfMatch(`emailOtps/${id}`, null, etag)).ok) fail(400, 'CODE_EXPIRED', 'This code was already used. Please ask for a new code.');
  // Finds the Firebase user with this email (Google or password account) or creates one, marks the
  // email verified, and removes any password set by someone who never proved they own the email.
  const { uid, created } = await ctx.lookupOrCreateEmailUser(email);
  const customToken = await ctx.mintCustomToken(uid, { ssLogin: 'email_otp' });
  if (created) await ctx.audit('ACCOUNT_CREATED_EMAIL_OTP', { actorRole: rec.portal === 'staff' ? 'staff' : 'customer', details: `uid ${uid}` });
  return json({ success: true, customToken, uid, email, created });
}

/** Links a signed-in account to its staff invite (by verified email only) and returns the staff profile. */
async function verifyStaff(ctx) {
  const u = ctx.requireUser();
  if ((await ctx.db.get(`admins/${u.uid}`)) === true) {
    const s = await ctx.db.get(`staff/${u.uid}`);
    return json({ success: true, isStaff: true, isAdmin: true, role: 'owner', roleLabel: ROLE_LABELS.owner, name: (s && s.name) || 'Owner', uid: u.uid, permissions: ROLE_PERMS.owner });
  }
  let rec = await ctx.db.get(`staff/${u.uid}`);
  if (!rec) {
    const email = u.emailVerified ? String(u.email || '').toLowerCase() : '';
    const all = await ctx.db.get('staff') || {};
    let match = null;
    for (const [k, s] of Object.entries(all)) {
      if (!s || s.linkedUid || !k.startsWith('staff_inv_')) continue; // only unused invites can be linked
      if (email && String(s.email || '').toLowerCase() === email) { match = [k, s]; break; }
    }
    if (match) {
      const [k, s] = match;
      rec = { ...s, roleKey: roleOf(s), linkedKey: k, linkedAt: ctx.nowMs, email: s.email || u.email || '', phone: s.phone || '' };
      delete rec.linkedUid;
      await ctx.db.update({ [`staff/${u.uid}`]: rec, [`staff/${k}/linkedUid`]: u.uid, [`staff/${k}/active`]: false });
      await ctx.audit('STAFF_ACCOUNT_LINKED', { staffUid: u.uid, details: `Invite ${k} linked`, actorRole: 'staff' });
    }
  }
  if (!rec || rec.active !== true) fail(403, 'UNAUTHORIZED', 'Unauthorized access: this account is not registered as active Sri Sai staff. Please contact the store owner.');
  const role = roleOf(rec);
  if (!rec.roleKey) await ctx.db.put(`staff/${u.uid}/roleKey`, role);
  await ctx.db.put(`staff/${u.uid}/lastLogin`, new Date(ctx.nowMs).toISOString());
  return json({ success: true, isStaff: true, isAdmin: false, role, roleLabel: ROLE_LABELS[role], name: rec.name || 'Staff', uid: u.uid, permissions: ROLE_PERMS[role] });
}
