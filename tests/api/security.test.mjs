// Database rules (as real signed-in clients) and token-verification tests.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, tok, asUser, db, customerToken, placeOrder, call, CUSTOMER, CUSTOMER_B } from './helpers.mjs';
import { verifyFirebaseIdToken } from '../../worker/src/lib/google.js';

before(fresh);

test('customers cannot create or edit orders directly in the database', async () => {
  const t = await customerToken();
  const w = await asUser(t, 'PUT', 'orders/ord_fake', { body: { uid: CUSTOMER.uid, status: 'placed', total: 1, items: [] } });
  assert.equal(w.status, 401);
  const o = await placeOrder();
  assert.equal((await asUser(t, 'PATCH', `orders/${o.pushKey}`, { body: { total: 1 } })).status, 401);
  assert.equal((await asUser(t, 'PUT', `orders/${o.pushKey}/status`, { body: 'delivered' })).status, 401);
});

test('customers read only their own orders', async () => {
  const o = await placeOrder();
  const mine = await asUser(await customerToken(), 'GET', 'orders', { query: { orderBy: '"uid"', equalTo: `"${CUSTOMER.uid}"` } });
  assert.equal(mine.status, 200);
  assert.ok(mine.data[o.pushKey]);
  const other = await customerToken(CUSTOMER_B);
  assert.equal((await asUser(other, 'GET', `orders/${o.pushKey}`)).status, 401);
  assert.equal((await asUser(other, 'GET', 'orders')).status, 401);
  assert.equal((await asUser(other, 'GET', 'orders', { query: { orderBy: '"uid"', equalTo: `"${CUSTOMER.uid}"` } })).status, 401);
});

test('workers see the pool and only their claimed orders', async () => {
  const o = await placeOrder();
  const w = await tok('w_suresh');
  assert.equal((await asUser(w, 'GET', 'orderPool')).status, 200);
  assert.equal((await asUser(w, 'GET', 'orders')).status, 401, 'no full order list for workers');
  assert.equal((await asUser(w, 'GET', `orders/${o.pushKey}`)).status, 401, 'unclaimed order details hidden');
  await call('/api/staff/claim-order', { token: w, body: { pushKey: o.pushKey } });
  assert.equal((await asUser(w, 'GET', `orders/${o.pushKey}`)).status, 200);
  const q = await asUser(w, 'GET', 'orders', { query: { orderBy: '"claimedByUid"', equalTo: '"w_suresh"' } });
  assert.equal(q.status, 200);
  assert.equal((await asUser(await tok('w_ravi'), 'GET', `orders/${o.pushKey}`)).status, 401);
  assert.equal((await asUser(await tok('w_ravi'), 'GET', 'orders', { query: { orderBy: '"claimedByUid"', equalTo: '"w_suresh"' } })).status, 401);
  assert.equal((await asUser(await customerToken(), 'GET', 'orderPool')).status, 401, 'customers cannot read the pool');
  assert.equal((await asUser(await tok('w_old'), 'GET', 'orderPool')).status, 401, 'disabled staff locked out');
});

test('financial records: workers read only their own, nobody writes from the client', async () => {
  await db.put('collections/ord_x', { workerUid: 'w_suresh', cash: 100, upi: 0 });
  await db.put('collections/ord_y', { workerUid: 'w_ravi', cash: 50, upi: 0 });
  const s = await tok('w_suresh');
  assert.equal((await asUser(s, 'GET', 'collections/ord_x')).status, 200);
  assert.equal((await asUser(s, 'GET', 'collections/ord_y')).status, 401);
  assert.equal((await asUser(s, 'GET', 'collections')).status, 401);
  assert.equal((await asUser(s, 'GET', 'collections', { query: { orderBy: '"workerUid"', equalTo: '"w_suresh"' } })).status, 200);
  assert.equal((await asUser(s, 'PUT', 'collections/ord_x/cash', { body: 0 })).status, 401);
  assert.equal((await asUser(s, 'PUT', 'cashHandovers/h1', { body: { workerUid: 'w_suresh', status: 'confirmed', receivedAmount: 1 } })).status, 401);
  const owner = await tok('owner_demo');
  assert.equal((await asUser(owner, 'GET', 'collections')).status, 200);
  assert.equal((await asUser(owner, 'PUT', 'collections/ord_x/cash', { body: 0 })).status, 401, 'even the owner corrects via audited API');
  assert.equal((await asUser(await tok('c_anita'), 'GET', 'collections')).status, 200, 'cashier reads ledger');
  assert.equal((await asUser(await tok('c_anita'), 'GET', 'audit')).status, 401, 'cashier cannot read audit log');
});

test('staff records, admins list and OTP stores are protected', async () => {
  const s = await tok('w_suresh');
  assert.equal((await asUser(s, 'GET', 'staff')).status, 401, 'workers cannot read other workers');
  assert.equal((await asUser(s, 'GET', 'staff/w_ravi')).status, 401);
  assert.equal((await asUser(s, 'GET', 'staff/w_suresh')).status, 200);
  assert.equal((await asUser(s, 'PUT', 'staff/w_suresh/roleKey', { body: 'admin' })).status, 401, 'no self-promotion');
  assert.equal((await asUser(s, 'PUT', 'admins/w_suresh', { body: true })).status, 401);
  assert.equal((await asUser(s, 'GET', 'admins')).status, 401, 'admin list not enumerable');
  for (const p of ['deliveryOtps', 'emailOtps', 'upiRefs', 'rateLimits']) {
    assert.equal((await asUser(await tok('owner_demo'), 'GET', p)).status, 401, p);
  }
});

