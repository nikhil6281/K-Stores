// Browser end-to-end test of all three portals against the Firebase emulators.
// Needs: `npm run emulators`, `npm run dev:api` and `npx vite` (http://127.0.0.1:5173) running.
// Resets the emulator data at the start. Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { adminDb, resetEmulators, createAuthUser, googleSignIn } from '../../scripts/dev/harness.mjs';
import { seed } from '../../scripts/dev/seed.mjs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173';
const API = process.env.E2E_API || 'http://127.0.0.1:8787';
const SHOTS = process.env.E2E_SHOTS || '';
const CUSTOMER_PHONE = '9876509999', CUSTOMER_EMAIL = 'lakshmi.devi@example.com', WORKER_EMAIL = 'ravi.worker@example.com', OWNER_EMAIL = 'owner@example.com';
const OLD_PHONE = '9876508888';
let custUid = null;
const db = adminDb();
let browser, cust, work, admin;
const errors = [];

const reachable = async (u) => { try { await fetch(u); return true; } catch { return false; } };
// Resources this sandbox cannot reach (web fonts, product photos on other sites) are not app errors.
const external = (t) => /Failed to load resource|ERR_TUNNEL|ERR_NAME|ERR_CONNECTION|fonts\.g/.test(t);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
async function page(width, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, acceptDownloads: true, hasTouch: width < 600, ...opts });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${width}px pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !external(m.text())) errors.push(`${width}px console: ${m.text()}`); });
  return p;
}
const NO_PIN = /\bPIN\b|WhatsApp code|mobile number and/i;
/**
 * Presses "Continue with Google". The real Google window cannot open against the emulators,
 * so (in emulator mode only) the app signs in with this stand-in Google account instead.
 */
async function googleSignInUI(p, email, name) {
  await p.evaluate(([e, n]) => { window.__E2E_GOOGLE_ACCOUNT = { email: e, name: n }; }, [email, name]);
  await p.click('.auth .btn-google');
}

const ready = (await reachable(`${API}/api/catalog`)) && (await reachable(BASE));

