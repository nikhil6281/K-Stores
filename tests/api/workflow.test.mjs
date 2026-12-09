// End-to-end API workflow tests against the Firebase emulators (real rules + real API code).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fresh, call, tok, db, lastEmailCode, deliveryCode, customerToken, cartBody, placeOrder, readyAtDoor, clockTick, CUSTOMER, CUSTOMER_B, getApp, signInWithCustomToken, passwordAuth, createAuthUser } from './helpers.mjs';

before(fresh);

// ---------------- Sign-in (Firebase Auth: Google, email & password, email code) ----------------
const otpRec = async (email) => Object.values((await db.get('emailOtps')) || {}).find(r => r.email === email) || null;
const legacyPhoneUid = (p10) => 'usr_p_' + createHash('sha256').update(`91${p10}`).digest('hex').slice(0, 20);

test('customer email code: 6 digits, 5-minute expiry, 60-second resend cooldown, single use, account created', async () => {
  await db.remove('rateLimits');
  const email = 'asha.customer@example.com';
  const s1 = await call('/api/auth/email-otp/send', { body: { email: 'Asha.Customer@Example.com ', portal: 'customer' } });
  assert.equal(s1.status, 200); assert.equal(s1.data.expiresInSec, 300); assert.equal(s1.data.resendInSec, 60);
  const code = lastEmailCode(email);
  assert.match(code, /^\d{6}$/, 'email is normalised and a 6-digit code is sent');
  const rec = await otpRec(email);
  assert.ok(rec.hash && rec.salt && !JSON.stringify(rec).includes(code), 'only a salted hash is stored');
  assert.equal(rec.expiresAt - rec.createdAt, 5 * 60000);
  const again = await call('/api/auth/email-otp/send', { body: { email, portal: 'customer' } });
  assert.equal(again.status, 429); assert.equal(again.data.code, 'RESEND_TOO_SOON');
  assert.ok(again.data.retryAfterSec > 0 && again.data.retryAfterSec <= 60);
  assert.equal(lastEmailCode(email), code, 'no new code during the cooldown');
  const v = await call('/api/auth/email-otp/verify', { body: { email, otp: code } });
  assert.equal(v.status, 200); assert.equal(v.data.created, true); assert.ok(v.data.customToken);
  const idToken = await signInWithCustomToken(v.data.customToken);
  assert.ok(idToken, 'the custom token signs in');
  assert.equal(await otpRec(email), null, 'code removed after use');
  assert.equal((await call('/api/auth/email-otp/verify', { body: { email, otp: code } })).data.code, 'CODE_EXPIRED', 'a code works once');
  // A later code for the same email signs in to the same account.
  clockTick(61000);
  await call('/api/auth/email-otp/send', { body: { email, portal: 'customer' } });
  const v2 = await call('/api/auth/email-otp/verify', { body: { email, code: lastEmailCode(email) } });
  assert.equal(v2.status, 200); assert.equal(v2.data.uid, v.data.uid); assert.equal(v2.data.created, false);
});

test('email code: wrong-code attempt limit and expiry', async () => {
  await db.remove('rateLimits');
  const email = 'ravi.wrong@example.com';
  await call('/api/auth/email-otp/send', { body: { email, portal: 'customer' } });
  const code = lastEmailCode(email);
  const wrong = code === '000000' ? '111111' : '000000';
  for (let left = 4; left >= 1; left--) {
    const r = await call('/api/auth/email-otp/verify', { body: { email, otp: wrong } });
    assert.equal(r.status, 400); assert.equal(r.data.code, 'INCORRECT_CODE'); assert.equal(r.data.attemptsLeft, left);
  }
  const fifth = await call('/api/auth/email-otp/verify', { body: { email, otp: wrong } });
  assert.equal(fifth.status, 429); assert.equal(fifth.data.code, 'TOO_MANY_ATTEMPTS');
  assert.equal((await call('/api/auth/email-otp/verify', { body: { email, otp: code } })).data.code, 'CODE_EXPIRED', 'the right code no longer works');
  // Expiry after 5 minutes
  clockTick(61000);
  await call('/api/auth/email-otp/send', { body: { email, portal: 'customer' } });
  clockTick(5 * 60000 + 1000);
  assert.equal((await call('/api/auth/email-otp/verify', { body: { email, otp: lastEmailCode(email) } })).data.code, 'CODE_EXPIRED');
  assert.equal((await call('/api/auth/email-otp/verify', { body: { email, otp: '12ab' } })).data.code, 'INVALID_FORMAT');
  assert.equal((await call('/api/auth/email-otp/send', { body: { email: 'not-an-email', portal: 'customer' } })).data.code, 'INVALID_EMAIL');
});

test('staff portal: codes go only to staff emails, with the same reply either way', async () => {
  await db.remove('rateLimits');
  const outsider = await call('/api/auth/email-otp/send', { body: { email: 'random.person@example.com', portal: 'staff' } });
  const staffEmail = 'suresh.rider@example.com';
  await db.put('staff/w_suresh/email', staffEmail);
  const staffer = await call('/api/auth/email-otp/send', { body: { email: staffEmail, portal: 'staff' } });
  assert.equal(outsider.status, 200); assert.equal(staffer.status, 200);
  assert.deepEqual(outsider.data, staffer.data, 'no way to tell staff emails apart');
  assert.equal(lastEmailCode('random.person@example.com'), undefined);
  assert.match(lastEmailCode(staffEmail), /^\d{6}$/);
  // The old staff path is an alias for the staff portal.
  assert.equal((await call('/api/send-email-otp', { body: { email: 'other.random@example.com' } })).status, 200);
  assert.equal(lastEmailCode('other.random@example.com'), undefined);
});

