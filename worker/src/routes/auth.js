// Login endpoints: WhatsApp/SMS phone OTP (customers and staff), email OTP (staff), staff account linking.
import { json, roleOf, ROLE_PERMS, ROLE_LABELS } from '../app.js';
import { fail, phone10, sha256Hex, hmacHex, randomHex, randomOtp6, constantTimeEqual, cleanText } from '../lib/util.js';
import { rateLimit } from '../lib/ratelimit.js';

/** Stable customer uid for a phone login (unchanged from the original scheme, so existing accounts keep their data). */
export async function phoneUid(p10) {
  return 'usr_p_' + (await sha256Hex(`91${p10}`)).slice(0, 20);
}

function reviewerMatch(env, p10, code) {
  // Optional Google Play review account. Disabled unless BOTH secrets are set. Never hard-coded.
  const rp = phone10(env.REVIEWER_PHONE || '');
  const rc = String(env.REVIEWER_OTP || '');
  if (!rp || !/^\d{6}$/.test(rc) || rp !== p10) return null;
  return code === undefined ? true : constantTimeEqual(code, rc);
}

export function authRoutes(api) {
  const sendPaths = ['/api/auth/whatsapp/send-otp', '/api/send-whatsapp-otp', '/api/send-otp'];
  const verifyPaths = ['/api/auth/whatsapp/verify-otp', '/api/verify-whatsapp-otp', '/api/verify-otp'];
  for (const p of sendPaths) api.post(p, sendPhoneOtp);
  for (const p of verifyPaths) api.post(p, verifyPhoneOtp);
  api.post('/api/send-email-otp', sendEmailOtp);
  api.post('/api/verify-email-otp', verifyEmailOtp);
  api.post('/api/worker/verify-staff', verifyStaff);
}

async function sendPhoneOtp(ctx) {
  const p10 = phone10(ctx.body.phone || ctx.body.phoneNumber);
  if (!p10) fail(400, 'INVALID_PHONE', 'Please enter a valid 10-digit mobile number.');
  await rateLimit(ctx, 'otp-ip', ctx.ip, 20, 3600, 'Too many code requests from this network. Please try again later.');
  if (reviewerMatch(ctx.env, p10)) return json({ success: true, message: 'Code sent', method: 'whatsapp' });

  const id = (await sha256Hex(`91${p10}`)).slice(0, 32);
  const prev = await ctx.db.get(`whatsappOtps/${id}`);
  if (prev && ctx.nowMs - (prev.createdAt || 0) < 30000) {
    fail(429, 'RATE_LIMITED', `Please wait ${Math.ceil((30000 - (ctx.nowMs - prev.createdAt)) / 1000)} seconds before requesting a new code.`);
  }
  const inWindow = prev && ctx.nowMs - (prev.windowStart || 0) < 15 * 60000;
  const count = inWindow ? (prev.requestCount || 0) : 0;
  if (count >= 3) fail(429, 'RATE_LIMITED', 'Too many code requests. Please wait 15 minutes and try again.');
  const code = randomOtp6();
  const salt = randomHex(16);
  await ctx.db.put(`whatsappOtps/${id}`, {
    hash: await hmacHex(salt, code), salt, createdAt: ctx.nowMs, expiresAt: ctx.nowMs + 5 * 60000,
    attempts: 0, requestCount: count + 1, windowStart: inWindow ? prev.windowStart : ctx.nowMs
  });
  const sent = await ctx.sendOtp(p10, code, 'login');
  if (!sent.success) {
    await ctx.db.remove(`whatsappOtps/${id}`).catch(() => {});
    fail(502, 'OTP_SEND_FAILED', 'We could not send the code right now. Please try again in a minute or call the store.');
  }
  return json({ success: true, message: sent.method === 'sms' ? 'Code sent by SMS' : 'Code sent on WhatsApp', method: sent.method });
}

async function verifyPhoneOtp(ctx) {
  const p10 = phone10(ctx.body.phone || ctx.body.phoneNumber);
  const code = String(ctx.body.otp || '').trim();
  if (!p10) fail(400, 'INVALID_PHONE', 'Please enter a valid 10-digit mobile number.');
  if (!/^\d{6}$/.test(code)) fail(400, 'INVALID_FORMAT', 'Please enter the 6-digit code.');
  await rateLimit(ctx, 'otp-verify-ip', ctx.ip, 40, 3600);

  const reviewer = reviewerMatch(ctx.env, p10, code);
  if (reviewer === false) fail(400, 'INCORRECT_CODE', 'Incorrect code.');
  if (reviewer !== true) {
    const id = (await sha256Hex(`91${p10}`)).slice(0, 32);
    const rec = await ctx.db.get(`whatsappOtps/${id}`);
    if (!rec || !rec.hash) fail(400, 'NOT_FOUND', 'Code expired. Please request a new code.');
    if (ctx.nowMs > rec.expiresAt) { await ctx.db.remove(`whatsappOtps/${id}`); fail(400, 'EXPIRED', 'Code expired. Please request a new code.'); }
    if (!constantTimeEqual(await hmacHex(rec.salt, code), rec.hash)) {
      const n = (rec.attempts || 0) + 1;
      if (n >= 3) { await ctx.db.remove(`whatsappOtps/${id}`); fail(429, 'RATE_LIMITED', 'Too many wrong attempts. Please request a new code.'); }
      await ctx.db.put(`whatsappOtps/${id}/attempts`, n);
      fail(400, 'INCORRECT_CODE', `Incorrect code. ${3 - n} attempt(s) left.`);
    }
    await ctx.db.remove(`whatsappOtps/${id}`); // single use
  }
  const uid = await phoneUid(p10);
  const existing = await ctx.db.get(`users/${uid}/profile`);
  await ctx.db.patch(`users/${uid}/profile`, {
    uid, phone: `+91${p10}`, phoneVerified: true, role: (existing && existing.role) || 'customer',
    updatedAt: new Date(ctx.nowMs).toISOString(), ...(existing ? {} : { createdAt: new Date(ctx.nowMs).toISOString() })
  });
  const customToken = await ctx.mintCustomToken(uid, { ssPhone: `+91${p10}` });
  return json({ success: true, customToken, uid, phone: `+91${p10}` });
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

/** Links a signed-in account to its staff invite (by verified email or phone) and returns the staff profile. */
async function verifyStaff(ctx) {
  const u = ctx.requireUser();
  if ((await ctx.db.get(`admins/${u.uid}`)) === true) {
    const s = await ctx.db.get(`staff/${u.uid}`);
    return json({ success: true, isStaff: true, isAdmin: true, role: 'owner', roleLabel: ROLE_LABELS.owner, name: (s && s.name) || 'Owner', uid: u.uid, permissions: ROLE_PERMS.owner });
  }
  let rec = await ctx.db.get(`staff/${u.uid}`);
  if (!rec) {
    const p10 = phone10(u.phone);
    const email = u.emailVerified ? String(u.email || '').toLowerCase() : '';
    const all = await ctx.db.get('staff') || {};
    let match = null;
    for (const [k, s] of Object.entries(all)) {
      if (!s || s.linkedUid || !k.startsWith('staff_inv_')) continue; // only unused invites can be linked
      if ((email && String(s.email || '').toLowerCase() === email) || (p10 && phone10(s.phone) === p10)) { match = [k, s]; break; }
    }
    if (match) {
      const [k, s] = match;
      rec = { ...s, roleKey: roleOf(s), linkedKey: k, linkedAt: ctx.nowMs, email: s.email || u.email || '', phone: s.phone || (p10 || '') };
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
