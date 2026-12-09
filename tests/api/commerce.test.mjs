// Sizes, deals, coupons, fees, tips, readable order numbers and "Notify me" (API + rules, emulators).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fresh, call, tok, db, customerToken, cartBody, asUser, CUSTOMER, CUSTOMER_B, clockTick } from './helpers.mjs';

before(fresh);

const order = async (body, c = CUSTOMER) => { await db.remove('rateLimits'); return call('/api/create-order', { token: await customerToken(c), body: cartBody(body) }); };

test('catalog lists sizes, a live deal, low stock and banners', async () => {
  const r = await call('/api/catalog');
  assert.equal(r.status, 200);
  const pot = r.data.products.prod_potatoes;
  assert.deepEqual(pot.variants.map(v => [v.id, v.label, v.price, v.mrp]), [['v500', '500 g', 18, 22], ['v1k', '1 kg', 32, 40], ['v2k', '2 kg', 60, 80]]);
  assert.equal(pot.variants[2].left, 3, '"Only 3 left" for the 2 kg pack');
  assert.equal(r.data.products.prod_curd.left, 3);
  assert.equal(r.data.products.prod_paneer.price, 85, 'deal price shown');
  assert.equal(r.data.products.prod_paneer.mrp, 110);
  assert.ok(r.data.products.prod_paneer.dealEndsAt > Date.now());
  assert.equal(r.data.banners.length, 2);
  assert.equal(r.data.settings.etaMinutes, 30);
  assert.deepEqual(r.data.settings.tipOptions, [10, 20, 30]);
});