test('catalogue: public read, only managers/admins write, validated', async () => {
  assert.equal((await asUser(null, 'GET', 'products')).status, 200);
  assert.equal((await asUser(await customerToken(), 'PUT', 'products/prod_milk/price', { body: 1 })).status, 401);
  assert.equal((await asUser(await tok('w_suresh'), 'PUT', 'products/prod_milk/price', { body: 1 })).status, 401);
  assert.equal((await asUser(await tok('c_anita'), 'PUT', 'products/prod_milk/price', { body: 1 })).status, 401);
  assert.equal((await asUser(await tok('m_kiran'), 'PUT', 'products/prod_milk/price', { body: 30 })).status, 200);
  assert.equal((await asUser(await tok('m_kiran'), 'PUT', 'products/prod_milk/price', { body: -5 })).status, 401, 'validation rejects negative price');
  assert.equal((await asUser(await tok('m_kiran'), 'PUT', 'settings/deliveryFee', { body: 0 })).status, 401, 'manager cannot change settings');
  assert.equal((await asUser(await tok('owner_demo'), 'PUT', 'settings/deliveryFee', { body: 20 })).status, 200);
  assert.equal((await asUser(await tok('m_kiran'), 'PUT', 'productImages/prod_milk', { body: 'javascript:alert(1)' })).status, 401);
});

test('customer profile: own data only, cannot fake verification', async () => {
  const t = await customerToken();
  assert.equal((await asUser(t, 'PATCH', `users/${CUSTOMER.uid}/profile`, { body: { name: 'Lakshmi', lang: 'te' } })).status, 200);
  await db.put(`users/${CUSTOMER.uid}/profile/phoneVerified`, true);
  assert.equal((await asUser(await customerToken(CUSTOMER_B), 'PUT', `users/${CUSTOMER_B.uid}/profile/phoneVerified`, { body: true })).status, 401);
  assert.equal((await asUser(await customerToken(CUSTOMER_B), 'GET', `users/${CUSTOMER.uid}`)).status, 401);
  assert.equal((await asUser(t, 'PUT', `users/${CUSTOMER.uid}/isAdmin`, { body: true })).status, 401);
  assert.equal((await asUser(t, 'PUT', `users/${CUSTOMER.uid}/addresses/a1`, { body: { label: 'Home', address: 'Kamalanagar, Anantapur' } })).status, 200);
});

test('search misses: only small validated entries', async () => {
  assert.equal((await asUser(null, 'POST', 'searchMisses', { body: { term: 'paneer', timestamp: 1 } })).status, 200);
  assert.equal((await asUser(null, 'POST', 'searchMisses', { body: { term: 'x'.repeat(61), timestamp: 1 } })).status, 401);
  assert.equal((await asUser(null, 'POST', 'searchMisses', { body: { term: 'a', timestamp: 1, blob: 'y' } })).status, 401);
  assert.equal((await asUser(null, 'GET', 'searchMisses')).status, 401);
});

// ---------------- ID token verification (production verifier) ----------------
async function makeSigner() {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const kid = 'test-kid-' + Math.random().toString(36).slice(2);
  const fetchImpl = async () => new Response(JSON.stringify({ keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] }), { headers: { 'cache-control': 'max-age=60' } });
  const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
  const sign = async (payload, header = { alg: 'RS256', kid }) => {
    const input = `${b64(header)}.${b64(payload)}`;
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(input));
    return `${input}.${Buffer.from(sig).toString('base64url')}`;
  };
  return { sign, fetchImpl, kid };
}

test('production verifier rejects forged, tampered, expired and foreign tokens', async () => {
  const { sign, fetchImpl } = await makeSigner();
  const now = Math.floor(Date.now() / 1000);
  const good = { aud: 'k-store-ae9dd', iss: 'https://securetoken.google.com/k-store-ae9dd', sub: 'abc', iat: now - 10, exp: now + 3600, auth_time: now - 10, email: 'asha@example.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, ssPhone: '+919876500001' };
  const ok = await verifyFirebaseIdToken(await sign(good), 'k-store-ae9dd', fetchImpl);
  assert.equal(ok.uid, 'abc');
  assert.deepEqual([ok.email, ok.emailVerified, ok.signInProvider], ['asha@example.com', true, 'google.com']);
  assert.equal(ok.phone, '', 'old custom phone claims are ignored');
  const t = await sign(good);
  const [h, , s] = t.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ ...good, sub: 'owner_uid' })).toString('base64url');
  assert.equal(await verifyFirebaseIdToken(`${h}.${forgedPayload}.${s}`, 'k-store-ae9dd', fetchImpl), null, 'tampered payload');
  assert.equal(await verifyFirebaseIdToken(await sign({ ...good, exp: now - 1 }), 'k-store-ae9dd', fetchImpl), null, 'expired');
  assert.equal(await verifyFirebaseIdToken(await sign({ ...good, aud: 'other' }), 'k-store-ae9dd', fetchImpl), null, 'wrong audience');
  assert.equal(await verifyFirebaseIdToken(await sign({ ...good, iss: 'https://evil' }), 'k-store-ae9dd', fetchImpl), null, 'wrong issuer');
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(good)).toString('base64url')}.`;
  assert.equal(await verifyFirebaseIdToken(none, 'k-store-ae9dd', fetchImpl), null, 'alg none');
  assert.equal(await verifyFirebaseIdToken(await sign(good, { alg: 'RS256', kid: 'unknown' }), 'k-store-ae9dd', fetchImpl), null, 'unknown key');
});