test('email code proves ownership: a password someone else set on an unverified account is removed', async () => {
  await db.remove('rateLimits');
  const email = 'victim@example.com';
  const squat = await passwordAuth('signup', email, 'attacker-pass-1');
  assert.ok(squat.ok, 'someone registers the email first with a password (unverified)');
  await call('/api/auth/email-otp/send', { body: { email, portal: 'customer' } });
  const v = await call('/api/auth/email-otp/verify', { body: { email, otp: lastEmailCode(email) } });
  assert.equal(v.status, 200); assert.equal(v.data.uid, squat.uid, 'same account (one account per email)');
  assert.equal((await passwordAuth('signin', email, 'attacker-pass-1')).ok, false, 'the squatter password no longer works');
  // A verified Google-style account keeps its uid, so its orders stay together.
  await createAuthUser({ localId: 'usr_google_keep', email: 'keeper@example.com', emailVerified: true });
  clockTick(61000);
  await call('/api/auth/email-otp/send', { body: { email: 'keeper@example.com', portal: 'customer' } });
  const k = await call('/api/auth/email-otp/verify', { body: { email: 'keeper@example.com', otp: lastEmailCode('keeper@example.com') } });
  assert.equal(k.data.uid, 'usr_google_keep'); assert.equal(k.data.created, false);
});

test('profile sync creates the customer profile once and never touches addresses, cart or orders', async () => {
  await db.remove('rateLimits');
  const pw = await passwordAuth('signup', 'meena.pw@example.com', 'good-pass-123');
  assert.ok(pw.ok);
  assert.equal((await call('/api/account/profile/sync', { body: {} })).status, 401, 'needs sign-in');
  const first = await call('/api/account/profile/sync', { token: pw.idToken, body: { name: 'Meena' } });
  assert.equal(first.status, 200); assert.equal(first.data.created, true);
  let prof = await db.get(`users/${pw.uid}/profile`);
  assert.equal(prof.name, 'Meena'); assert.equal(prof.role, 'customer'); assert.equal(prof.loginMethod, 'password');
  assert.equal(prof.email, 'meena.pw@example.com'); assert.equal(prof.emailVerified, false); assert.ok(prof.createdAt);
  await db.update({ [`users/${pw.uid}/addresses/a1`]: { address: 'Door 1-2, Ramnagar, Anantapur', isDefault: true }, [`users/${pw.uid}/cart`]: '{"prod_milk":2}', [`users/${pw.uid}/profile/phone`]: '9876512345' });
  const signIn = await passwordAuth('signin', 'meena.pw@example.com', 'good-pass-123');
  const second = await call('/api/account/profile/sync', { token: signIn.idToken, body: { name: 'Someone Else' } });
  assert.equal(second.data.created, false);
  prof = await db.get(`users/${pw.uid}/profile`);
  assert.equal(prof.name, 'Meena', 'an existing name is kept'); assert.equal(prof.phone, '9876512345'); assert.equal(prof.createdAt, first.data.profile.createdAt);
  assert.equal((await db.get(`users/${pw.uid}/addresses/a1`)).address, 'Door 1-2, Ramnagar, Anantapur');
  assert.equal(await db.get(`users/${pw.uid}/cart`), '{"prod_milk":2}');
  const audit = Object.values(await db.get('audit') || {}).filter(a => a.action === 'CUSTOMER_REGISTERED' && String(a.details).includes(pw.uid));
  assert.equal(audit.length, 1, 'registered once');
});

test('phone, PIN and WhatsApp sign-in are gone; non-staff accounts get "Unauthorized access"', async () => {
  for (const p of ['/api/auth/phone/check', '/api/auth/phone/login', '/api/auth/whatsapp/send-otp', '/api/auth/whatsapp/verify-otp', '/api/send-otp', '/api/verify-otp']) {
    const r = await call(p, { body: { phone: '9876533333', pin: '4826', otp: '123456' } });
    assert.equal(r.status, 410, p); assert.equal(r.data.code, 'LOGIN_CHANGED');
  }
  assert.equal((await call('/api/admin/customer/reset-pin', { token: await tok('owner_demo'), body: { phone: '9876533333', reason: 'x' } })).status, 404);
  for (const p of ['/api/order/confirm-otp', '/api/order/resend-confirmation-otp']) assert.equal((await call(p, { body: {} })).status, 404, p);
  const cust = await call('/api/worker/verify-staff', { token: await customerToken(), body: {} });
  assert.equal(cust.status, 403); assert.equal(cust.data.code, 'UNAUTHORIZED'); assert.match(cust.data.error, /Unauthorized access/);
  // A phone-only token cannot claim a staff invite that has the same phone number.
  await call('/api/admin/staff/save', { token: await tok('owner_demo'), body: { name: 'Phone Rider', email: 'phone.rider@example.com', phone: '9876544444', roleKey: 'delivery' } });
  assert.equal((await call('/api/worker/verify-staff', { token: await tok(legacyPhoneUid('9876544444')), body: {} })).status, 403);
});

