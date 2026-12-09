import { devApp, outbox, tokenFor, resetEmulators, adminDb, DB_HOST, NS, signInWithCustomToken, passwordAuth, createAuthUser } from '../../scripts/dev/harness.mjs';
export { signInWithCustomToken, passwordAuth, createAuthUser, outbox };
import { seed } from '../../scripts/dev/seed.mjs';

export const clock = { offset: 0 };
export const now = () => Date.now() + clock.offset;

let app = null;
export function getApp(env) {
  if (env) return devApp({ now, env });
  if (!app) app = devApp({ now });
  return app;
}

export async function fresh() {
  clock.offset = 0;
  outbox.length = 0;
  await resetEmulators();
  await seed();
}

export const db = adminDb();
const tokens = {};
export async function tok(uid, claims) {
  const k = uid + JSON.stringify(claims || {});
  if (!tokens[k]) tokens[k] = await tokenFor(uid, claims);
  return tokens[k];
}
export function clearTokens() { for (const k of Object.keys(tokens)) delete tokens[k]; }

export async function call(path, { token, body, method, app: a, ip } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip || '10.0.0.1' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const m = method || (body !== undefined ? 'POST' : 'GET');
  const res = await (a || getApp()).fetch(new Request(`http://api.local${path}`, { method: m, headers, body: m === 'POST' ? JSON.stringify(body || {}) : undefined }));
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

/** Last email sign-in code the API "sent" (dev outbox). */
export function lastEmailCode(email) {
  const m = [...outbox].reverse().find(o => o.email === email);
  return m && m.code;
}

/** The delivery code exactly as the customer sees it in the app (Orders → Show delivery code). */
export async function deliveryCode(pushKey, c = CUSTOMER) {
  const r = await call('/api/order/delivery-code', { token: await customerToken(c), body: { pushKey } });
  if (r.status !== 200) throw new Error('delivery-code ' + JSON.stringify(r.data));
  return r.data.code;
}

/** Client-side REST access to the emulator as a given signed-in user (rules enforced). */
export async function asUser(idToken, method, path, { body, query } = {}) {
  const qs = new URLSearchParams({ ns: NS, ...(idToken ? { auth: idToken } : {}), ...(query || {}) });
  const r = await fetch(`http://${DB_HOST}/${path}.json?${qs}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: r.status, data: await r.json().catch(() => null) };
}

export const CUSTOMER = { uid: 'usr_cust_a', phone: '9876500001' };
export const CUSTOMER_B = { uid: 'usr_cust_b', phone: '9876500002' };

export async function customerToken(c = CUSTOMER) {
  return tok(c.uid, { ssPhone: `+91${c.phone}` });
}

export function cartBody(extra = {}) {
  return {
    items: [{ id: 'prod_tomatoes', quantity: 2 }, { id: 'prod_onions', quantity: 1 }, { id: 'prod_milk', quantity: 2 }],
    customer: { name: 'Lakshmi Devi', phone: CUSTOMER.phone, address: 'H.No 4-12, Kamalanagar, Anantapur 515001', landmark: 'Near Tower Clock' },
    requestId: `req_${Math.random().toString(36).slice(2, 12)}`,
    ...extra
  };
}

/** Places and returns a confirmed COD order for CUSTOMER. */
export async function placeOrder(extra) {
  await db.remove('rateLimits');
  const r = await call('/api/create-order', { token: await customerToken(), body: cartBody(extra) });
  if (r.status !== 200) throw new Error('placeOrder failed ' + JSON.stringify(r.data));
  return r.data;
}

/** Moves an order to out_for_delivery + arrived for worker uid. */
export async function readyAtDoor(workerUid = 'w_suresh') {
  const o = await placeOrder();
  const t = await tok(workerUid);
  const claim = await call('/api/staff/claim-order', { token: t, body: { pushKey: o.pushKey } });
  if (claim.status !== 200) throw new Error('claim ' + JSON.stringify(claim.data));
  const order = await db.get(`orders/${o.pushKey}`);
  for (let i = 0; i < order.items.length; i++) await call('/api/staff/order/packing-item', { token: t, body: { pushKey: o.pushKey, index: i, state: 'packed' } });
  const p = await call('/api/staff/order/advance', { token: t, body: { pushKey: o.pushKey, to: 'packed' } });
  if (p.status !== 200) throw new Error('packed ' + JSON.stringify(p.data));
  const d = await call('/api/staff/order/advance', { token: t, body: { pushKey: o.pushKey, to: 'out_for_delivery' } });
  if (d.status !== 200) throw new Error('ofd ' + JSON.stringify(d.data));
  clockTick(50000);
  const r = await call('/api/staff/order/reached', { token: t, body: { pushKey: o.pushKey } });
  if (r.status !== 200) throw new Error('reached ' + JSON.stringify(r.data));
  return { ...o, token: t, total: (await db.get(`orders/${o.pushKey}`)).amountDue };
}

export function clockTick(ms) { clock.offset += ms; }
