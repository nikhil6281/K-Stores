// Admin insights: the customer list (kept in customerIndex), one customer's history, and worker
// performance (admin view + the worker's own "Completed today").
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, call, tok, db, customerToken, placeOrder, readyAtDoor, deliveryCode, CUSTOMER, CUSTOMER_B } from './helpers.mjs';

const OWNER = 'owner_demo';
let delivered;

before(async () => {
  await fresh();
  await db.put(`users/${CUSTOMER.uid}/profile`, { name: 'Lakshmi Devi', email: 'lakshmi@example.com', createdAt: '2026-01-05T10:00:00.000Z' });
  await db.put(`users/${CUSTOMER.uid}/addresses/adr_home`, { id: 'adr_home', tag: 'home', name: 'Lakshmi Devi', phone: CUSTOMER.phone, address: 'H.No 4-12, Kamalanagar', pin: '515001', isDefault: true, geo: { lat: 14.68, lng: 77.6, accuracy: 12 } });
  await db.put(`users/${CUSTOMER_B.uid}/profile`, { name: 'Ramesh', createdAt: '2026-02-01T10:00:00.000Z' });
  delivered = await readyAtDoor('w_suresh');
  const done = await call('/api/staff/order/complete', { token: delivered.token, body: { pushKey: delivered.pushKey, otp: await deliveryCode(delivered.pushKey), payment: { method: 'cash', cashAmount: delivered.total } } });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  await db.patch(`orders/${delivered.pushKey}`, { rating: { stars: 4, at: Date.now(), workerUid: 'w_suresh' } });
});

const list = async (who, qs = '') => call(`/api/admin/customers${qs}`, { token: await tok(who) });
const row = (r, uid) => r.data.customers.find(c => c.uid === uid);

test('customer list: built from existing data the first time, owner and manager only', async () => {
  assert.equal(await db.get('meta/customerIndex'), null);
  const r = await list(OWNER);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const meta = await db.get('meta/customerIndex');
  assert.equal(meta.version, 1);
  const a = row(r, CUSTOMER.uid);
  assert.equal(a.name, 'Lakshmi Devi');
  assert.equal(a.email, 'lakshmi@example.com');
  assert.equal(a.phone, CUSTOMER.phone);
  assert.equal(a.orders, 1);
  assert.equal(a.delivered, 1);
  assert.equal(a.spent, delivered.total);
  assert.equal(row(r, CUSTOMER_B.uid).orders, 0, 'customers who never ordered are listed too');
  assert.ok(r.data.totals.customers >= 2);
  assert.equal(r.data.totals.ordered >= 1, true);

  assert.equal((await list('m_kiran')).status, 200, 'manager can see customers');
  assert.equal((await list('c_anita')).status, 403, 'cashier cannot');
  assert.equal((await list('w_suresh')).status, 403, 'workers cannot');
  assert.equal((await call('/api/admin/customers', { token: await customerToken() })).status, 403, 'customers cannot');
  assert.equal((await call('/api/admin/customers')).status, 401);
});

test('customer list: kept up to date by new orders and deliveries, search and sort', async () => {
  const before_ = row(await list(OWNER), CUSTOMER.uid);
  await placeOrder();
  const after = row(await list(OWNER), CUSTOMER.uid);
  assert.equal(after.orders, before_.orders + 1, 'a new order counts without a rebuild');
  assert.ok(after.lastOrderAt >= before_.lastOrderAt);

  const byPhone = await list(OWNER, `?q=${CUSTOMER.phone.slice(-5)}`);
  assert.deepEqual(byPhone.data.customers.map(c => c.uid), [CUSTOMER.uid]);
  const byName = await list(OWNER, '?q=rames');
  assert.deepEqual(byName.data.customers.map(c => c.uid), [CUSTOMER_B.uid]);
  const bySpent = await list(OWNER, '?sort=spent&limit=1');
  assert.equal(bySpent.data.customers.length, 1);
  assert.equal(bySpent.data.customers[0].uid, CUSTOMER.uid);
});

test('one customer: profile, addresses with pin, order history and totals', async () => {
  const r = await call(`/api/admin/customer?uid=${CUSTOMER.uid}`, { token: await tok('m_kiran') });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const c = r.data.customer;
  assert.equal(c.name, 'Lakshmi Devi');
  assert.equal(c.addresses.length, 1);
  assert.deepEqual(c.addresses[0].geo, { lat: 14.68, lng: 77.6 });
  assert.equal(c.orders.length, 2);
  assert.ok(c.orders[0].createdAt >= c.orders[1].createdAt, 'newest first');
  const d = c.orders.find(o => o.key === delivered.pushKey);
  assert.equal(d.status, 'delivered');
  assert.equal(d.worker, 'Suresh');
  assert.equal(d.stars, 4);
  assert.equal(c.stats.delivered, 1);
  assert.equal(c.stats.orders, 2);
  assert.equal((await call(`/api/admin/customer?uid=${CUSTOMER.uid}`, { token: await tok('c_anita') })).status, 403);
  assert.equal((await call('/api/admin/customer?uid=nobody_here', { token: await tok(OWNER) })).status, 404);
});