test('owner links an old phone-only account to the customer\'s new email account', async () => {
  await db.remove('rateLimits');
  const p10 = '9876566666';
  const oldUid = legacyPhoneUid(p10);
  const oldTok = await tok(oldUid); // phone-only account: no email on the Auth user
  await db.update({ [`users/${oldUid}/profile`]: { name: 'Old Lakshmi', phone: p10 }, [`users/${oldUid}/addresses/home`]: { address: 'H.No 9-1, Old Town, Anantapur', isDefault: true } });
  const body = cartBody(); body.customer.phone = p10;
  const o = await call('/api/create-order', { token: oldTok, body });
  assert.equal(o.status, 200);
  // The customer signs in once with their email (new account).
  await call('/api/auth/email-otp/send', { body: { email: 'lakshmi.new@example.com', portal: 'customer' } });
  const v = await call('/api/auth/email-otp/verify', { body: { email: 'lakshmi.new@example.com', otp: lastEmailCode('lakshmi.new@example.com') } });
  const newUid = v.data.uid;
  await db.update({ [`users/${newUid}/addresses/home`]: { address: 'Flat 2, New Colony, Anantapur', isDefault: true } });
  // Only the owner or an admin may do this.
  for (const who of ['m_kiran', 'w_suresh']) assert.equal((await call('/api/admin/customer/find-old-accounts', { token: await tok(who), body: { phone: p10 } })).status, 403, who);
  const owner = await tok('owner_demo');
  const found = await call('/api/admin/customer/find-old-accounts', { token: owner, body: { phone: p10 } });
  assert.equal(found.status, 200);
  assert.deepEqual(found.data.accounts.map(a => [a.uid, a.orders, a.addresses]), [[oldUid, 1, 1]]);
  assert.equal((await call('/api/admin/customer/link-old-account', { token: owner, body: { phone: p10, oldUid, email: 'nobody.yet@example.com', reason: 'Customer called' } })).data.code, 'NEW_ACCOUNT_NOT_FOUND');
  assert.equal((await call('/api/admin/customer/link-old-account', { token: owner, body: { phone: p10, oldUid, email: 'lakshmi.new@example.com', reason: '' } })).data.code, 'REASON_REQUIRED');
  const link = await call('/api/admin/customer/link-old-account', { token: owner, body: { phone: p10, oldUid, email: 'lakshmi.new@example.com', reason: 'Customer called from the old number' } });
  assert.equal(link.status, 200); assert.equal(link.data.targetUid, newUid); assert.equal(link.data.orders, 1); assert.equal(link.data.addresses, 1);
  const order = await db.get(`orders/${o.data.pushKey}`);
  assert.equal(order.uid, newUid); assert.equal(order.previousUid, oldUid);
  const addrs = Object.values(await db.get(`users/${newUid}/addresses`));
  assert.equal(addrs.length, 2, 'both addresses kept (clashing key renamed)');
  assert.equal(addrs.filter(a => a.isDefault === true).length, 1, 'only one default address');
  const prof = await db.get(`users/${newUid}/profile`);
  assert.equal(prof.name, 'Old Lakshmi'); assert.equal(prof.phone, p10); assert.ok(prof.linkedOldAccounts[oldUid]);
  assert.equal(await db.get(`users/${oldUid}`), null, 'old account removed');
  assert.deepEqual((await call('/api/admin/customer/find-old-accounts', { token: owner, body: { phone: p10 } })).data.accounts, []);
  assert.ok(Object.values(await db.get('audit') || {}).some(a => a.action === 'CUSTOMER_ACCOUNT_LINKED'));
});

// ---------------- Ordering ----------------
test('ordering requires sign-in', async () => {
  const r = await call('/api/create-order', { body: cartBody() });
  assert.equal(r.status, 401);
});

test('online prepayment is rejected; COD only', async () => {
  const r = await call('/api/create-order', { token: await customerToken(), body: cartBody({ paymentMethod: 'online_razorpay' }) });
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'ONLINE_PAYMENTS_DISABLED');
  for (const p of ['/api/verify-payment', '/api/razorpay-webhook', '/api/razorpay-callback']) {
    assert.equal((await call(p, { body: {} })).status, 410);
  }
});

test('server ignores client prices and computes totals', async () => {
  const body = cartBody();
  body.items = body.items.map(i => ({ ...i, price: 1 }));
  body.total = 3;
  const r = await call('/api/create-order', { token: await customerToken(), body });
  assert.equal(r.status, 200);
  const o = await db.get(`orders/${r.data.pushKey}`);
  // tomatoes 38*2 + onions 45 + milk 28*2 from catalog.json
  const products = await db.get('products');
  const expected = products.prod_tomatoes.price * 2 + products.prod_onions.price + products.prod_milk.price * 2;
  assert.equal(o.subtotal, expected);
  assert.equal(o.paymentMethod, 'cod');
  assert.equal(o.status, 'placed', 'verified phone matching token skips confirmation OTP');
  assert.ok(await db.get(`orderPool/${r.data.pushKey}`), 'order appears in worker pool');
});