before(async () => {
  if (!ready) return;
  await resetEmulators();
  await seed();
  await db.put('staff/staff_inv_e2e1', { name: 'Ravi Kumar', email: WORKER_EMAIL, phone: '9000000011', roleKey: 'delivery', role: 'Delivery Worker', active: true, createdAt: Date.now() });
  await db.patch('settings', { merchantUpiId: 'srisai@okaxis', merchantUpiName: 'Sri Sai Stores', storeHours: { mode: 'force_open', open: '07:00', close: '21:00' } });
  // The owner already has a Google account in Firebase (as in production: admins/{uid} = true).
  const { uid: ownerUid } = await googleSignIn(OWNER_EMAIL, 'Owner');
  await db.put(`admins/${ownerUid}`, true);
  await db.put(`staff/${ownerUid}`, { name: 'Owner', email: OWNER_EMAIL, active: true, roleKey: 'admin', role: 'Admin' });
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
  await cust.waitForSelector('.search-home'); // empty search box: recent and trending searches
  await cust.click('#searchBack');
  await cust.waitForSelector('.home');
  // Floating pill nav: 5 icon tabs, detached from the bottom edge, never covering the cart bar.
  assert.equal(await cust.$$eval('.bnav .nav-tab', (e) => e.length), 5);
  const nav = await cust.$eval('.bnav', (e) => { const r = e.getBoundingClientRect(); return { bottom: innerHeight - r.bottom, left: r.left, right: innerWidth - r.right }; });
  assert.ok(nav.bottom >= 8 && nav.left >= 12 && nav.right >= 12, 'nav floats with margins ' + JSON.stringify(nav));
  assert.equal(await cust.isHidden('#cartBadge'), true, 'no badge for an empty cart');
  await shot(cust, 'customer-home-nav');
  // ADD turns into a stepper in place (products with several sizes open the size picker instead).
  for (let i = 0; i < 3; i++) { await cust.click('.pcard .add-btn[data-act="inc"]'); await cust.waitForTimeout(150); }
  assert.ok(await cust.$('.pcard .stepper'), 'ADD became a quantity stepper');
  assert.equal((await cust.textContent('#cartBadge')).trim(), '3');
  const [navBox, barBox] = await Promise.all([cust.$eval('.bnav', (e) => e.getBoundingClientRect().toJSON()), cust.$eval('#cartBar', (e) => e.getBoundingClientRect().toJSON())]);
  assert.ok(barBox.bottom <= navBox.top, 'cart bar sits above the nav');
  const pad = await cust.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom));
  assert.ok(pad >= 860 - barBox.top, 'page content can scroll clear of the cart bar and nav');
  await shot(cust, 'customer-cart-nav');
  // Tabs: the sliding highlight follows the active tab.
  await cust.click('.bnav [data-view="cats"]');
  await cust.waitForSelector('.bnav [data-view="cats"].on');
  assert.equal(await cust.$eval('.bnav-ind', (e) => e.style.getPropertyValue('--i')), '1');
  await cust.click('.bnav [data-view="home"]');
  await cust.click('.bnav [data-view="cart"]');
  assert.match(await cust.textContent('#cartBody'), /Cash on delivery[\s\S]*UPI on delivery/);
  assert.match(await cust.textContent('#cartBody'), /Bill details[\s\S]*Grand total/);
  await cust.waitForSelector('.bnav', { state: 'hidden', timeout: 2000 }); // the bottom nav hides while the cart is open
  assert.doesNotMatch(await cust.textContent('#cartBody'), /Razorpay|Pay online|card/i);
  await cust.click('#placeBtn');
  // Sign-in sheet: one "Continue with Google" button. No password, email code or PIN anywhere.
  await cust.waitForSelector('.auth .btn-google');
  assert.deepEqual(await cust.$$eval('.auth > *', (e) => e.map((x) => x.tagName)), ['BUTTON', 'DIV', 'P']);
  assert.match(await cust.textContent('.auth .btn-google'), /Continue with Google/);
  for (const sel of ['.auth-tabs', 'input[type="password"]', 'input[type="email"]', '#auCode', '.pin-input']) assert.equal(await cust.$(sel), null, sel);
  assert.doesNotMatch(await cust.textContent('.sheet'), NO_PIN);
  assert.doesNotMatch(await cust.textContent('.sheet'), /password|email code|OTP/i);
  await cust.waitForTimeout(400); // let the sheet finish sliding in
  await shot(cust, 'customer-signin');
  await googleSignInUI(cust, CUSTOMER_EMAIL, 'Lakshmi Devi');
  await cust.waitForSelector('.auth', { state: 'detached', timeout: 10000 });
  await cust.waitForTimeout(800);
  await cust.click('#placeBtn');
  await cust.waitForSelector('#aName');
  await cust.fill('#aName', 'Lakshmi Devi');
  assert.equal(await cust.inputValue('#aPhone'), '', 'no phone known yet: the customer types it for delivery');
  await cust.fill('#aPhone', CUSTOMER_PHONE);
  await cust.fill('#aAddr', 'Door 4-12, Rudrampeta Main Road, Anantapur');
  await cust.click('#aSave');
  await cust.waitForTimeout(1000);
  await cust.click('#placeBtn');
  // The order goes straight through: no confirmation code step.
  await cust.waitForSelector('#goTrack', { timeout: 15000 });
  assert.equal(await cust.$('#cOtp'), null);
  assert.equal(await cust.isHidden('#cartBadge'), true, 'cart badge clears after ordering');
  await shot(cust, 'customer-placed');
  await cust.click('#goTrack');
  await cust.waitForSelector('#trk .steps');
  assert.ok(await cust.$('#trk .trk-hero .trk-eta b'), 'tracking counts down the minutes left');
  const orders = Object.values(await db.get('orders'));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].paymentMethod, 'cod');
  assert.equal(orders[0].status, 'placed');
  // The profile was created on the first Google sign-in with the Google name, without touching addresses.
  custUid = orders[0].uid;
  const prof = await db.get(`users/${custUid}/profile`);
  assert.deepEqual([prof.name, prof.email, prof.loginMethod, prof.role], ['Lakshmi Devi', CUSTOMER_EMAIL, 'google', 'customer']);
  assert.equal(Object.keys(await db.get(`users/${custUid}/addresses`)).length, 1);
  // Offers are opt-in: off by default, and the switch stores the customer's choice.
  await cust.goto(BASE + '/?emu=1#account');
  await cust.waitForSelector('[data-act="offers"]');
  // Live order bar above the navigation on every screen, and the inbox has the "Order placed" message.
  await cust.waitForSelector('#liveBar .lb-card', { timeout: 10000 });
  assert.match(await cust.textContent('#liveBar'), /Order placed[\s\S]*Arriving in \d+ mins/);
  await cust.waitForTimeout(600); // let the slide-in finish
  const [lb, nv] = await Promise.all([cust.$eval('#liveBar', (e) => e.getBoundingClientRect().toJSON()), cust.$eval('.bnav', (e) => e.getBoundingClientRect().toJSON())]);
  assert.ok(lb.bottom <= nv.top, `the live bar sits above the bottom navigation ${JSON.stringify([lb.bottom, nv.top])}`);
  await cust.waitForSelector('#bellBadge:not([hidden])', { timeout: 10000 });
  assert.equal((await cust.textContent('#bellBadge')).trim(), '1');
  await shot(cust, 'customer-live-bar');
  assert.match(await cust.textContent('[data-act="offers"] .badge'), /Off/);
  await cust.click('[data-act="offers"]');
  await cust.waitForFunction(() => /On/.test(document.querySelector('[data-act="offers"] .badge')?.textContent || ''));
  assert.equal(await db.get(`users/${custUid}/notificationPreferences/offersAndReminders`), true);
  assert.equal(await cust.isVisible('#acctDot'), true, 'signed-in dot on the account tab');

  assert.match(await cust.textContent('.acct-head'), new RegExp(CUSTOMER_EMAIL.replace('.', '\\.')));

  // Another device: the same Google account sees the same account and orders.
  const other = await page(390);
  await other.goto(BASE + '/?emu=1#account');
  await other.waitForSelector('[data-act="login"]');
  await other.click('[data-act="login"]');
  await googleSignInUI(other, CUSTOMER_EMAIL, 'Lakshmi Devi');
  await other.waitForSelector('[data-act="logout"]', { timeout: 10000 });
  assert.match(await other.textContent('.acct-head'), new RegExp(CUSTOMER_EMAIL.replace('.', '\\.')));
  const prof2 = await db.get(`users/${custUid}/profile`);
  assert.equal(prof2.name, 'Lakshmi Devi', 'signing in again keeps the profile');
  assert.equal(Object.keys(await db.get(`users/${custUid}/addresses`)).length, 1, 'signing in again keeps addresses');
  await other.context().close();
});

