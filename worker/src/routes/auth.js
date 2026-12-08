// Login endpoints: customer phone + 4-digit PIN, staff email code / Google, staff account linking.
// No WhatsApp or SMS codes are used anywhere.
import { json, roleOf, ROLE_PERMS, ROLE_LABELS } from '../app.js';
import { fail, phone10, sha256Hex, hmacHex, randomHex, randomOtp6, constantTimeEqual, cleanText } from '../lib/util.js';

const PIN_MAX_FAILS = 5;
const PIN_LOCK_MS = 15 * 60000;
const WEAK_PINS = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321', '0123', '9876']);
import { rateLimit } from '../lib/ratelimit.js';

/** Stable customer uid for a phone login (unchanged from the original scheme, so existing accounts keep their data). */
export async function phoneUid(p10) {
  return 'usr_p_' + (await sha256Hex(`91${p10}`)).slice(0, 20);
}

export function authRoutes(api) {
  api.post('/api/auth/phone/check', checkPhone);
  api.post('/api/auth/phone/login', pinLogin);
  // Old WhatsApp code endpoints: tell outdated app copies to refresh.
  for (const p of ['/api/auth/whatsapp/send-otp', '/api/send-whatsapp-otp', '/api/send-otp', '/api/auth/whatsapp/verify-otp', '/api/verify-whatsapp-otp', '/api/verify-otp']) {
    api.post(p, () => fail(410, 'LOGIN_CHANGED', 'Sign-in has changed: no code is needed any more. Please refresh the page or update the app.'));
  }
  api.post('/api/send-email-otp', sendEmailOtp);
  api.post('/api/verify-email-otp', verifyEmailOtp);
  api.post('/api/worker/verify-staff', verifyStaff);
}

function pinSecret(env, salt) {
  if (!env.OTP_SEAL_KEY) fail(500, 'CONFIG', 'Sign-in is not configured. Please contact the store.');
  return `${env.OTP_SEAL_KEY}:pin:${salt}`;
}

/** Tells the app which sign-in step to show. Never reveals names or addresses. */
async function checkPhone(ctx) {
  const p10 = phone10(ctx.body.phone || ctx.body.phoneNumber);
  if (!p10) fail(400, 'INVALID_PHONE', 'Please enter a valid 10-digit mobile number.');
  await rateLimit(ctx, 'pin-check-ip', ctx.ip, 60, 3600, 'Too many attempts from this network. Please try again later.');
  const uid = await phoneUid(p10);
  const [profile, pin] = await Promise.all([ctx.db.get(`users/${uid}/profile`), ctx.db.get(`customerPins/${uid}`)]);
  return json({ success: true, hasAccount: !!profile, hasPin: !!(pin && pin.hash) });
}

/**
 * Customer sign-in with phone + 4-digit PIN. First sign-in (new customer, or an existing customer
 * from before PINs) sets the PIN; new customers also give their name. 5 wrong PINs lock it for 15 minutes.
 */
async function pinLogin(ctx) {
  const p10 = phone10(ctx.body.phone || ctx.body.phoneNumber);
  const pin = String(ctx.body.pin || '').trim();
  if (!p10) fail(400, 'INVALID_PHONE', 'Please enter a valid 10-digit mobile number.');
  if (!/^\d{4}$/.test(pin)) fail(400, 'INVALID_PIN', 'Enter your 4-digit PIN.');
  await rateLimit(ctx, 'pin-login-ip', ctx.ip, 40, 3600, 'Too many attempts from this network. Please try again later.');
  const uid = await phoneUid(p10);
  const nowIso = new Date(ctx.nowMs).toISOString();
  const { value: rec, etag } = await ctx.db.getWithEtag(`customerPins/${uid}`);
  const profile = await ctx.db.get(`users/${uid}/profile`);
  let pinSet = false, setName = '';
  if (rec && rec.hash) {
    if (rec.lockedUntil > ctx.nowMs) fail(423, 'PIN_LOCKED', `Too many wrong PINs. Try again in ${Math.ceil((rec.lockedUntil - ctx.nowMs) / 60000)} min, or call the store to reset your PIN.`);
    if (!constantTimeEqual(await hmacHex(pinSecret(ctx.env, rec.salt), pin), rec.hash)) {
      const fails = (rec.fails || 0) + 1;
      const locked = fails >= PIN_MAX_FAILS;
      await ctx.db.putIfMatch(`customerPins/${uid}`, { ...rec, fails: locked ? 0 : fails, lockedUntil: locked ? ctx.nowMs + PIN_LOCK_MS : 0 }, etag);
      if (locked) fail(423, 'PIN_LOCKED', 'Too many wrong PINs. Locked for 15 minutes. Call the store if you forgot your PIN.');
      fail(400, 'WRONG_PIN', `Wrong PIN. ${PIN_MAX_FAILS - fails} attempt(s) left.`, { attemptsLeft: PIN_MAX_FAILS - fails });
    }
    if (rec.fails || rec.lockedUntil) await ctx.db.putIfMatch(`customerPins/${uid}`, { ...rec, fails: 0, lockedUntil: 0 }, etag);
  } else {
    if (WEAK_PINS.has(pin)) fail(400, 'WEAK_PIN', 'That PIN is too easy to guess. Choose a different 4-digit PIN.');
    const name = cleanText(ctx.body.name, 60);
    if (!profile && name.length < 2) fail(400, 'NAME_REQUIRED', 'Please enter your name.');
    const salt = randomHex(16);
    const ok = await ctx.db.createIfAbsent(`customerPins/${uid}`, { hash: await hmacHex(pinSecret(ctx.env, salt), pin), salt, setAt: ctx.nowMs, fails: 0, lockedUntil: 0 });
    if (!ok) fail(409, 'RETRY', 'Please try again.');
    pinSet = true;
    if (!profile || !profile.name) setName = name;
  }
  await ctx.db.patch(`users/${uid}/profile`, {
    uid, phone: `+91${p10}`, role: (profile && profile.role) || 'customer', loginMethod: 'pin', updatedAt: nowIso,
    ...(profile ? {} : { createdAt: nowIso, phoneVerified: false }),
    ...(setName ? { name: setName } : {})
  });
  if (pinSet) await ctx.audit(profile ? 'CUSTOMER_PIN_SET' : 'CUSTOMER_REGISTERED', { actorRole: 'customer', details: `uid ${uid}` });
  // No phone claim: the number was not verified, so it must not grant staff access (see verifyStaff).
  const customToken = await ctx.mintCustomToken(uid, { ssLogin: 'pin' });
  return json({ success: true, customToken, uid, phone: `+91${p10}`, created: !profile, pinSet });
}

