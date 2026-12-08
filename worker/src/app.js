// Sri Sai API — framework-free router with dependency injection so the exact same
// code runs on Cloudflare Workers (production) and under Node against emulators (tests).
import { ApiError, fail, newId } from './lib/util.js';
import { customerRoutes } from './routes/customer.js';
import { authRoutes } from './routes/auth.js';
import { staffRoutes } from './routes/staff.js';
import { adminRoutes } from './routes/admin.js';
import { financeRoutes } from './routes/finance.js';
import { runScheduled } from './routes/scheduled.js';

// ---------------- Roles & permissions ----------------
export const ROLE_PERMS = {
  owner: ['*'],
  admin: ['orders.read', 'orders.manage', 'products.manage', 'staff.manage', 'finance.read', 'finance.confirm', 'finance.adjust', 'reports', 'settings', 'customers.read'],
  manager: ['orders.read', 'orders.manage', 'products.manage', 'finance.read', 'reports', 'customers.read'],
  cashier: ['orders.read', 'finance.read', 'finance.confirm', 'reports'],
  delivery: ['staff.pack', 'staff.deliver'],
  packer: ['staff.pack']
};
export const STAFF_ROLES = Object.keys(ROLE_PERMS).filter(r => r !== 'owner');
export const ROLE_LABELS = { owner: 'Owner', admin: 'Admin', manager: 'Manager', cashier: 'Cashier', delivery: 'Delivery Worker', packer: 'Packing Staff' };

/** Maps a staff record to a role key. Legacy free-text roles never grant back-office access. */
export function roleOf(staff) {
  if (!staff) return null;
  if (staff.roleKey && ROLE_PERMS[staff.roleKey] && staff.roleKey !== 'owner') return staff.roleKey;
  const r = String(staff.role || '').toLowerCase();
  if (r.includes('packer') && !r.includes('deliver') && !r.includes('rider')) return 'packer';
  return 'delivery';
}

export function can(actor, perm) {
  if (!actor) return false;
  const p = ROLE_PERMS[actor.role] || [];
  return p.includes('*') || p.includes(perm);
}

// ---------------- HTTP helpers ----------------
const SEC_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY'
};

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = new Set(['https://srisaistores.in', 'https://www.srisaistores.in', 'https://localhost', 'http://localhost', 'capacitor://localhost',
    ...String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)]);
  const devOk = String(env.ALLOW_DEV_ORIGINS || '') === 'true' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
  const h = { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Firebase-AppCheck', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
  if (allowed.has(origin) || devOk) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...SEC_HEADERS, ...extra } });
}

// ---------------- App factory ----------------
export function createApp(deps) {
  const { env } = deps;
  const routes = new Map();
  const api = {
    get: (p, h, o) => routes.set(`GET ${p}`, { h, o: o || {} }),
    post: (p, h, o) => routes.set(`POST ${p}`, { h, o: o || {} })
  };
  customerRoutes(api);
  authRoutes(api);
  staffRoutes(api);
  adminRoutes(api);
  financeRoutes(api);

  api.get('/', () => json({ status: 'ok', service: 'Sri Sai API' }));
  api.get('/health', () => json({ status: 'ok', service: 'Sri Sai API' }));

  // Retired Razorpay / online-prepayment endpoints. Historical payment data stays in the database.
  for (const p of ['/api/verify-payment', '/api/razorpay-callback', '/api/razorpay-webhook', '/api/admin/refund-mismatch', '/api/admin/reconcile-order']) {
    api.post(p, () => fail(410, 'ONLINE_PAYMENTS_DISABLED', 'Online prepayment has been discontinued. Sri Sai accepts Cash or UPI on delivery only.'));
  }
  api.post('/api/verify-delivery-otp', () => fail(410, 'APP_UPDATE_REQUIRED', 'Please refresh the worker app. Delivery is now completed from the new delivery screen.'));

  async function handle(request) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    const route = routes.get(`${request.method} ${url.pathname}`);
    try {
      if (!route) fail(404, 'NOT_FOUND', 'Route not found');
      const ctx = await buildContext(request, url, deps, route.o);
      const res = await route.h(ctx);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (err) {
      if (err instanceof ApiError) {
        return json({ error: err.message, code: err.code, ...(err.extra || {}) }, err.status, cors);
      }
      const ref = newId('err');
      console.error(`[api] ${ref} ${request.method} ${url.pathname}:`, err && err.stack || err);
      return json({ error: 'Something went wrong on our side. Please try again.', code: 'SERVER_ERROR', ref }, 500, cors);
    }
  }

  return {
    fetch: handle,
    scheduled: () => runScheduled(makeCtxBase(deps))
  };
}