test('stale client total triggers PRICE_CHANGED instead of silently charging more', async () => {
  const r = await call('/api/create-order', { token: await customerToken(), body: cartBody({ expectedTotal: 1 }) });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'PRICE_CHANGED');
  assert.ok(r.data.total > 1);
});

test('duplicate submission with same requestId creates one order', async () => {
  const body = cartBody();
  const t = await customerToken();
  const [a, b] = await Promise.all([call('/api/create-order', { token: t, body }), call('/api/create-order', { token: t, body })]);
  const ok = [a, b].filter(r => r.status === 200);
  assert.ok(ok.length >= 1);
  const c = await call('/api/create-order', { token: t, body });
  assert.equal(c.status, 200);
  assert.equal(c.data.duplicate, true);
  const keys = new Set([a, b, c].filter(r => r.status === 200).map(r => r.data.pushKey));
  assert.equal(keys.size, 1);
});

test('out-of-stock and stock quantity enforcement', async () => {
  await db.put('products/prod_onions/inStock', false);
  const r = await call('/api/create-order', { token: await customerToken(), body: cartBody() });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'OUT_OF_STOCK');
  assert.equal(r.data.unavailable[0].id, 'prod_onions');
  await db.put('products/prod_onions/inStock', true);
  await db.put('products/prod_tomatoes/stockQty', 3);
  const big = cartBody(); big.items = [{ id: 'prod_tomatoes', quantity: 5 }];
  assert.equal((await call('/api/create-order', { token: await customerToken(), body: big })).status, 409);
  const fit = cartBody(); fit.items = [{ id: 'prod_tomatoes', quantity: 3 }, { id: 'prod_milk', quantity: 1 }];
  const ok = await call('/api/create-order', { token: await customerToken(), body: fit });
  assert.equal(ok.status, 200);
  assert.equal(await db.get('products/prod_tomatoes/stockQty'), 0);
  assert.equal(await db.get('products/prod_tomatoes/inStock'), false);
  // Cancelling restores stock
  const c = await call('/api/cancel-order', { token: await customerToken(), body: { pushKey: ok.data.pushKey } });
  assert.equal(c.status, 200);
  assert.equal(await db.get('products/prod_tomatoes/stockQty'), 3);
  await db.put('products/prod_tomatoes/stockQty', 100);
});

test('minimum order and service area validation', async () => {
  const small = cartBody(); small.items = [{ id: 'prod_milk', quantity: 1 }];
  const r = await call('/api/create-order', { token: await customerToken(), body: small });
  assert.equal(r.status, 400); assert.equal(r.data.code, 'MIN_ORDER_NOT_MET');
  const far = cartBody(); far.customer.address = 'Banjara Hills, Hyderabad 500034';
  const f = await call('/api/create-order', { token: await customerToken(), body: far });
  assert.equal(f.status, 400); assert.equal(f.data.code, 'PIN_NOT_SERVICED');
});

test('orders from any signed-in account go straight to the store (no confirmation code)', async () => {
  await db.remove('rateLimits');
  const t = await tok('usr_google_x', { email: 'x@example.com' });
  const r = await call('/api/create-order', { token: t, body: cartBody({}) });
  assert.equal(r.status, 200);
  assert.equal(r.data.pendingConfirmation, false);
  assert.equal(r.data.status, 'placed');
  assert.ok(await db.get(`orderPool/${r.data.pushKey}`), 'visible to workers right away');
  assert.equal((await db.get(`orders/${r.data.pushKey}`)).status, 'placed');
});

// ---------------- Worker workflow ----------------
test('two workers claiming the same order: exactly one wins', async () => {
  const o = await placeOrder();
  const [a, b] = await Promise.all([
    call('/api/staff/claim-order', { token: await tok('w_suresh'), body: { pushKey: o.pushKey } }),
    call('/api/staff/claim-order', { token: await tok('w_ravi'), body: { pushKey: o.pushKey } })
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 409]);
  const order = await db.get(`orders/${o.pushKey}`);
  assert.equal(order.status, 'accepted');
  assert.ok(['w_suresh', 'w_ravi'].includes(order.claimedByUid));
  assert.equal(await db.get(`orderPool/${o.pushKey}`), null);
  // release for later tests
  await call('/api/staff/release-order', { token: await tok(order.claimedByUid), body: { pushKey: o.pushKey, reason: 'test release' } });
});

test('disabled workers and customers cannot use worker endpoints', async () => {
  const o = await placeOrder();
  assert.equal((await call('/api/staff/claim-order', { token: await tok('w_old'), body: { pushKey: o.pushKey } })).status, 403);
  assert.equal((await call('/api/staff/claim-order', { token: await customerToken(), body: { pushKey: o.pushKey } })).status, 403);
});

