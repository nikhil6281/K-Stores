// Minimal Firebase Realtime Database REST client with conditional (ETag) writes.

export function createRtdb({ baseUrl, getAuthHeader, fetchImpl = fetch, extraQuery = '' }) {
  const base = String(baseUrl || '').replace(/\/$/, '');
  if (!base) throw new Error('FIREBASE_DATABASE_URL is not configured');

  function url(path, query) {
    const p = String(path || '').replace(/^\/+|\/+$/g, '');
    const qs = new URLSearchParams(extraQuery);
    for (const [k, v] of Object.entries(query || {})) {
      if (v === undefined || v === null) continue;
      qs.set(k, typeof v === 'string' && k !== 'shallow' && k !== 'print' ? JSON.stringify(v) : String(v));
    }
    const s = qs.toString();
    return `${base}/${p}${p ? '' : ''}.json${s ? `?${s}` : ''}`;
  }

  async function call(method, path, { body, query, headers = {} } = {}) {
    const h = { 'Content-Type': 'application/json', ...headers };
    const auth = await getAuthHeader();
    if (auth) h.Authorization = auth;
    const res = await fetchImpl(url(path, query), { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    return res;
  }

  async function ok(res, what) {
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      throw new Error(`RTDB ${what} failed (${res.status}): ${t.slice(0, 200)}`);
    }
    return res.json();
  }

  const db = {
    async get(path, query) { return ok(await call('GET', path, { query }), `GET ${path}`); },
    /** Query helper: orderBy child equalTo/startAt/endAt/limit. Returns object (possibly empty). */
    async query(path, { orderBy, equalTo, startAt, endAt, limitToLast, limitToFirst } = {}) {
      const q = { orderBy };
      if (equalTo !== undefined) q.equalTo = equalTo;
      if (startAt !== undefined) q.startAt = startAt;
      if (endAt !== undefined) q.endAt = endAt;
      if (limitToLast !== undefined) q.limitToLast = limitToLast;
      if (limitToFirst !== undefined) q.limitToFirst = limitToFirst;
      const fixed = {};
      for (const [k, v] of Object.entries(q)) fixed[k] = typeof v === 'number' ? v : v; // strings JSON-encoded in url()
      return (await ok(await call('GET', path, { query: fixed }), `QUERY ${path}`)) || {};
    },
    async put(path, value) { return ok(await call('PUT', path, { body: value }), `PUT ${path}`); },
    async patch(path, value) { return ok(await call('PATCH', path, { body: value }), `PATCH ${path}`); },
    /** Atomic multi-location update at the root. Keys are paths. null deletes. */
    async update(paths) { return ok(await call('PATCH', '', { body: paths }), 'multi-path update'); },
    async remove(path) { await ok(await call('DELETE', path), `DELETE ${path}`); },
    async getWithEtag(path) {
      const res = await call('GET', path, { headers: { 'X-Firebase-ETag': 'true' } });
      const value = await ok(res, `GET ${path}`);
      return { value, etag: res.headers.get('ETag') };
    },
    /** Conditional PUT. Returns { ok: true } or { ok: false, value, etag } when changed by someone else. */
    async putIfMatch(path, value, etag) {
      const res = await call('PUT', path, { body: value, headers: { 'if-match': etag } });
      if (res.status === 412) {
        const latest = await res.json().catch(() => null);
        return { ok: false, value: latest, etag: res.headers.get('ETag') };
      }
      await ok(res, `PUT-IF ${path}`);
      return { ok: true };
    },
    /** Create only if absent. Returns true if created, false if something already existed. */
    async createIfAbsent(path, value) {
      const { value: cur, etag } = await db.getWithEtag(path);
      if (cur !== null) return false;
      return (await db.putIfMatch(path, value, etag)).ok;
    },
    /**
     * Optimistic transaction on a single location. fn(current) returns the new value,
     * or undefined to abort. Returns { committed, value }.
     */
    async transaction(path, fn, maxTries = 6) {
      let { value, etag } = await db.getWithEtag(path);
      for (let i = 0; i < maxTries; i++) {
        const next = fn(value);
        if (next === undefined) return { committed: false, value };
        const r = await db.putIfMatch(path, next, etag);
        if (r.ok) return { committed: true, value: next };
        ({ value, etag } = await db.getWithEtag(path));
      }
      throw new Error(`Transaction on ${path} did not converge`);
    }
  };
  return db;
}
