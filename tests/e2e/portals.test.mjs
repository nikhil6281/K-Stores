// Browser end-to-end test of all three portals against the Firebase emulators.
// Needs: `npm run emulators`, `npm run dev:api` and `npx vite` (http://127.0.0.1:5173) running.
// Resets the emulator data at the start. Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { adminDb, resetEmulators } from '../../scripts/dev/harness.mjs';
import { seed } from '../../scripts/dev/seed.mjs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173';
const API = process.env.E2E_API || 'http://127.0.0.1:8787';
const SHOTS = process.env.E2E_SHOTS || '';
const CUSTOMER_PHONE = '9876509999', WORKER_PHONE = '9000000011', OWNER_PHONE = '9000000099';
const db = adminDb();
let browser, cust, work, admin;
const errors = [];

const reachable = async (u) => { try { await fetch(u); return true; } catch { return false; } };
const lastCode = async (phone) => (await (await fetch(`${API}/__dev/outbox?phone=${phone}`)).json()).pop()?.code;
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
async function page(width) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${width}px pageerror: ${e.message}`));
  return p;
}

const ready = (await reachable(`${API}/api/catalog`)) && (await reachable(BASE));

before(async () => {
  if (!ready) return;
  await resetEmulators();
  await seed();
  await db.put('staff/staff_inv_e2e1', { name: 'Ravi Kumar', phone: WORKER_PHONE, roleKey: 'delivery', role: 'Delivery Worker', active: true, createdAt: Date.now() });
  await db.patch('settings', { merchantUpiId: 'srisai@okaxis', merchantUpiName: 'Sri Sai Stores', storeHours: { mode: 'force_open', open: '07:00', close: '21:00' } });
  const ownerUid = 'usr_p_' + crypto.createHash('sha256').update('91' + OWNER_PHONE).digest('hex').slice(0, 20);
  await db.put(`admins/${ownerUid}`, true);
  browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
  cust = await page(400); work = await page(400); admin = await page(1360);
});
after(async () => { await browser?.close(); });

test('customer browses, searches in Telugu transliteration, logs in and places a COD order', { skip: !ready && 'dev servers not running' }, async () => {
  await cust.goto(BASE + '/?emu=1');
  await cust.waitForSelector('.pcard .add-btn:not([disabled])');
  await cust.fill('#searchInput', 'tamata');
  await cust.waitForTimeout(400);
  assert.match((await cust.$$eval('.pcard .nm', (e) => e.map((x) => x.textContent))).join(','), /Tomato/);
  await cust.fill('#searchInput', '');
  await cust.waitForTimeout(300);
  for (const b of (await cust.$$('.pcard .add-btn:not([disabled])')).slice(0, 3)) await b.click();
  await cust.click('#cartBar');
  assert.match(await cust.textContent('#cartBody'), /Pay on Delivery/);
  assert.doesNotMatch(await cust.textContent('#cartBody'), /Razorpay|Pay online|card/i);
  await cust.click('#placeBtn');
  await cust.fill('#lgPhone', CUSTOMER_PHONE);
  await cust.click('#lgSend');
  await cust.waitForSelector('#lgOtp');
  await cust.fill('#lgOtp', await lastCode(CUSTOMER_PHONE));
  await cust.waitForTimeout(2000);
  await cust.click('#placeBtn');
  await cust.waitForSelector('#aName');
  await cust.fill('#aName', 'Lakshmi Devi');
  await cust.fill('#aAddr', 'Door 4-12, Rudrampeta Main Road, Anantapur');
  await cust.click('#aSave');
  await cust.waitForTimeout(1000);
  await cust.click('#placeBtn');
  await cust.waitForSelector('#goTrack', { timeout: 15000 });
  await shot(cust, 'customer-placed');
  await cust.click('#goTrack');
  await cust.waitForSelector('#trk .steps');
  const orders = Object.values(await db.get('orders'));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].paymentMethod, 'cod');
  assert.equal(orders[0].status, 'placed');
  // Offers are opt-in: off by default, and the switch stores the customer's choice.
  const custUid = orders[0].uid;
  await cust.goto(BASE + '/?emu=1#account');
  await cust.waitForSelector('[data-act="offers"]');
  assert.match(await cust.textContent('[data-act="offers"] .badge'), /Off/);
  await cust.click('[data-act="offers"]');
  await cust.waitForFunction(() => /On/.test(document.querySelector('[data-act="offers"] .badge')?.textContent || ''));
  assert.equal(await db.get(`users/${custUid}/notificationPreferences/offersAndReminders`), true);
});

test('worker claims, packs (one item unavailable), delivers with doorstep code and records split payment', { skip: !ready && 'dev servers not running' }, async () => {
  await work.goto(BASE + '/worker.html?emu=1');
  await work.fill('.lg-id', WORKER_PHONE);
  await work.click('.lg-send');
  await work.waitForSelector('.lg-otp');
  await work.fill('.lg-otp', await lastCode(WORKER_PHONE));
  await work.waitForSelector('#shiftBtn', { timeout: 15000 });
  await work.click('#shiftBtn');
  await work.waitForSelector('#shiftBtn.on');
  assert.match(await work.textContent('#shiftBtn'), /Online/);
  await work.click('.wnav [data-tab="pool"]');
  await work.click('[data-claim]:not([disabled])');
  await work.click('#od [data-adv="packing"]');
  await work.waitForSelector('#od .tick');
  await work.click('#od .na-btn');
  await work.waitForTimeout(800);
  for (let i = 0; i < 5; i++) {
    const ticks = await work.$$('#od .chk:not(.done):not(.na) .tick');
    if (!ticks.length) break;
    await ticks[0].click(); await work.waitForTimeout(700);
  }
  await work.click('#od [data-adv="packed"]');
  await work.click('#od [data-adv="out_for_delivery"]');
  await work.click('#od [data-reached]');
  await work.waitForSelector('#pOtp', { timeout: 10000 });
  await work.click('[data-pm="upi"]');
  await work.waitForSelector('#qrBox svg');
  await work.$eval('#qrBox', (e) => e.scrollIntoView({ block: 'center' }));
  await shot(work, 'worker-upi-qr');
  await work.click('[data-pm="split"]');
  const due = Number((await work.textContent('.due-box .v')).replace(/[^\d.]/g, ''));
  await work.fill('#pUpi', '20');
  await work.check('#pSeen');
  await work.fill('#pRef', 'utr123456789');
  // Customer hands over the next ₹100 note for the cash part; the app shows the change to give back.
  const given = Math.ceil((due - 20 + 1) / 100) * 100;
  await work.fill('#pGiven', String(given));
  assert.match(await work.textContent('#changeBox'), new RegExp(String(given - (due - 20))));
  await work.$eval('#changeBox', (e) => e.scrollIntoView({ block: 'center' }));
  await shot(work, 'worker-cash-change');

  // The customer (not the worker) sees the code in the app; it matches the one sent.
  await cust.goto(BASE + '/?emu=1#orders');
  await cust.click('[data-act="track"]');
  await cust.waitForSelector('[data-act="show-code"]', { timeout: 15000 });
  await cust.click('[data-act="show-code"]');
  await cust.waitForSelector('.code-box');
  const code = (await cust.textContent('.code-box')).trim();
  assert.equal(code, await lastCode(CUSTOMER_PHONE));
  assert.doesNotMatch(await work.content(), new RegExp(code));

  await work.fill('#pOtp', code === '000000' ? '111111' : '000000');
  await work.click('[data-complete]');
  await work.waitForTimeout(1200);
  await work.fill('#pOtp', code);
  await work.click('[data-complete]');
  await work.waitForSelector('#okDone', { timeout: 10000 });
  await work.click('#okDone');
  const coll = Object.values(await db.get('collections'))[0];
  assert.equal(coll.cash + coll.upi, due);
  assert.equal(coll.upiRef, 'UTR123456789');
  assert.equal(coll.cashTendered, given);
  assert.equal(coll.changeGiven, given - (due - 20));
  assert.equal(coll.otpVerified, true);
  await work.click('.wnav [data-tab="today"]');
  await work.waitForSelector('#hoBtn', { timeout: 10000 });
  await work.click('#hoBtn');
  await work.click('#hoGo');
  await work.waitForSelector('text=waiting for owner', { timeout: 10000 });
  await shot(work, 'worker-today');
});

test('owner confirms cash handover, verifies UPI, edits a price, adds staff, saves settings and exports a report', { skip: !ready && 'dev servers not running' }, async () => {
  await admin.goto(BASE + '/admin.html?emu=1');
  await admin.fill('.lg-id', OWNER_PHONE);
  await admin.click('.lg-send');
  await admin.waitForSelector('.lg-otp');
  await admin.fill('.lg-otp', await lastCode(OWNER_PHONE));
  await admin.waitForSelector('#dashFin .kpi', { timeout: 15000 });
  await admin.click('[data-nav="finance"]');
  await admin.waitForSelector('[data-hoc]', { timeout: 10000 });
  await admin.click('[data-hoc]');
  await admin.click('#hcGo');
  await admin.waitForTimeout(1500);
  const ho = Object.values(await db.get('cashHandovers'))[0];
  assert.equal(ho.status, 'confirmed');
  await admin.click('[data-nav="upi"]');
  await admin.click('[data-uv]');
  await admin.waitForTimeout(1200);
  assert.equal(Object.values(await db.get('upiReconciliations'))[0].status, 'verified');
  await admin.click('[data-nav="products"]');
  await admin.click('[data-pe]');
  await admin.fill('#fP', '41');
  await admin.fill('#fM', '55');
  await admin.click('#fGo');
  await admin.waitForTimeout(1000);
  assert.equal(Object.keys((await db.get('priceHistory')) || {}).length, 1);
  await admin.click('[data-nav="staff"]');
  await admin.click('#sNew');
  await admin.fill('#stN', 'Venkat');
  await admin.fill('#stP', '9000000077');
  await admin.click('#stGo');
  await admin.waitForTimeout(1000);
  assert.ok(Object.values(await db.get('staff')).some((s) => s.name === 'Venkat' && s.roleKey === 'delivery'));
  await admin.click('[data-nav="settings"]');
  await admin.fill('[name="merchantUpiId"]', 'srisaistores@okicici');
  await admin.click('#setSave');
  await admin.waitForTimeout(800);
  assert.equal(await db.get('settings/merchantUpiId'), 'srisaistores@okicici');
  await admin.click('[data-nav="reports"]');
  const [dl] = await Promise.all([admin.waitForEvent('download'), admin.click('[data-rep="collections"]')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  assert.match(csv, /UTR123456789,verified,Yes/);
  assert.doesNotMatch(csv, new RegExp(CUSTOMER_PHONE));
  await shot(admin, 'admin-reports');
  assert.deepEqual(errors, []);
});