test('sizes are priced on the server; a size is required for products that have sizes', async () => {
  let r = await order({ items: [{ id: 'prod_potatoes', quantity: 2 }, { id: 'prod_milk', quantity: 1 }] });
  assert.equal(r.status, 409, 'no size chosen');
  assert.equal(r.data.code, 'OUT_OF_STOCK');
  r = await order({ items: [{ id: 'prod_potatoes', variantId: 'v500', quantity: 2, price: 1 }, { id: 'prod_potatoes', variantId: 'v1k', quantity: 1 }, { id: 'prod_milk', quantity: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const o = await db.get(`orders/${r.data.pushKey}`);
  assert.deepEqual(o.items.map(i => [i.id, i.variantLabel || '', i.price, i.quantity]), [['prod_potatoes', '500 g', 18, 2], ['prod_potatoes', '1 kg', 32, 1], ['prod_milk', '', 34, 1]]);
  assert.equal(o.subtotal, 18 * 2 + 32 + 34);
  assert.equal(o.deliveryFee, 25);
  assert.equal(o.total, o.subtotal + 25);
});

test('size stock is reserved atomically and restored on cancel', async () => {
  let r = await order({ items: [{ id: 'prod_potatoes', variantId: 'v2k', quantity: 4 }, { id: 'prod_milk', quantity: 2 }] });
  assert.equal(r.status, 409, 'only 3 left');
  assert.equal(r.data.unavailable[0].available, 3);
  r = await order({ items: [{ id: 'prod_potatoes', variantId: 'v2k', quantity: 3 }] });
  assert.equal(r.status, 200);
  assert.equal(await db.get('products/prod_potatoes/variants/v2k/stockQty'), 0);
  assert.notEqual(await db.get('products/prod_potatoes/inStock'), false, 'other sizes stay on sale');
  const cat = await call('/api/catalog');
  assert.equal(cat.data.products.prod_potatoes.variants.find(v => v.id === 'v2k').inStock, false);
  assert.equal(cat.data.products.prod_potatoes.inStock, true);
  const c = await call('/api/cancel-order', { token: await customerToken(), body: { pushKey: r.data.pushKey } });
  assert.equal(c.status, 200);
  assert.equal(await db.get('products/prod_potatoes/variants/v2k/stockQty'), 3);
});

test('deal of the day price applies until it ends', async () => {
  let r = await order({ items: [{ id: 'prod_paneer', quantity: 1 }] });
  assert.equal(r.status, 200);
  assert.equal((await db.get(`orders/${r.data.pushKey}`)).items[0].price, 85);
  await db.put('deals/prod_paneer/endsAt', Date.now() - 1000);
  r = await order({ items: [{ id: 'prod_paneer', quantity: 1 }] });
  assert.equal((await db.get(`orders/${r.data.pushKey}`)).items[0].price, 95, 'back to the normal price');
});

test('readable order numbers count up per day', async () => {
  const a = await order({}); const b = await order({});
  const ia = (await db.get(`orders/${a.data.pushKey}`)).id, ib = (await db.get(`orders/${b.data.pushKey}`)).id;
  assert.match(ia, /^SS-\d{8}-\d{4}$/);
  assert.equal(Number(ib.slice(-4)), Number(ia.slice(-4)) + 1);
  assert.equal(a.data.orderId, ia);
});

test('coupons: preview, minimum order, expiry, one use per customer, released on cancel', async () => {
  const t = await customerToken(CUSTOMER_B);
  const items = [{ id: 'prod_rice_5kg', quantity: 1 }];
  // Preview needs sign-in for a coupon; reports the reason instead of failing the whole quote.
  let q = await call('/api/cart/quote', { body: { items, couponCode: 'WELCOME50' } });
  assert.equal(q.status, 200); assert.equal(q.data.couponError.code, 'UNAUTHORIZED');
  q = await call('/api/cart/quote', { token: t, body: { items, couponCode: 'WELCOME50' } });
  assert.equal(q.data.coupon.discount, 50);
  assert.deepEqual([q.data.subtotal, q.data.discount, q.data.deliveryFee, q.data.total], [340, 50, 0, 290]);
  q = await call('/api/cart/quote', { token: t, body: { items: [{ id: 'prod_milk', quantity: 2 }], couponCode: 'WELCOME50' } });
  assert.equal(q.data.couponError.code, 'COUPON_MIN_ORDER');
  q = await call('/api/cart/quote', { token: t, body: { items, couponCode: 'OLDCODE' } });
  assert.equal(q.data.couponError.code, 'COUPON_EXPIRED');
  q = await call('/api/cart/quote', { token: t, body: { items, couponCode: 'NOPE99' } });
  assert.equal(q.data.couponError.code, 'COUPON_INVALID');
  // Percent with a cap, and free delivery.
  q = await call('/api/cart/quote', { token: t, body: { items: [{ id: 'prod_atta_5kg', quantity: 2 }], couponCode: 'SAVE10' } });
  assert.equal(q.data.discount, 40, '10% of 490 capped at 40');
  q = await call('/api/cart/quote', { token: t, body: { items: [{ id: 'prod_paneer', quantity: 1 }, { id: 'prod_milk', quantity: 2 }], couponCode: 'FREEDEL' } });
  assert.equal(q.data.deliveryFee, 0);

  const place = (extra) => order({ items, couponCode: 'WELCOME50', ...extra }, CUSTOMER_B);
  let r = await place({ expectedTotal: 290 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let o = await db.get(`orders/${r.data.pushKey}`);
  assert.deepEqual([o.couponCode, o.discount, o.total, o.amountDue], ['WELCOME50', 50, 290, 290]);
  assert.equal(await db.get(`couponRedemptions/WELCOME50/${CUSTOMER_B.uid}/count`), 1);
  const again = await place({});
  assert.equal(again.status, 400); assert.equal(again.data.code, 'COUPON_USED');
  // Cancelling gives the use back.
  assert.equal((await call('/api/cancel-order', { token: t, body: { pushKey: r.data.pushKey } })).status, 200);
  assert.equal(await db.get(`couponRedemptions/WELCOME50/${CUSTOMER_B.uid}/count`), 0);
  r = await place({});
  assert.equal(r.status, 200);
  // The coupon list marks it used.
  const list = await call('/api/coupons', { token: t });
  assert.equal(list.data.coupons.find(c => c.code === 'WELCOME50').used, true);
  assert.equal(list.data.coupons.some(c => c.code === 'OLDCODE'), false, 'expired coupons are not listed');
});

test('tips must be one of the options; handling fee comes from settings', async () => {
  let r = await order({ tip: 7 });
  assert.equal(r.status, 400); assert.equal(r.data.code, 'INVALID_TIP');
  await db.put('settings/handlingFee', 5);
  r = await order({ tip: 20 });
  assert.equal(r.status, 200);
  const o = await db.get(`orders/${r.data.pushKey}`);
  assert.deepEqual([o.tip, o.handlingFee, o.total], [20, 5, o.subtotal + o.deliveryFee + 5 + 20]);
  assert.equal(o.amountDue, o.total);
  await db.put('settings/handlingFee', 0);
});

test('worker collects the coupon-adjusted amount when an item is unavailable at packing', async () => {
  const t = await customerToken(CUSTOMER_B);
  await db.remove(`couponRedemptions/SAVE10/${CUSTOMER_B.uid}`);
  const r = await order({ items: [{ id: 'prod_atta_5kg', quantity: 1 }, { id: 'prod_milk', quantity: 1 }], couponCode: 'SAVE10' }, CUSTOMER_B);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const w = await tok('w_suresh');
  assert.equal((await call('/api/staff/claim-order', { token: w, body: { pushKey: r.data.pushKey } })).status, 200);
  await call('/api/staff/order/packing-item', { token: w, body: { pushKey: r.data.pushKey, index: 0, state: 'packed' } });
  await call('/api/staff/order/packing-item', { token: w, body: { pushKey: r.data.pushKey, index: 1, state: 'unavailable' } });
  const o = await db.get(`orders/${r.data.pushKey}`);
  // 245 atta - 24.5 (10%) + 25 delivery (below free threshold) = 245.5
  assert.equal(o.amountDue, 245.5);
  void t;
});

test('notify me: saved by the API, sent when back in stock, then cleared', async () => {
  await db.put('products/prod_eggs/inStock', false);
  const t = await customerToken();
  assert.equal((await call('/api/notify-me', { body: { productId: 'prod_eggs' } })).status, 401);
  const r = await call('/api/notify-me', { token: t, body: { productId: 'prod_eggs' } });
  assert.equal(r.status, 200);
  assert.ok(await db.get(`stockAlerts/prod_eggs/${CUSTOMER.uid}`));
  assert.ok(await db.get(`users/${CUSTOMER.uid}/stockAlerts/prod_eggs`));
  // Customers cannot write alerts or other people's wishlists directly.
  assert.equal((await asUser(t, 'PUT', `stockAlerts/prod_eggs/${CUSTOMER.uid}`, { body: 1 })).status, 401);
  assert.equal((await asUser(t, 'PUT', `users/${CUSTOMER.uid}/stockAlerts/prod_milk`, { body: 1 })).status, 401);
  assert.equal((await asUser(t, 'PUT', `users/${CUSTOMER.uid}/wishlist/prod_milk`, { body: Date.now() })).status, 200);
  assert.equal((await asUser(t, 'PUT', `users/${CUSTOMER_B.uid}/wishlist/prod_milk`, { body: Date.now() })).status, 401);
  const { getApp } = await import('./helpers.mjs');
  await getApp().scheduled();
  assert.ok(await db.get(`stockAlerts/prod_eggs/${CUSTOMER.uid}`), 'still out of stock: kept');
  await db.put('products/prod_eggs/inStock', true);
  await getApp().scheduled();
  assert.equal(await db.get(`stockAlerts/prod_eggs/${CUSTOMER.uid}`), null);
  assert.equal(await db.get(`users/${CUSTOMER.uid}/stockAlerts/prod_eggs`), null);
  clockTick(0);
});

test('rules: coupons and redemptions are private; deals and banners are public and staff-managed', async () => {
  const cust = await customerToken();
  assert.equal((await asUser(cust, 'GET', 'coupons')).status, 401);
  assert.equal((await asUser(cust, 'GET', 'couponRedemptions')).status, 401);
  assert.equal((await asUser(cust, 'GET', 'counters')).status, 401);
  assert.equal((await asUser(null, 'GET', 'deals')).status, 200);
  assert.equal((await asUser(null, 'GET', 'banners')).status, 200);
  assert.equal((await asUser(cust, 'PUT', 'deals/prod_milk', { body: { price: 1, endsAt: Date.now() + 1e6 } })).status, 401);
  assert.equal((await asUser(cust, 'PUT', 'coupons/FREE100', { body: { type: 'flat', value: 100 } })).status, 401);
  const mgr = await tok('m_kiran');
  assert.equal((await asUser(mgr, 'PUT', 'deals/prod_milk', { body: { price: 30, endsAt: Date.now() + 1e6 } })).status, 200);
  assert.equal((await asUser(mgr, 'PUT', 'banners/b9', { body: { title: 'Weekend sale', theme: 'saffron' } })).status, 200);
  assert.equal((await asUser(mgr, 'PUT', 'coupons/MGR10', { body: { type: 'flat', value: 10 } })).status, 401, 'coupons are owner/admin only');
  const owner = await tok('owner_demo');
  assert.equal((await asUser(owner, 'PUT', 'coupons/OWNER10', { body: { type: 'percent', value: 10, minOrder: 100, active: true } })).status, 200);
  assert.equal((await asUser(owner, 'PUT', 'coupons/BAD95', { body: { type: 'percent', value: 95 } })).status !== 200, true, 'percent is capped at 90');
  assert.equal((await asUser(owner, 'PUT', 'coupons/lower', { body: { type: 'flat', value: 10 } })).status !== 200, true, 'codes are upper-case');
  assert.equal((await asUser(owner, 'PUT', 'products/prod_milk/variants/x1', { body: { label: '1 L', price: 64, mrp: 60 } })).status !== 200, true, 'MRP below price is refused');
  assert.equal((await asUser(owner, 'PUT', 'products/prod_milk/variants/x1', { body: { label: '1 L', price: 64, mrp: 70 } })).status, 200);
  await db.remove('deals/prod_milk'); await db.remove('products/prod_milk/variants');
});

test('customers can cancel only before packing starts; the payment preference is stored', async () => {
  const r = await order({ items: [{ id: 'prod_milk', quantity: 2 }], payPref: 'upi' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await db.get(`orders/${r.data.pushKey}`)).payPref, 'upi');
  const bad = await order({ items: [{ id: 'prod_milk', quantity: 2 }], payPref: 'card' });
  assert.equal((await db.get(`orders/${bad.data.pushKey}`)).payPref, undefined, 'unknown preferences are ignored');
  const w = await tok('w_suresh');
  assert.equal((await call('/api/staff/claim-order', { token: w, body: { pushKey: r.data.pushKey } })).status, 200);
  assert.equal((await call('/api/staff/order/advance', { token: w, body: { pushKey: r.data.pushKey, to: 'packing' } })).status, 200);
  const c = await call('/api/cancel-order', { token: await customerToken(), body: { pushKey: r.data.pushKey } });
  assert.equal(c.status, 400);
  assert.equal(c.data.code, 'CANNOT_CANCEL');
  assert.equal((await db.get(`orders/${r.data.pushKey}`)).status, 'packing');
  const ok = await call('/api/cancel-order', { token: await customerToken(), body: { pushKey: bad.data.pushKey } });
  assert.equal(ok.status, 200, 'still cancellable before packing');
});
