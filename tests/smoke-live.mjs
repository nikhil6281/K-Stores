// Live smoke test (no sign-in, no orders): node tests/smoke-live.mjs [baseUrl]
// Loads the store, searches, fills a cart, opens checkout, and opens the worker, admin and policy pages,
// failing on page errors or failed same-site requests.
import fs from 'node:fs';
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'https://srisaistores.in';
const SHOTS = process.env.SMOKE_SHOTS || '';
const browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
const problems = [];
async function open(path, width = 400) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${path}: page error: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_BLOCKED_BY_CLIENT|ERR_TUNNEL_CONNECTION_FAILED|Content Security Policy.*gstatic/i.test(m.text())) problems.push(`${path}: console: ${m.text().slice(0, 200)}`); });
  p.on('response', (r) => { const u = r.url(); if (r.status() >= 400 && (u.startsWith(BASE) || u.includes('workers.dev'))) problems.push(`${path}: HTTP ${r.status()} ${u}`); });
  await p.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return p;
}
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };

const c = await open('/');
await c.waitForSelector('.pcard', { timeout: 30000 });
const count = (await c.$$('.pcard')).length;
await shot(c, 'live-home');
await c.fill('#searchInput', 'palu');
await c.waitForTimeout(1500); // typing is debounced and the search screen slides in
if (!(await c.$$('.pcard')).length) problems.push('search: "palu" (milk) found nothing');
const found = (await c.$$('.pcard')).length;
await c.fill('#searchInput', '');
await c.waitForTimeout(300);
await c.click('#searchBack'); // search stays open on an empty box; Back returns to the home page
await c.waitForSelector('.home', { timeout: 10000 });
// Single-size products add straight away ("inc"); multi-size ones open a size picker, so skip those.
for (const b of (await c.$$('.pcard .add-btn[data-act="inc"]:not([disabled])')).slice(0, 2)) { await b.click(); await c.waitForTimeout(150); }
await c.click('#cartBar');
await c.waitForSelector('#cartBody', { timeout: 10000 });
await c.waitForTimeout(800);
const cartText = await c.textContent('#cartBody');
if (!/Cash on delivery[\s\S]*UPI on delivery/.test(cartText)) problems.push('cart: cash / UPI on delivery options not shown');
if (!/Bill details[\s\S]*Grand total/.test(cartText)) problems.push('cart: bill details not shown');
if (/Razorpay|Pay online/i.test(cartText)) problems.push('cart: online payment text still shown');
await shot(c, 'live-cart');
await c.click('#placeBtn');
await c.waitForSelector('.auth .btn-google', { timeout: 10000 });
console.log(`store: ${count} products shown, search "palu" (milk) -> ${found}, checkout asks for sign-in`);

for (const [path, sel] of [['/worker.html', '.btn-google:visible'], ['/admin.html', '.btn-google:visible'], ['/worker', 'body'], ['/admin', 'body']]) {
  const p = await open(path, path.startsWith('/admin') ? 1280 : 400);
  await p.waitForSelector(sel, { timeout: 20000 });
  await p.waitForTimeout(1500);
  await shot(p, 'live' + path.replace(/[/.]/g, '-'));
  console.log(`${path}: ${(await p.title()) || '(no title)'}`);
}
for (const path of ['/privacy-policy.html', '/terms.html', '/refund-policy.html', '/shipping-policy.html', '/contact-us.html', '/delete-account.html', '/about-us.html']) {
  const p = await open(path);
  const txt = await p.textContent('body');
  if (/Razorpay|Compliant/i.test(txt)) problems.push(`${path}: outdated text`);
  console.log(`${path}: ok`);
}
await browser.close();
if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }
console.log('LIVE SMOKE TEST PASSED');
