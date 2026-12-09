/**
 * Sri Sai service worker: offline shell for the customer storefront and web push.
 *
 * Never cached: API calls, Firebase/Google traffic, the admin and worker portals, and any
 * non-GET request. Order, payment and staff data are therefore always fetched live.
 * Built assets under /assets/ carry content hashes, so they are cached on first use.
 */
const VERSION = 'sri-sai-v33';
const SHELL = ['./', './index.html', './config.js', './manifest.json', './offline.html', './assets/logo/app-icon-192.png', './assets/logo/badge-96.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

function neverCache(url, req) {
  if (req.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true; // Firebase, Google, API worker, fonts handled by the browser
  return /\/(admin|worker|staff)(\.html|\/|$)/.test(url.pathname) || url.pathname.includes('/api/');
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (neverCache(url, req)) return;

  // Pages: network first so updates show immediately; fall back to the cached shell offline.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then((res) => {
        if (res.ok && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'))) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put('./index.html', copy));
        }
        return res;
      }).catch(async () => (await caches.match(req)) || (await caches.match('./index.html')) || caches.match('./offline.html'))
    );
    return;
  }

  // Hashed build assets: cache first.
  if (url.pathname.includes('/assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    })));
    return;
  }

  // Everything else (config.js, manifest, icons): network first, cache fallback.
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req)));
});

// ---- Web push (order status updates and opted-in offers) ----
self.addEventListener('push', (e) => {
  let title = 'Sri Sai', body = 'You have an update from Sri Sai.', data = {};
  try {
    if (e.data) {
      const p = e.data.json();
      const n = p.notification || p;
      title = n.title || title; body = n.body || body;
      data = p.data || p;
    }
  } catch { if (e.data) body = e.data.text(); }
  const orderId = data.orderId || '';
  const url = data.url || (orderId ? `./?order=${encodeURIComponent(orderId)}#orders` : './');
  e.waitUntil(self.registration.showNotification(title, {
    body,
    icon: './assets/logo/app-icon-192.png',
    badge: './assets/logo/badge-96.png',
    tag: data.tag || (orderId ? `sri-sai-order-${orderId}` : 'sri-sai'),
    renotify: true,
    data: { url, orderId, type: data.type || 'general' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  const target = new URL(d.url || './', self.registration.scope);
  // Which app the notification belongs to: the storefront, or the admin / worker panel.
  const appOf = (path) => (/\/(admin|worker)(\.html)?$/.exec(path) || [])[1] || 'store';
  const want = appOf(target.pathname);
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (!('focus' in c) || appOf(new URL(c.url).pathname) !== want) continue;
      c.focus();
      if (want === 'store' && d.orderId) c.postMessage({ type: 'NAVIGATE_TO_ORDER', orderId: d.orderId });
      return;
    }
    return self.clients.openWindow ? self.clients.openWindow(target.href) : undefined;
  }));
});