test('worker claims, packs (one item unavailable), delivers with doorstep code and records split payment', { skip: !ready && 'dev servers not running' }, async () => {
  await work.goto(BASE + '/worker.html?emu=1');
  await work.waitForSelector('.login-card .auth .btn-google');
  assert.equal(await work.$('[data-mode="signup"]'), null, 'no sign-up on the staff portals');
  assert.doesNotMatch(await work.textContent('.login-card'), NO_PIN);
  // A customer account is signed out at once with "Unauthorized access".
  await googleSignInUI(work, CUSTOMER_EMAIL, 'Lakshmi Devi');
  await work.waitForSelector('.login-card .notice-danger', { timeout: 10000 });
  assert.match(await work.textContent('.login-card .notice-danger'), /Unauthorized access/);
  assert.equal(await work.$('#shiftBtn'), null, 'no portal content was shown');
  assert.equal(await work.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('firebase:authUser'))), false, 'signed out');
  await shot(work, 'worker-unauthorized');
  await googleSignInUI(work, WORKER_EMAIL, 'Ravi Kumar');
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
  assert.match(await work.textContent('#od'), /Show delivery code/);
  assert.doesNotMatch(await work.textContent('#od'), /sent to|WhatsApp|SMS/);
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
  // The delivery partner's name and a call button (their staff phone) while the order is on the way.
  assert.match(await cust.textContent('#trk .wc-card'), /Ravi Kumar is delivering your order/);
  assert.equal(await cust.getAttribute('#trk .wc-call', 'href'), 'tel:+919000000011');
  await cust.click('[data-act="show-code"]');
  await cust.waitForSelector('.code-box');
  const code = (await cust.textContent('.code-box')).trim();
  assert.match(code, /^\d{6}$/);
  await shot(cust, 'customer-delivery-code');
  assert.doesNotMatch(await work.content(), new RegExp(code));

  await work.fill('#pOtp', code === '000000' ? '111111' : '000000');
  await work.click('[data-complete]');
  await work.waitForTimeout(1200);
  await work.fill('#pOtp', code);
  await work.click('[data-complete]');
  await work.waitForSelector('#okDone', { timeout: 10000 });
  await work.click('#okDone');
  // The open tracking screen turns into "Delivered" by itself; the customer rates the order.
  await cust.waitForSelector('#trk .rate-card', { timeout: 10000 });
  assert.equal(await cust.$('#trk .wc-card'), null, 'no worker phone after delivery');
  await cust.click('#trk [data-act="rate-star"][data-v="5"]');
  await cust.fill('#rateCmt', 'Very fresh');
  await cust.click('#trk [data-act="rate-send"]');
  await cust.waitForSelector('#trk .rate-card.done', { timeout: 10000 });
  const rated = Object.values(await db.get('orders'))[0].rating;
  assert.deepEqual([rated.stars, rated.comment], [5, 'Very fresh']);
  const coll = Object.values(await db.get('collections'))[0];
  assert.equal(coll.cash + coll.upi, due);
  assert.equal(coll.upiRef, 'UTR123456789');
  assert.equal(coll.cashTendered, given);
  assert.equal(coll.changeGiven, given - (due - 20));
  assert.equal(coll.otpVerified, true);
  await work.click('.wnav [data-tab="today"]');
  await work.waitForSelector('#hoBtn', { timeout: 10000 });
  // Batch 3: Available / My orders / Completed / Messages; today's completed list with time and rating.
  assert.deepEqual(await work.$$eval('.wnav button .l', (ls) => ls.map((l) => l.textContent)), ['Available', 'My orders', 'Completed', 'Messages']);
  assert.match(await work.textContent('.stat.ok'), /Delivered\s*1/);
  assert.match(await work.textContent('.done-row'), /min/);
  assert.match(await work.textContent('.done-row'), /★★★★★/);
  await work.click('#hoBtn');
  await work.click('#hoGo');
  await work.waitForSelector('text=waiting for owner', { timeout: 10000 });
  await shot(work, 'worker-today');
});