test('recount: owner/admin only; a deleted account leaves the list', async () => {
  assert.equal((await call('/api/admin/customers/rebuild', { token: await tok('m_kiran'), body: {} })).status, 403);
  const r = await call('/api/admin/customers/rebuild', { token: await tok(OWNER), body: {} });
  assert.equal(r.status, 200);
  assert.ok(r.data.count >= 2);
  const del = await call('/api/account/delete', { token: await customerToken(CUSTOMER_B), body: { confirm: true } });
  assert.equal(del.status, 200, JSON.stringify(del.data));
  assert.equal(await db.get(`customerIndex/${CUSTOMER_B.uid}`), null);
  assert.equal(row(await list(OWNER), CUSTOMER_B.uid), undefined);
});

test('worker "Completed today": count, average time, the order and its rating', async () => {
  const r = await call('/api/staff/summary', { token: delivered.token });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const w = r.data.work;
  assert.equal(w.delivered, 1);
  assert.equal(w.packed, 1);
  assert.equal(typeof w.avgTotalMins, 'number');
  assert.equal(w.completed.length, 1);
  assert.equal(w.completed[0].key, delivered.pushKey);
  assert.equal(w.completed[0].amount, delivered.total);
  assert.equal(w.completed[0].stars, 4);
  assert.equal(r.data.work.ratingAvg, 4);
  const other = await call('/api/staff/summary', { token: await tok('w_ravi') });
  assert.equal(other.data.work.delivered, 0, 'another worker sees only their own work');
});

test('team performance: who delivered and packed, with permissions and range limits', async () => {
  const r = await call('/api/admin/staff/performance', { token: await tok(OWNER) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const suresh = r.data.workers.find(w => w.uid === 'w_suresh');
  assert.equal(suresh.delivered, 1);
  assert.equal(suresh.packed, 1);
  assert.equal(suresh.ratingAvg, 4);
  assert.equal(suresh.completed, undefined, 'the team view has no per-order rows');
  const ravi = r.data.workers.find(w => w.uid === 'w_ravi');
  assert.ok(ravi, 'active delivery workers are listed even with no orders');
  assert.equal(ravi.delivered, 0);
  assert.equal(r.data.workers[0].uid, 'w_suresh', 'busiest first');
  assert.equal(r.data.workers.some(w => w.uid === 'c_anita'), false, 'cashiers are not listed');
  assert.equal(r.data.totals.delivered, 1);

  assert.equal((await call('/api/admin/staff/performance', { token: await tok('c_anita') })).status, 200, 'reports permission is enough');
  assert.equal((await call('/api/admin/staff/performance', { token: await tok('w_suresh') })).status, 403);
  assert.equal((await call('/api/admin/staff/performance?from=2026-01-01&to=2026-06-30', { token: await tok(OWNER) })).status, 400);
  const past = await call('/api/admin/staff/performance?from=2026-01-01&to=2026-01-02', { token: await tok(OWNER) });
  assert.equal(past.status, 200);
  assert.equal(past.data.workers.find(w => w.uid === 'w_suresh').delivered, 0);
});

test('rules: nobody reads the customer list straight from the database', async () => {
  const { asUser } = await import('./helpers.mjs');
  for (const who of [await customerToken(), await tok('m_kiran'), await tok(OWNER)]) {
    assert.equal((await asUser(who, 'GET', 'customerIndex')).status, 401);
    assert.equal((await asUser(who, 'GET', `customerIndex/${CUSTOMER.uid}`)).status, 401);
    assert.equal((await asUser(who, 'PUT', `customerIndex/${CUSTOMER.uid}/spent`, { body: 1 })).status, 401);
    assert.equal((await asUser(who, 'GET', 'meta/customerIndex')).status, 401);
  }
});

test('dashboard sales: orders, delivered sales, average order, by hour, top products; permissions', async () => {
  const r = await call('/api/admin/sales', { token: await tok(OWNER) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = r.data;
  const all = Object.values(await db.get('orders')).filter(o => o.status !== 'payment_pending');
  const live = all.filter(o => !['cancelled', 'expired'].includes(o.status));
  assert.equal(s.orders, live.length);
  assert.equal(s.delivered, 1);
  assert.equal(s.sales, delivered.total);
  assert.equal(s.aov, delivered.total);
  assert.equal(s.hourly.length, 24);
  assert.equal(s.hourly.reduce((a, b) => a + b, 0), live.length);
  assert.equal(s.daily.length, 1);
  assert.equal(s.daily[0].orders, live.length);
  assert.equal(s.top[0].id, 'prod_tomatoes');
  assert.equal(s.top[0].qty, 2 * live.length);
  assert.ok(s.top.length <= 8);

  // A cancelled order counts as cancelled, not as a sale.
  const o = await placeOrder();
  assert.equal((await call('/api/cancel-order', { token: await customerToken(), body: { pushKey: o.pushKey } })).status, 200);
  const r2 = await call('/api/admin/sales', { token: await tok('c_anita') });
  assert.equal(r2.status, 200, 'cashier (finance) can see sales');
  assert.equal(r2.data.cancelled, s.cancelled + 1);
  assert.equal(r2.data.orders, s.orders);

  assert.equal((await call('/api/admin/sales', { token: await tok('w_suresh') })).status, 403);
  assert.equal((await call('/api/admin/sales?from=2026-01-01&to=2026-12-31', { token: await tok(OWNER) })).status, 400);
  const week = await call('/api/admin/sales?from=2026-01-01&to=2026-01-07', { token: await tok(OWNER) });
  assert.equal(week.status, 200);
  assert.equal(week.data.daily.length, 7);
  assert.equal(week.data.orders, 0);
});
