import { fail, sha256Hex } from './util.js';

/** Fixed-window limiter stored in RTDB (server-only node). Throws 429 when exceeded. */
export async function rateLimit(ctx, bucket, key, limit, windowSec, message) {
  const id = (await sha256Hex(`${bucket}:${key}`)).slice(0, 32);
  const now = ctx.nowMs;
  const r = await ctx.db.transaction(`rateLimits/${id}`, (cur) => {
    if (!cur || now - cur.start >= windowSec * 1000) return { start: now, n: 1, exp: now + windowSec * 1000 };
    if (cur.n >= limit) return undefined;
    return { ...cur, n: cur.n + 1 };
  });
  if (!r.committed) {
    const waitMin = Math.max(1, Math.ceil((r.value.start + windowSec * 1000 - now) / 60000));
    fail(429, 'RATE_LIMITED', message || `Too many attempts. Please try again in ${waitMin} minute(s).`, { retryAfterMinutes: waitMin });
  }
}