function makeCtxBase(deps) {
  const ctx = {
    ...deps,
    nowMs: deps.now ? deps.now() : Date.now(),
    async audit(action, fields = {}) {
      const id = newId('aud');
      const a = ctx.actor || {};
      await deps.db.put(`audit/${id}`, {
        action, timestamp: new Date(ctx.nowMs).toISOString(), at: ctx.nowMs,
        adminUid: a.uid || 'system', adminEmail: a.email || a.name || 'system', actorRole: a.role || 'system',
        ...fields
      }).catch(e => console.warn('[audit] write failed', e.message));
    },
    async alert(type, message, fields = {}) {
      const id = newId('alrt');
      await deps.db.put(`alerts/${id}`, { type, message, at: ctx.nowMs, read: false, ...fields }).catch(() => {});
    },
    async notifyCustomer(order, status) {
      try { await sendOrderPush(ctx, order, status); } catch (e) { console.warn('[push]', e.message); }
    }
  };
  return ctx;
}

async function buildContext(request, url, deps, opts) {
  const ctx = makeCtxBase(deps);
  ctx.request = request;
  ctx.url = url;
  ctx.ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown';

  if (request.method === 'POST') {
    const text = await request.text();
    if (text.length > 64 * 1024) fail(413, 'TOO_LARGE', 'Request is too large');
    try { ctx.body = text ? JSON.parse(text) : {}; } catch { fail(400, 'INVALID_JSON', 'Invalid JSON body'); }
    if (!ctx.body || typeof ctx.body !== 'object' || Array.isArray(ctx.body)) fail(400, 'INVALID_JSON', 'Invalid JSON body');
  } else {
    ctx.body = {};
  }

  // Optional App Check enforcement (enable once the web/Android clients are registered).
  if (String(deps.env.APP_CHECK_ENFORCE || '') === 'true' && deps.verifyAppCheck && !opts.skipAppCheck) {
    const t = request.headers.get('X-Firebase-AppCheck');
    if (!t || !(await deps.verifyAppCheck(t))) fail(401, 'APP_CHECK_FAILED', 'This app version is not recognised. Please update the app.');
  }

  const authz = request.headers.get('Authorization') || '';
  const token = authz.startsWith('Bearer ') ? authz.slice(7).trim() : '';
  ctx.user = token ? await deps.verifyIdToken(token) : null;
  ctx.requireUser = () => { if (!ctx.user) fail(401, 'UNAUTHORIZED', 'Please sign in again.'); return ctx.user; };
  ctx.loadActor = async () => {
    const u = ctx.requireUser();
    if (ctx.actor) return ctx.actor;
    const [isOwner, staff] = await Promise.all([deps.db.get(`admins/${u.uid}`), deps.db.get(`staff/${u.uid}`)]);
    if (isOwner === true) {
      ctx.actor = { uid: u.uid, email: u.email, name: (staff && staff.name) || 'Owner', role: 'owner', active: true, staff };
    } else if (staff && staff.active === true) {
      ctx.actor = { uid: u.uid, email: u.email, name: staff.name || 'Staff', role: roleOf(staff), active: true, staff };
    } else {
      ctx.actor = null;
    }
    return ctx.actor;
  };
  ctx.requirePerm = async (perm) => {
    const a = await ctx.loadActor();
    if (!a) fail(403, 'FORBIDDEN', 'Your account does not have staff access.');
    if (!can(a, perm)) fail(403, 'FORBIDDEN', 'You do not have permission for this action.');
    return a;
  };
  return ctx;
}