test('owner confirms cash handover, verifies UPI, edits a price, adds staff, saves settings and exports a report', { skip: !ready && 'dev servers not running' }, async () => {
  // A delivery worker's Google account is not allowed into the admin portal.
  await admin.goto(BASE + '/admin.html?emu=1');
  await admin.waitForSelector('.login-card .auth');
  await googleSignInUI(admin, WORKER_EMAIL, 'Ravi Kumar');
  await admin.waitForSelector('.login-card .notice-danger', { timeout: 10000 });
  assert.match(await admin.textContent('.login-card .notice-danger'), /Unauthorized access[\s\S]*Delivery Worker[\s\S]*admin portal/);
  assert.equal(await admin.$('#aSide'), null, 'no admin content was shown');
  await googleSignInUI(admin, OWNER_EMAIL, 'Owner');
  await admin.waitForSelector('#dashFin .kpi', { timeout: 15000 });
  // Batch 3: sales for today, orders by hour and top products, each with a table view.
  await admin.waitForSelector('#chHour svg', { timeout: 15000 });
  assert.match(await admin.textContent('#dashSales'), /Delivered sales/);
  assert.ok((await admin.$$('#chHour .viz-col')).length >= 1, 'a column for the hour of the order');
  assert.ok((await admin.$$('#chTop .rb-row')).length >= 1, 'top products listed');
  assert.ok(await admin.$('#chHourT details.viz-table'), 'chart has a table view');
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
  await admin.fill('#stE', 'venkat@example.com');
  await admin.fill('#stP', '9000000077');
  await admin.click('#stGo');
  await admin.waitForTimeout(1000);
  assert.ok(Object.values(await db.get('staff')).some((s) => s.name === 'Venkat' && s.roleKey === 'delivery'));
  // Batch 3: worker performance, the customer list and one customer's order history.
  await admin.click('[data-stab="perf"]');
  await admin.waitForSelector('.tbl.perf', { timeout: 10000 });
  assert.match(await admin.textContent('.tbl.perf tbody'), /Ravi Kumar[\s\S]*1/);
  await admin.click('[data-nav="customers"]');
  await admin.waitForSelector('[data-cu]', { timeout: 15000 });
  await admin.click('[data-cu]');
  await admin.waitForSelector('[data-ok]', { timeout: 10000 });
  assert.match(await admin.textContent('#cub'), /Delivered/);
  await admin.keyboard.press('Escape');
  await admin.click('[data-nav="settings"]');
  assert.equal(await admin.$('[name="orderConfirmationOtp"]'), null, 'order confirmation code setting is gone');
  // An old phone-only account (from before email sign-in) is moved into the customer's email account.
  const oldUid = 'usr_p_' + crypto.createHash('sha256').update('91' + OLD_PHONE).digest('hex').slice(0, 20);
  await createAuthUser({ localId: oldUid });
  await db.put(`users/${oldUid}`, { profile: { name: 'Lakshmi (old)', phone: OLD_PHONE }, addresses: { old1: { address: 'H.No 2-5, Old Town, Anantapur', name: 'Lakshmi', phone: OLD_PHONE, isDefault: true } } });
  await admin.fill('#loPhone', OLD_PHONE);
  await admin.click('#loFind');
  await admin.waitForSelector('[data-lo-link]', { timeout: 10000 });
  assert.match(await admin.textContent('#loList'), /Lakshmi \(old\)[\s\S]*1 address/);
  await admin.fill('[data-lo-email]', CUSTOMER_EMAIL);
  await admin.fill('[data-lo-why]', 'Customer called from the old number');
  await shot(admin, 'admin-link-old-account');
  await admin.click('[data-lo-link]');
  await admin.click('.c-yes');
  await admin.waitForFunction(() => !document.querySelector('[data-lo-link]'), null, { timeout: 10000 });
  assert.equal(await db.get(`users/${oldUid}`), null);
  assert.ok(Object.values(await db.get(`users/${custUid}/addresses`)).some((a) => a.address.includes('Old Town')));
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