test('packing checklist must be complete; unavailable item reduces amount due', async () => {
  const o = await placeOrder();
  const t = await tok('p_lakshmi');
  assert.equal((await call('/api/staff/claim-order', { token: t, body: { pushKey: o.pushKey } })).status, 200);
  const early = await call('/api/staff/order/advance', { token: t, body: { pushKey: o.pushKey, to: 'packed' } });
  assert.equal(early.status, 409); assert.equal(early.data.code, 'CHECKLIST_INCOMPLETE');
  const order = await db.get(`orders/${o.pushKey}`);
  await call('/api/staff/order/packing-item', { token: t, body: { pushKey: o.pushKey, index: 0, state: 'packed' } });
  await call('/api/staff/order/packing-item', { token: t, body: { pushKey: o.pushKey, index: 1, state: 'packed' } });
  const un = await call('/api/staff/order/packing-item', { token: t, body: { pushKey: o.pushKey, index: 2, state: 'unavailable' } });
  assert.equal(un.data.amountDue, order.total - order.items[2].price * order.items[2].quantity);
  assert.equal((await call('/api/staff/order/advance', { token: t, body: { pushKey: o.pushKey, to: 'packed' } })).status, 200);
  const after = await db.get(`orders/${o.pushKey}`);
  assert.equal(after.status, 'packed');
  assert.equal(after.claimedByUid, undefined, 'packer hands order back to delivery pool');
  assert.ok(await db.get(`orderPool/${o.pushKey}`));
  assert.equal((await call('/api/staff/claim-order', { token: t, body: { pushKey: o.pushKey } })).status, 403, 'packer cannot take packed orders');
});

test('cannot complete delivery without arrival + OTP; OTP is never revealed to worker', async () => {
  const o = await placeOrder();
  const t = await tok('w_ravi');
  await call('/api/staff/claim-order', { token: t, body: { pushKey: o.pushKey } });
  const ord = await db.get(`orders/${o.pushKey}`);
  for (let i = 0; i < ord.items.length; i++) await call('/api/staff/order/packing-item', { token: t, body: { pushKey: o.pushKey, index: i, state: 'packed' } });
  await call('/api/staff/order/advance', { token: t, body: { pushKey: o.pushKey, to: 'packed' } });
  await call('/api/staff/order/advance', { token: t, body: { pushKey: o.pushKey, to: 'out_for_delivery' } });
  const noArrive = await call('/api/staff/order/complete', { token: t, body: { pushKey: o.pushKey, otp: '123456', payment: { method: 'cash', cashAmount: ord.total } } });
  assert.equal(noArrive.data.code, 'NOT_ARRIVED');
  const r = await call('/api/staff/order/reached', { token: t, body: { pushKey: o.pushKey } });
  assert.equal(r.status, 200);
  assert.equal(r.data.channel, 'app');
  assert.equal(JSON.stringify(r.data).includes(await deliveryCode(o.pushKey)), false, 'code not in worker response');
  const rec = await db.get(`deliveryOtps/${o.pushKey}`);
  assert.ok(rec.hash && rec.salt && !rec.code, 'only a hash is stored');
  // Worker cannot read the OTP node through the database either
  const direct = await fetch(`http://127.0.0.1:9000/deliveryOtps/${o.pushKey}.json?ns=demo-srisai-default-rtdb&auth=${t}`, { });
  assert.equal(direct.status, 401);
  // Admin "update-order" cannot jump to delivered
  const jump = await call('/api/admin/update-order', { token: await tok('owner_demo'), body: { pushKey: o.pushKey, newStatus: 'delivered' } });
  assert.equal(jump.status, 400);
});

test('wrong OTP attempts lock verification and alert the owner', async () => {
  const o = await readyAtDoor('w_suresh');
  const code = await deliveryCode(o.pushKey);
  const wrong = code === '000001' ? '000002' : '000001';
  let last;
  for (let i = 0; i < 5; i++) last = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: wrong, payment: { method: 'cash', cashAmount: o.total } } });
  assert.equal(last.status, 423);
  const locked = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: code, payment: { method: 'cash', cashAmount: o.total } } });
  assert.equal(locked.status, 423, 'even the right code is refused while locked');
  const alerts = Object.values(await db.get('alerts') || {});
  assert.ok(alerts.some(a => a.type === 'otp_locked' && a.orderKey === o.pushKey));
  // after lock expiry, resend and deliver
  clockTick(16 * 60000);
  assert.equal((await call('/api/staff/order/reached', { token: o.token, body: { pushKey: o.pushKey } })).status, 200);
  const fresh = await deliveryCode(o.pushKey);
  const done = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: fresh, payment: { method: 'cash', cashAmount: o.total } } });
  assert.equal(done.status, 200);
});

test('expired OTP is refused', async () => {
  const o = await readyAtDoor('w_suresh');
  const code = await deliveryCode(o.pushKey);
  clockTick(16 * 60000);
  const r = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: code, payment: { method: 'cash', cashAmount: o.total } } });
  assert.equal(r.data.code, 'OTP_EXPIRED');
});

test('another worker cannot complete or trigger OTP on my order', async () => {
  const o = await readyAtDoor('w_suresh');
  const other = await tok('w_ravi');
  assert.equal((await call('/api/staff/order/reached', { token: other, body: { pushKey: o.pushKey } })).status, 403);
  assert.equal((await call('/api/staff/order/complete', { token: other, body: { pushKey: o.pushKey, otp: await deliveryCode(o.pushKey), payment: { method: 'cash', cashAmount: o.total } } })).status, 403);
});

