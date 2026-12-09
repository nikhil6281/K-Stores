// Live order updates: worker contact on the order, ratings, the customer inbox, staff pushes,
// unclaimed-order and low-stock alerts (API + rules, emulators).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, call, tok, db, customerToken, cartBody, asUser, placeOrder, readyAtDoor, deliveryCode, CUSTOMER, CUSTOMER_B, clockTick, getApp } from './helpers.mjs';
import { sentPushes } from '../../scripts/dev/harness.mjs';

const T = {
  cust: 'good-token-customer-a', custDead: 'dead-token-customer-a',
  suresh: 'tok-worker-suresh-0001', ravi: 'tok-worker-ravi-000001', kiran: 'tok-admin-kiran-000001',
  anita: 'tok-admin-anita-000001', old: 'tok-worker-disabled-001'
};
before(async () => {
  await fresh();
  await db.put(`users/${CUSTOMER.uid}/profile`, { name: 'Lakshmi', lang: 'te' });
  await db.put(`users/${CUSTOMER.uid}/fcmTokens`, {
    good: { token: T.cust, platform: 'web', updatedAt: new Date().toISOString() },
    gone: { token: T.custDead, platform: 'web', updatedAt: '2026-01-01T00:00:00.000Z' }
  });
  const dev = (token, app) => ({ token, app, updatedAt: Date.now() });
  await db.update({
    'staffTokens/w_suresh/t1': dev(T.suresh, 'worker'), 'staffTokens/w_ravi/t1': dev(T.ravi, 'worker'),
    'staffTokens/m_kiran/t1': dev(T.kiran, 'admin'), 'staffTokens/c_anita/t1': dev(T.anita, 'admin'),
    'staffTokens/w_old/t1': dev(T.old, 'worker'),
    'staff/w_suresh/shift': { status: 'online', since: Date.now() }
  });
});
const mark = () => sentPushes.length;
const sentTo = (from, token) => sentPushes.slice(from).filter(p => p.token === token);

test('a new order: English push + inbox for the customer, online workers and the admin panel are told, dead devices are removed', async () => {
  const n = mark();
  const o = await placeOrder();
  const [c] = sentTo(n, T.cust);
  assert.equal(c.title, 'Order placed', 'English even when the app is in Telugu');
  assert.equal(c.body, `We got order #${o.orderId} (₹${o.total}). Pay by cash or UPI on delivery.`);
  assert.equal(c.url, `./?order=${encodeURIComponent(o.orderId)}#orders`);
  assert.equal(sentTo(n, T.suresh)[0].title, 'New order available');
  assert.match(sentTo(n, T.suresh)[0].body, new RegExp(`^#${o.orderId} · ₹`));
  assert.equal(sentTo(n, T.ravi).length, 0, 'offline worker is not disturbed');
  assert.equal(sentTo(n, T.kiran)[0].title, 'New order');
  assert.equal(sentTo(n, T.kiran)[0].url, './admin.html#orders');
  assert.equal(sentTo(n, T.anita).length, 0, 'a cashier does not get order alerts');
  assert.equal(sentTo(n, T.old).length, 0, 'disabled staff get nothing');
  assert.equal(sentTo(n, T.custDead).length, 1);
  assert.equal(await db.get(`users/${CUSTOMER.uid}/fcmTokens/gone`), null, 'a device FCM reports as gone is removed');
  assert.ok(await db.get(`users/${CUSTOMER.uid}/fcmTokens/good`));
  const inbox = Object.values(await db.get(`users/${CUSTOMER.uid}/inbox`));
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].title, 'Order placed');
  assert.equal(inbox[0].orderId, o.orderId);
  assert.equal(inbox[0].read, false);
});

test('the inbox fills even with push turned off; deleted accounts are never re-created', async () => {
  await db.put(`users/${CUSTOMER.uid}/notificationPreferences/orderUpdates`, false);
  const n = mark();
  const o = await placeOrder();
  assert.equal(sentTo(n, T.cust).length, 0, 'no push when order updates are off');
  const inbox = Object.values(await db.get(`users/${CUSTOMER.uid}/inbox`));
  assert.ok(inbox.some(m => m.orderId === o.orderId), 'still in the in-app inbox');
  await db.put(`users/${CUSTOMER.uid}/notificationPreferences/orderUpdates`, true);
  const ob = await call('/api/create-order', { token: await customerToken(CUSTOMER_B), body: cartBody({ customer: { ...cartBody().customer, phone: CUSTOMER_B.phone } }) });
  assert.equal(ob.status, 200);
  assert.equal(await db.get(`users/${CUSTOMER_B.uid}`), null, 'no user record is created just for the inbox');
});