async function sendEmailOtp(ctx) {
  const email = cleanText(ctx.body.email, 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'INVALID_EMAIL', 'Please enter a valid email address.');
  await rateLimit(ctx, 'email-otp-ip', ctx.ip, 15, 3600);
  const generic = json({ success: true, message: 'If this email is registered with Sri Sai staff, a sign-in code has been sent.' });
  // Only registered staff may receive email codes (prevents the endpoint being used to spam arbitrary inboxes).
  const staff = await ctx.db.query('staff', { orderBy: 'email', equalTo: email });
  if (!Object.values(staff).some(s => s && s.active === true)) return generic;
  const id = (await sha256Hex(email)).slice(0, 32);
  const prev = await ctx.db.get(`emailOtps/${id}`);
  if (prev && ctx.nowMs - prev.createdAt < 30000) fail(429, 'RATE_LIMITED', 'Please wait 30 seconds before requesting a new code.');
  const inWindow = prev && ctx.nowMs - (prev.windowStart || 0) < 3600000;
  if (inWindow && prev.count >= 5) fail(429, 'RATE_LIMITED', 'Too many requests. Please try again after 1 hour.');
  const code = randomOtp6();
  const salt = randomHex(16);
  await ctx.db.put(`emailOtps/${id}`, { hash: await hmacHex(salt, code), salt, email, createdAt: ctx.nowMs, expiresAt: ctx.nowMs + 10 * 60000, attempts: 0, count: (inWindow ? prev.count : 0) + 1, windowStart: inWindow ? prev.windowStart : ctx.nowMs });
  if (ctx.sendEmailCode) await ctx.sendEmailCode(email, code).catch(e => console.warn('[email-otp] send failed', e.message));
  return generic;
}

async function verifyEmailOtp(ctx) {
  const email = cleanText(ctx.body.email, 120).toLowerCase();
  const code = String(ctx.body.otp || '').trim();
  if (!/^\d{6}$/.test(code)) fail(400, 'INVALID_FORMAT', 'Please enter the 6-digit code.');
  await rateLimit(ctx, 'email-verify-ip', ctx.ip, 40, 3600);
  const id = (await sha256Hex(email)).slice(0, 32);
  const rec = await ctx.db.get(`emailOtps/${id}`);
  if (!rec || !rec.hash || ctx.nowMs > rec.expiresAt) fail(400, 'EXPIRED', 'Code expired or not found. Please request a new code.');
  if (!constantTimeEqual(await hmacHex(rec.salt, code), rec.hash)) {
    const n = (rec.attempts || 0) + 1;
    if (n >= 5) { await ctx.db.remove(`emailOtps/${id}`); fail(429, 'RATE_LIMITED', 'Too many wrong attempts. Please request a new code.'); }
    await ctx.db.put(`emailOtps/${id}/attempts`, n);
    fail(400, 'INCORRECT_CODE', `Incorrect code. ${5 - n} attempt(s) left.`);
  }
  await ctx.db.remove(`emailOtps/${id}`);
  const uid = await ctx.lookupOrCreateEmailUser(email);
  const customToken = await ctx.mintCustomToken(uid, { email, email_verified: true });
  return json({ success: true, customToken, uid, email });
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
  if (!rec || rec.active !== true) fail(403, 'STAFF_NOT_FOUND', 'This account is not registered as active Sri Sai staff. Please contact the store owner.');
  const role = roleOf(rec);
  if (!rec.roleKey) await ctx.db.put(`staff/${u.uid}/roleKey`, role);
  await ctx.db.put(`staff/${u.uid}/lastLogin`, new Date(ctx.nowMs).toISOString());
  return json({ success: true, isStaff: true, isAdmin: false, role, roleLabel: ROLE_LABELS[role], name: rec.name || 'Staff', uid: u.uid, permissions: ROLE_PERMS[role] });
}