test('cash delivery records one immutable ledger entry; retries do not double count', async () => {
  const o = await readyAtDoor('w_suresh');
  const code = await deliveryCode(o.pushKey);
  const mism = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: code, payment: { method: 'cash', cashAmount: o.total - 10 } } });
  assert.equal(mism.data.code, 'AMOUNT_MISMATCH', 'short collection needs a reason (and does not burn an OTP attempt)');
  const under = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: code, payment: { method: 'cash', cashAmount: o.total, cashTendered: o.total - 1 } } });
  assert.equal(under.data.code, 'INVALID_AMOUNT', 'cash given cannot be less than cash kept');
  const given = Math.ceil((o.total + 1) / 100) * 100;
  const r = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: code, payment: { method: 'cash', cashAmount: o.total, cashTendered: given } } });
  assert.equal(r.status, 200);
  assert.equal(r.data.collection.cash, o.total);
  assert.equal(r.data.collection.cashTendered, given);
  assert.equal(r.data.collection.changeGiven, given - o.total, 'change returned is recorded');
  assert.equal(r.data.collection.otpVerified, true);
  const again = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: code, payment: { method: 'cash', cashAmount: o.total } } });
  assert.equal(again.data.alreadyDelivered, true);
  const order = await db.get(`orders/${o.pushKey}`);
  assert.equal(order.status, 'delivered');
  assert.equal(order.paymentStatus, 'cod_collected');
  assert.equal(await db.get(`deliveryOtps/${o.pushKey}`), null, 'OTP consumed');
  // Worker cannot edit their collection record via the database
  const w = await fetch(`http://127.0.0.1:9000/collections/${o.pushKey}/cash.json?ns=demo-srisai-default-rtdb&auth=${o.token}`, { method: "PUT", body: "0" });
  assert.equal(w.status, 401);
});