// ---------------- Customer push notifications ----------------
const PUSH = {
  en: {
    placed: ['Order placed ✅', (o) => `We have received order #${o.id} (₹${o.total}). Pay by cash or UPI when it arrives.`],
    accepted: ['Order accepted 👍', (o) => `Order #${o.id} has been accepted.`],
    packing: ['Packing your order 🧺', (o) => `We are packing order #${o.id}.`],
    packed: ['Order packed 📦', (o) => `Order #${o.id} is packed and ready.`],
    out_for_delivery: ['On the way 🛵', (o) => `Order #${o.id} is out for delivery. You will receive a delivery code when our partner arrives.`],
    arrived: ['Delivery partner arrived 🚪', (o) => `Order #${o.id}: share the delivery code sent to you only after receiving your items.`],
    delivered: ['Delivered ✅', (o) => `Order #${o.id} delivered. Thank you for shopping with Sri Sai!`],
    cancelled: ['Order cancelled', (o) => `Order #${o.id} was cancelled. No payment is due.`]
  },
  te: {
    placed: ['ఆర్డర్ వచ్చింది ✅', (o) => `ఆర్డర్ #${o.id} (₹${o.total}) అందింది. డెలివరీ సమయంలో నగదు లేదా UPI ద్వారా చెల్లించండి.`],
    accepted: ['ఆర్డర్ అంగీకరించబడింది 👍', (o) => `ఆర్డర్ #${o.id} అంగీకరించబడింది.`],
    packing: ['ప్యాకింగ్ జరుగుతోంది 🧺', (o) => `ఆర్డర్ #${o.id} ప్యాక్ చేస్తున్నాము.`],
    packed: ['ప్యాక్ అయింది 📦', (o) => `ఆర్డర్ #${o.id} సిద్ధంగా ఉంది.`],
    out_for_delivery: ['డెలివరీకి బయలుదేరింది 🛵', (o) => `ఆర్డర్ #${o.id} డెలివరీకి బయలుదేరింది. మా భాగస్వామి వచ్చినప్పుడు మీకు డెలివరీ కోడ్ వస్తుంది.`],
    arrived: ['డెలివరీ భాగస్వామి వచ్చారు 🚪', (o) => `ఆర్డర్ #${o.id}: సరుకులు అందిన తర్వాతే డెలివరీ కోడ్ చెప్పండి.`],
    delivered: ['డెలివరీ అయింది ✅', (o) => `ఆర్డర్ #${o.id} డెలివరీ అయింది. ధన్యవాదాలు!`],
    cancelled: ['ఆర్డర్ రద్దు', (o) => `ఆర్డర్ #${o.id} రద్దు చేయబడింది. ఎలాంటి చెల్లింపు అవసరం లేదు.`]
  }
};

async function sendOrderPush(ctx, order, status) {
  if (!order || !order.uid || !ctx.sendPush) return;
  const user = await ctx.db.get(`users/${order.uid}`);
  if (!user || (user.notificationPreferences && user.notificationPreferences.orderUpdates === false)) return;
  const tokens = Object.values(user.fcmTokens || {}).map(v => (typeof v === 'string' ? v : v && v.token)).filter(Boolean);
  if (!tokens.length) return;
  const lang = (user.profile && user.profile.lang) === 'te' ? 'te' : 'en';
  const m = PUSH[lang][status];
  if (!m) return;
  for (const t of tokens.slice(0, 5)) {
    await ctx.sendPush(t, { title: m[0], body: m[1](order), url: `./?order=${encodeURIComponent(order.id)}#orders`, orderId: order.id, tag: `sri-sai-order-${order.id}`, type: 'order_status_update' }).catch(() => {});
  }
}
