// Sign-in endpoints. Everyone signs in with "Continue with Google" (Firebase Authentication in the
// browser or the Android app). There is no phone, PIN, password, email-code, WhatsApp or SMS sign-in.
// Staff access is decided here by verifyStaff, never by the client.
import { json, roleOf, ROLE_PERMS, ROLE_LABELS } from '../app.js';
import { fail } from '../lib/util.js';

// Older sign-in paths (phone + PIN, WhatsApp and email codes). They answer 410 so outdated pages
// and app copies tell the user to refresh and use Google.
const RETIRED = [
  '/api/auth/phone/check', '/api/auth/phone/login',
  '/api/auth/whatsapp/send-otp', '/api/send-whatsapp-otp', '/api/send-otp',
  '/api/auth/whatsapp/verify-otp', '/api/verify-whatsapp-otp', '/api/verify-otp',
  '/api/auth/email-otp/send', '/api/auth/email-otp/verify', '/api/send-email-otp', '/api/verify-email-otp'
];

export function authRoutes(api) {
  const gone = () => fail(410, 'LOGIN_CHANGED', 'Sign-in has changed. Please refresh the page (or update the app) and use Continue with Google.');
  for (const p of RETIRED) api.post(p, gone);
  api.post('/api/worker/verify-staff', verifyStaff);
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