test('UPI reference is optional, must look valid when given, and cannot be reused', async () => {
  const o1 = await readyAtDoor('w_suresh');
  const c1 = await deliveryCode(o1.pushKey);
  const badRef = await call('/api/staff/order/complete', { token: o1.token, body: { pushKey: o1.pushKey, otp: c1, payment: { method: 'upi', upiAmount: o1.total, upiRef: 'AB12' } } });
  assert.equal(badRef.data.code, 'INVALID_UPI_REF');
  const ok = await call('/api/staff/order/complete', { token: o1.token, body: { pushKey: o1.pushKey, otp: c1, payment: { method: 'upi', upiAmount: o1.total, upiRef: '4321 9876 5555' } } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.collection.upiRef, '432198765555');
  const o2 = await readyAtDoor('w_ravi');
  const c2 = await deliveryCode(o2.pushKey);
  const dup = await call('/api/staff/order/complete', { token: o2.token, body: { pushKey: o2.pushKey, otp: c2, payment: { method: 'upi', upiAmount: o2.total, upiRef: '432198765555' } } });
  assert.equal(dup.status, 409); assert.equal(dup.data.code, 'DUPLICATE_UPI_REF');
  const split = await call('/api/staff/order/complete', { token: o2.token, body: { pushKey: o2.pushKey, otp: c2, payment: { method: 'split', cashAmount: 50, upiAmount: o2.total - 50, upiRef: 'T2412ABCD99' } } });
  assert.equal(split.status, 200);
  assert.equal(split.data.collection.cash, 50);
  const o3 = await readyAtDoor('w_ravi');
  const noRef = await call('/api/staff/order/complete', { token: o3.token, body: { pushKey: o3.pushKey, otp: await deliveryCode(o3.pushKey), payment: { method: 'upi', upiAmount: o3.total } } });
  assert.equal(noRef.status, 200, 'UPI without a reference is accepted');
  assert.equal(noRef.data.collection.upiRef, null);
  assert.equal(noRef.data.collection.upiStatus, 'pending', 'still waits for the owner to check it');
});

test('worker summary, handover request and cashier confirmation', async () => {
  const t = await tok('w_suresh');
  const s1 = await call('/api/staff/summary', { token: t });
  assert.equal(s1.status, 200);
  assert.ok(s1.data.period.deliveries >= 3);
  assert.ok(s1.data.cashInHand > 0);
  assert.ok(s1.data.upiPendingAll > 0);
  const tooMuch = await call('/api/staff/handover-request', { token: t, body: { amount: s1.data.cashInHand + 1 } });
  assert.equal(tooMuch.data.code, 'EXCEEDS_CASH');
  const req = await call('/api/staff/handover-request', { token: t, body: { amount: s1.data.cashInHand } });
  assert.equal(req.status, 200);
  assert.equal((await call('/api/staff/handover-request', { token: t, body: { amount: 1 } })).data.code, 'PENDING_EXISTS');
  assert.equal((await call('/api/admin/handover/confirm', { token: t, body: { id: req.data.id, receivedAmount: 1 } })).status, 403, 'worker cannot confirm own settlement');
  const cashier = await tok('c_anita');
  const noNote = await call('/api/admin/handover/confirm', { token: cashier, body: { id: req.data.id, receivedAmount: s1.data.cashInHand - 20 } });
  assert.equal(noNote.data.code, 'REASON_REQUIRED');
  const conf = await call('/api/admin/handover/confirm', { token: cashier, body: { id: req.data.id, receivedAmount: s1.data.cashInHand - 20, note: 'Short by 20, will bring tomorrow' } });
  assert.equal(conf.status, 200);
  const s2 = await call('/api/staff/summary', { token: t });
  assert.equal(s2.data.cashInHand, 20);
  assert.equal(s2.data.period.handedOver, s1.data.cashInHand - 20);
  const alerts = Object.values(await db.get('alerts') || {});
  assert.ok(alerts.some(a => a.type === 'handover_mismatch'));
});

test('UPI reconciliation and ledger corrections are role-restricted and audited', async () => {
  const upi = await call('/api/admin/finance/upi?status=pending', { token: await tok('c_anita') });
  assert.equal(upi.status, 200);
  const row = upi.data.rows[0];
  assert.ok(row);
  assert.equal((await call('/api/admin/upi/reconcile', { token: await tok('w_suresh'), body: { orderKey: row.orderKey, status: 'verified' } })).status, 403);
  assert.equal((await call('/api/admin/upi/reconcile', { token: await tok('c_anita'), body: { orderKey: row.orderKey, status: 'verified' } })).status, 200);
  const flagNoNote = await call('/api/admin/upi/reconcile', { token: await tok('c_anita'), body: { orderKey: row.orderKey, status: 'flagged' } });
  assert.equal(flagNoNote.data.code, 'REASON_REQUIRED');
  assert.equal((await call('/api/admin/ledger/adjust', { token: await tok('c_anita'), body: { orderKey: row.orderKey, cashDelta: 10, reason: 'Counting error found later' } })).status, 403, 'cashier cannot correct ledger');
  const adj = await call('/api/admin/ledger/adjust', { token: await tok('owner_demo'), body: { orderKey: row.orderKey, cashDelta: 10, reason: 'Customer paid extra ₹10 cash for bag' } });
  assert.equal(adj.status, 200);
  const audit = Object.values(await db.get('audit') || {});
  assert.ok(audit.some(a => a.action === 'LEDGER_ADJUSTMENT' && a.adminUid === 'owner_demo'));
  assert.ok(audit.some(a => a.action === 'UPI_VERIFIED'));
  const fin = await call('/api/admin/finance/summary', { token: await tok('owner_demo') });
  assert.equal(fin.status, 200);
  const suresh = fin.data.workers.find(w => w.uid === 'w_suresh');
  assert.ok(suresh && suresh.period.deliveries >= 3);
  assert.equal((await call('/api/admin/finance/summary', { token: await tok('w_suresh') })).status, 403, 'workers cannot see business-wide finance');
});

test('owner override delivery requires reason and owner/admin role', async () => {
  const o = await readyAtDoor('w_ravi');
  const body = { pushKey: o.pushKey, reason: 'short', payment: { method: 'cash', cashAmount: o.total } };
  assert.equal((await call('/api/admin/order/deliver-override', { token: await tok('m_kiran'), body: { ...body, reason: 'Customer phone dead, confirmed by call to alternate number' } })).status, 403);
  assert.equal((await call('/api/admin/order/deliver-override', { token: await tok('owner_demo'), body })).data.code, 'REASON_REQUIRED');
  const ok = await call('/api/admin/order/deliver-override', { token: await tok('owner_demo'), body: { ...body, reason: 'Customer phone dead, confirmed by call to alternate number' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.collection.otpVerified, false);
  assert.equal(ok.data.collection.workerUid, 'w_ravi', 'collection attributed to the delivering worker');
});

test('customer cancellation window and admin cancellation', async () => {
  const o = await placeOrder();
  assert.equal((await call('/api/cancel-order', { token: await customerToken(CUSTOMER_B), body: { pushKey: o.pushKey } })).status, 403, 'not your order');
  assert.equal((await call('/api/cancel-order', { token: await customerToken(), body: { pushKey: o.pushKey } })).status, 200);
  const d = await readyAtDoor('w_suresh');
  const late = await call('/api/cancel-order', { token: await customerToken(), body: { pushKey: d.pushKey } });
  assert.equal(late.data.code, 'CANNOT_CANCEL');
  const adminNoReason = await call('/api/cancel-order', { token: await tok('m_kiran'), body: { pushKey: d.pushKey } });
  assert.equal(adminNoReason.data.code, 'REASON_REQUIRED');
  assert.equal((await call('/api/cancel-order', { token: await tok('m_kiran'), body: { pushKey: d.pushKey, reason: 'Customer refused at door' } })).status, 200);
  assert.equal(await db.get(`deliveryOtps/${d.pushKey}`), null);
});

test('customer can view their own delivery code only; worker cannot', async () => {
  const o = await readyAtDoor('w_suresh');
  const mine = await call('/api/order/delivery-code', { token: await customerToken(), body: { pushKey: o.pushKey } });
  assert.equal(mine.status, 200);
  assert.match(mine.data.code, /^\d{6}$/);
  const rec = await db.get(`deliveryOtps/${o.pushKey}`);
  assert.ok(rec.sealed && !JSON.stringify(rec).includes(mine.data.code), 'stored sealed, never in plain text');
  assert.equal((await call('/api/order/delivery-code', { token: o.token, body: { pushKey: o.pushKey } })).status, 403);
  assert.equal((await call('/api/order/delivery-code', { token: await customerToken(CUSTOMER_B), body: { pushKey: o.pushKey } })).status, 403);
});

test('admin assignment respects roles; staff management blocks privilege escalation', async () => {
  const o = await placeOrder();
  const owner = await tok('owner_demo');
  assert.equal((await call('/api/admin/order/assign', { token: owner, body: { pushKey: o.pushKey, staffUid: 'c_anita' } })).status, 400, 'cannot assign to cashier');
  assert.equal((await call('/api/admin/order/assign', { token: owner, body: { pushKey: o.pushKey, staffUid: 'w_ravi' } })).status, 200);
  assert.equal((await db.get(`orders/${o.pushKey}`)).claimedByUid, 'w_ravi');
  assert.equal((await call('/api/admin/order/assign', { token: await tok('w_suresh'), body: { pushKey: o.pushKey, staffUid: 'w_suresh' } })).status, 403);
  const mgr = await tok('m_kiran');
  assert.equal((await call('/api/admin/staff/save', { token: mgr, body: { name: 'X', email: 'x@example.com', roleKey: 'delivery' } })).status, 403, 'manager cannot manage staff');
  assert.equal((await call('/api/admin/staff/save', { token: owner, body: { name: 'No Email', phone: '9000000011', roleKey: 'delivery' } })).data.code, 'EMAIL_REQUIRED');
  const adm = await call('/api/admin/staff/save', { token: owner, body: { name: 'New Admin', email: 'new.admin@example.com', roleKey: 'admin' } });
  assert.equal(adm.status, 200);
  const w = await call('/api/admin/staff/save', { token: owner, body: { name: 'New Rider', email: 'rider13@example.com', phone: '9000000013', roleKey: 'delivery' } });
  assert.equal(w.status, 200);
  // New rider signs in with an email code -> invite gets linked
  await db.remove('rateLimits');
  assert.equal((await call('/api/send-email-otp', { body: { email: 'rider13@example.com' } })).status, 200);
  const ev = await call('/api/verify-email-otp', { body: { email: 'rider13@example.com', otp: lastEmailCode('rider13@example.com') } });
  assert.equal(ev.status, 200);
  const riderUid = ev.data.uid;
  const v = await call('/api/worker/verify-staff', { token: await tok(riderUid), body: {} });
  assert.equal(v.status, 200); assert.equal(v.data.role, 'delivery');
  assert.equal((await db.get(`staff/${riderUid}`)).roleKey, 'delivery');
  // A second account with the same email cannot reuse the invite, and a phone-only token links nothing
  await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-srisai/accounts', { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ localId: 'usr_other13', email: 'rider13.other@example.com', emailVerified: true }) });
  const v2 = await call('/api/worker/verify-staff', { token: await tok('usr_other13'), body: {} });
  assert.equal(v2.status, 403, 'a different email cannot use the invite');
  const v3 = await call('/api/worker/verify-staff', { token: await tok('usr_p_other13', { ssPhone: '+919000000013' }), body: {} });
  assert.equal(v3.status, 403);
});

test('reports export CSV without customer phone numbers or addresses', async () => {
  const owner = await tok('owner_demo');
  for (const type of ['sales', 'orders', 'cancelled', 'collections', 'workers', 'upi', 'handovers', 'discrepancies', 'inventory']) {
    const r = await call(`/api/admin/reports?type=${type}`, { token: owner });
    assert.equal(r.status, 200, type);
    assert.match(r.headers.get('content-type'), /text\/csv/);
    assert.equal(String(r.data).includes(CUSTOMER.phone), false, `${type} leaks phone`);
    assert.equal(String(r.data).includes('Kamalanagar'), false, `${type} leaks address`);
  }
  assert.equal((await call('/api/admin/reports?type=sales', { token: await tok('w_suresh') })).status, 403);
});

test('account deletion blocked with active order, then allowed', async () => {
  const c = { uid: 'usr_del_me', phone: '9876500009' };
  const t = await tok(c.uid, { ssPhone: `+91${c.phone}` });
  await db.put(`users/${c.uid}/profile`, { name: 'Del', phone: `+91${c.phone}` });
  const body = cartBody(); body.customer.phone = c.phone;
  const o = await call('/api/create-order', { token: t, body });
  assert.equal(o.status, 200);
  assert.equal((await call('/api/account/delete', { token: t, body: { confirm: true } })).data.code, 'ACTIVE_ORDER');
  await call('/api/cancel-order', { token: t, body: { pushKey: o.data.pushKey } });
  assert.equal((await call('/api/account/delete', { token: t, body: { confirm: true } })).status, 200);
  assert.equal(await db.get(`users/${c.uid}`), null);
  assert.equal((await db.get(`orders/${o.data.pushKey}`)).customerAccountDeleted, true);
});

test('scheduled job still expires old unconfirmed orders left from before the update', async () => {
  const o = await placeOrder();
  await db.update({ [`orders/${o.pushKey}/status`]: 'pending_confirmation', [`orderPool/${o.pushKey}`]: null });
  clockTick(20 * 60000);
  await getApp().scheduled();
  assert.equal((await db.get(`orders/${o.pushKey}`)).status, 'expired');
});

test('internal errors are not leaked; unknown routes 404', async () => {
  assert.equal((await call('/api/nope', { body: {} })).status, 404);
  const bad = await getApp().fetch(new Request('http://api.local/api/create-order', { method: 'POST', body: '{not json', headers: { 'Content-Type': 'application/json' } }));
  assert.equal(bad.status, 400);
});
