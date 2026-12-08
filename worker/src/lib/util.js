// Shared helpers for the Sri Sai API (Cloudflare Worker, also runs under Node 20+).

export class ApiError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || null;
  }
}

export const fail = (status, code, message, extra) => { throw new ApiError(status, code, message, extra); };

const enc = new TextEncoder();

export function toHex(buf) {
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(str) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(String(str))));
}

export async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, enc.encode(String(msg))));
}

export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export function randomHex(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return toHex(a);
}

/** Unbiased cryptographically random integer in [0, max). */
export function randomInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const a = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(a);
    if (a[0] < limit) return a[0] % max;
  }
}

export function randomOtp6() {
  return String(randomInt(1000000)).padStart(6, '0');
}

export function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}${randomHex(5)}`;
}

/** Firebase keys may not contain . $ # [ ] / */
export function isSafeKey(k) {
  return typeof k === 'string' && k.length > 0 && k.length <= 120 && !/[.$#[\]/\x00-\x1f\x7f]/.test(k);
}

export function requireKey(k, name = 'id') {
  if (!isSafeKey(k)) fail(400, 'INVALID_PARAM', `A valid ${name} is required`);
  return k;
}

export function cleanText(v, max = 200) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, max);
}

export function money(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

/** Returns 10-digit Indian mobile or null. */
export function phone10(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  let p = d;
  if (d.length === 12 && d.startsWith('91')) p = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) p = d.slice(1);
  return /^[6-9]\d{9}$/.test(p) ? p : null;
}

export function maskPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  return d.length >= 10 ? `+91 ••••• •${d.slice(-4)}` : '';
}

// ---- Time (store operates in IST) ----
export const IST_OFFSET_MS = 330 * 60 * 1000;

export function istDateKey(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Start (inclusive) / end (exclusive) epoch ms of an IST calendar date YYYY-MM-DD. */
export function istDayBounds(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey || '')) fail(400, 'INVALID_DATE', 'Date must be YYYY-MM-DD');
  const start = Date.parse(`${dateKey}T00:00:00.000Z`) - IST_OFFSET_MS;
  return [start, start + 86400000];
}

export function humanOrderId(nowMs) {
  const d = new Date(nowMs + IST_OFFSET_MS).toISOString();
  return `${d.slice(2, 4)}${d.slice(5, 7)}${d.slice(8, 10)}-${String(randomInt(10000)).padStart(4, '0')}`;
}

export function parseRange(url, nowMs) {
  const from = url.searchParams.get('from') || istDateKey(nowMs);
  const to = url.searchParams.get('to') || from;
  const [start] = istDayBounds(from);
  const [, end] = istDayBounds(to);
  if (end <= start) fail(400, 'INVALID_RANGE', '"to" must be on or after "from"');
  if (end - start > 370 * 86400000) fail(400, 'INVALID_RANGE', 'Range cannot exceed one year');
  return { from, to, start, end };
}

export function csvEscape(v) {
  let s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers, rows) {
  return [headers.map(csvEscape).join(','), ...rows.map(r => r.map(csvEscape).join(','))].join('\r\n') + '\r\n';
}

export function b64url(bytes) {
  let bin = '';
  const u = typeof bytes === 'string' ? enc.encode(bytes) : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlToBytes(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---- AES-GCM helper used to keep a customer-viewable copy of the delivery OTP ----
async function aesKey(secret) {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(String(secret)));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealString(secret, plain) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(secret), enc.encode(plain));
  return `${b64url(iv)}.${b64url(ct)}`;
}

export async function openString(secret, sealed) {
  const [iv, ct] = String(sealed || '').split('.');
  if (!iv || !ct) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlToBytes(iv) }, await aesKey(secret), b64urlToBytes(ct));
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}