test('the worker\'s name and phone are on the order only while packing, packed or out for delivery', async () => {
  const o = await placeOrder();
  const t = await tok('w_suresh');
  assert.equal((await call('/api/staff/claim-order', { token: t, body: { pushKey: o.pushKey } })).status, 200);
  assert.equal((await db.get(`orders/${o.pushKey}`)).workerContact, undefined, 'accepted: not yet');
  await call('/api/staff/order/packing-item', { token: t, body: { pushKey: o.pushKey, index: 0, state: 'packed' } });
  let ord = await db.get(`orders/${o.pushKey}`);
  assert.equal(ord.status, 'packing');
  assert.deepEqual(ord.workerContact, { uid: 'w_suresh', name: 'Suresh', phone: '9000000001' });
  for (let i = 1; i < ord.items.length; i++) await call('/api/staff/order/packing-item', { token: t, body: { pushKey: o.pushKey, index: i, state: 'packed' } });
  assert.equal((await call('/api/staff/order/advance', { token: t, body: { pushKey: o.pushKey, to: 'packed' } })).status, 200);
  assert.equal((await db.get(`orders/${o.pushKey}/workerContact/uid`)), 'w_suresh');
  assert.equal((await call('/api/staff/order/advance', { token: t, body: { pushKey: o.pushKey, to: 'out_for_delivery' } })).status, 200);
  assert.equal((await db.get(`orders/${o.pushKey}/workerContact/phone`)), '9000000001');

  // The store hands the delivery to Ravi: his phone replaces Suresh's, and Ravi is told.
  const n = mark();
  const owner = await tok('owner_demo');
  const r = await call('/api/admin/order/assign', { token: owner, body: { pushKey: o.pushKey, staffUid: 'w_ravi', reason: 'Suresh is far away' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(await db.get(`orders/${o.pushKey}/workerContact`), { uid: 'w_ravi', name: 'Ravi', phone: '9000000002' });
  assert.equal(sentTo(n, T.ravi)[0].title, 'Order assigned to you');

  // Back to the store: no worker, no phone.
  assert.equal((await call('/api/admin/release-to-pool', { token: owner, body: { pushKey: o.pushKey, reason: 'Customer not home' } })).status, 200);
  ord = await db.get(`orders/${o.pushKey}`);
  assert.equal(ord.status, 'packed');
  assert.equal(ord.workerContact, undefined);
});

test('the phone is removed when the order is delivered; ratings: once, delivered only, own orders, low ones alert the store', async () => {
  const o = await readyAtDoor('w_suresh');
  assert.equal(await db.get(`orders/${o.pushKey}/workerContact/phone`), '9000000001');
  const cust = await customerToken();
  const early = await call('/api/order/rate', { token: cust, body: { pushKey: o.pushKey, stars: 5 } });
  assert.equal(early.status, 400);
  assert.equal(early.data.code, 'NOT_DELIVERED');
  const done = await call('/api/staff/order/complete', { token: o.token, body: { pushKey: o.pushKey, otp: await deliveryCode(o.pushKey), payment: { method: 'cash', cashAmount: o.total } } });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(await db.get(`orders/${o.pushKey}/workerContact`), null, 'phone removed when the order ends');

  assert.equal((await call('/api/order/rate', { token: cust, body: { pushKey: o.pushKey, stars: 0 } })).status, 400);
  assert.equal((await call('/api/order/rate', { token: cust, body: { pushKey: o.pushKey, stars: 4.5 } })).status, 400);
  assert.equal((await call('/api/order/rate', { token: await customerToken(CUSTOMER_B), body: { pushKey: o.pushKey, stars: 1 } })).status, 403);
  const ok = await call('/api/order/rate', { token: cust, body: { pushKey: o.pushKey, stars: 2, comment: '  Milk packet was leaking <b>  ' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const rating = await db.get(`orders/${o.pushKey}/rating`);
  assert.equal(rating.stars, 2);
  assert.equal(rating.workerUid, 'w_suresh');
  assert.equal(rating.comment, 'Milk packet was leaking <b>', 'trimmed; like all free text it is escaped where it is shown');
  const again = await call('/api/order/rate', { token: cust, body: { pushKey: o.pushKey, stars: 5 } });
  assert.equal(again.status, 409);
  assert.equal(again.data.code, 'ALREADY_RATED');
  assert.ok(Object.values(await db.get('alerts')).some(a => a.type === 'low_rating' && a.orderKey === o.pushKey), 'low rating alerts the store');
  // Customers cannot write a rating (or anything else) on the order directly.
  const direct = await asUser(cust, 'PUT', `orders/${o.pushKey}/rating`, { body: { stars: 5, at: Date.now() } });
  assert.notEqual(direct.status, 200);
});

test('inbox rules: the customer reads and marks their own messages, but cannot create or change them', async () => {
  const cust = await customerToken();
  const inbox = await db.get(`users/${CUSTOMER.uid}/inbox`);
  const id = Object.keys(inbox)[0];
  assert.equal((await asUser(cust, 'GET', `users/${CUSTOMER.uid}/inbox`)).status, 200);
  assert.equal((await asUser(cust, 'PATCH', `users/${CUSTOMER.uid}/inbox/${id}`, { body: { read: true } })).status, 200);
  assert.equal(await db.get(`users/${CUSTOMER.uid}/inbox/${id}/read`), true);
  assert.notEqual((await asUser(cust, 'PATCH', `users/${CUSTOMER.uid}/inbox/${id}`, { body: { title: 'You won ₹1000' } })).status, 200);
  assert.notEqual((await asUser(cust, 'PUT', `users/${CUSTOMER.uid}/inbox/fake1`, { body: { title: 'Fake', body: 'x', at: 1, read: false } })).status, 200);
  assert.notEqual((await asUser(await customerToken(CUSTOMER_B), 'GET', `users/${CUSTOMER.uid}/inbox`)).status, 200);
  assert.equal((await asUser(cust, 'DELETE', `users/${CUSTOMER.uid}/inbox/${id}`)).status, 200, 'a message can be removed');
});

test('the inbox keeps only the newest 50 messages', async () => {
  const old = {};
  for (let i = 0; i < 55; i++) old[`nt_0${String(i).padStart(3, '0')}aaaaaaaaaa`] = { title: 'Old', body: 'x', type: 'general', url: './', at: i, read: true };
  await db.put(`users/${CUSTOMER.uid}/inbox`, old);
  const o = await placeOrder();
  const inbox = await db.get(`users/${CUSTOMER.uid}/inbox`);
  assert.equal(Object.keys(inbox).length, 50);
  assert.ok(Object.values(inbox).some(n => n.orderId === o.orderId), 'the new message is kept');
  assert.equal(inbox.nt_0000aaaaaaaaaa, undefined, 'the oldest go first');
});

test('staff device rules: own device only, active staff only, worker/admin app only; nobody can read them', async () => {
  const good = { token: 'tok-worker-suresh-0002', app: 'worker', updatedAt: Date.now() };
  const suresh = await tok('w_suresh');
  assert.equal((await asUser(suresh, 'PUT', 'staffTokens/w_suresh/t2', { body: good })).status, 200);
  assert.notEqual((await asUser(suresh, 'GET', 'staffTokens/w_suresh')).status, 200, 'only the API reads devices');
  assert.notEqual((await asUser(suresh, 'PUT', 'staffTokens/w_ravi/t9', { body: good })).status, 200, 'not someone else\'s');
  assert.notEqual((await asUser(suresh, 'PUT', 'staffTokens/w_suresh/t3', { body: { ...good, app: 'customer' } })).status, 200);
  assert.notEqual((await asUser(suresh, 'PUT', 'staffTokens/w_suresh/t3', { body: { ...good, extra: 1 } })).status, 200);
  assert.notEqual((await asUser(await tok('w_old'), 'PUT', 'staffTokens/w_old/t2', { body: good })).status, 200, 'disabled staff');
  assert.notEqual((await asUser(await customerToken(), 'PUT', `staffTokens/${CUSTOMER.uid}/t1`, { body: good })).status, 200, 'customers');
  assert.equal((await asUser(suresh, 'DELETE', 'staffTokens/w_suresh/t2')).status, 200, 'a worker can turn their alerts off');
});

test('orders nobody takes for 5 minutes alert the admin panel once; low stock alerts once when crossed', async () => {
  await db.remove('alerts');
  const o = await placeOrder();
  await getApp().scheduled();
  assert.ok(!Object.values((await db.get('alerts')) || {}).some(a => a.type === 'order_unclaimed' && a.orderKey === o.pushKey), 'not before 5 minutes');
  clockTick(6 * 60000);
  const n = mark();
  await getApp().scheduled();
  let alerts = Object.values(await db.get('alerts')).filter(a => a.type === 'order_unclaimed' && a.orderKey === o.pushKey);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0].message, new RegExp(`#${o.orderId} has been not taken by any worker for \\d+ min`));
  assert.match(sentTo(n, T.kiran)[0].title, /waiting for a worker/);
  assert.equal(sentTo(n, T.suresh)[0].title, 'Orders are waiting');
  await getApp().scheduled();
  alerts = Object.values(await db.get('alerts')).filter(a => a.type === 'order_unclaimed' && a.orderKey === o.pushKey);
  assert.equal(alerts.length, 1, 'only once per order and step');

  await db.put('products/prod_tomatoes/stockQty', 7);
  const m = mark();
  const r = await call('/api/create-order', { token: await customerToken(), body: cartBody({ items: [{ id: 'prod_tomatoes', quantity: 3 }] }) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const low = Object.values(await db.get('alerts')).filter(a => a.type === 'low_stock' && a.productId === 'prod_tomatoes');
  assert.equal(low.length, 1);
  assert.equal(low[0].left, 4);
  assert.equal(sentTo(m, T.kiran).find(p => p.type === 'low_stock')?.title, 'Low stock');
  const r2 = await call('/api/create-order', { token: await customerToken(), body: cartBody({ items: [{ id: 'prod_tomatoes', quantity: 2 }], requestId: 'req_low_2' }) });
  assert.equal(r2.status, 200);
  assert.equal(Object.values(await db.get('alerts')).filter(a => a.type === 'low_stock' && a.productId === 'prod_tomatoes').length, 1, 'not again while already low');
});
