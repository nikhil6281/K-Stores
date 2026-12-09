// Browser end-to-end test of all three portals against the Firebase emulators.
// Needs: `npm run emulators`, `npm run dev:api` and `npx vite` (http://127.0.0.1:5173) running.
// Resets the emulator data at the start. Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { adminDb, resetEmulators, createAuthUser, AUTH_HOST, PROJECT } from '../../scripts/dev/harness.mjs';
import { seed } from '../../scripts/dev/seed.mjs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173';
const API = process.env.E2E_API || 'http://127.0.0.1:8787';
const SHOTS = process.env.E2E_SHOTS || '';
const CUSTOMER_PHONE = '9876509999', CUSTOMER_EMAIL = 'lakshmi.devi@example.com', CUSTOMER_PASS = 'Tomato-Rice-42', WORKER_EMAIL = 'ravi.worker@example.com', OWNER_EMAIL = 'owner@example.com';
const OWNER_UID = 'usr_owner_e2e', OLD_PHONE = '9876508888';
let custUid = null;
const db = adminDb();
let browser, cust, work, admin;
const errors = [];

const reachable = async (u) => { try { await fetch(u); return true; } catch { return false; } };
const lastEmailCode = async (email) => (await (await fetch(`${API}/__dev/outbox?phone=${encodeURIComponent(email)}`)).json()).pop()?.code;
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
/** Signs in through the shared auth card's Email OTP tab (staff or customer). */
async function emailCodeSignIn(p, email) {
  await p.click('.auth-tabs [data-tab="otp"]');
  await p.fill('#auEmail', email);
  await p.click('.auth-form [type="submit"]');
  await p.waitForSelector('#auCode');
  await p.fill('#auCode', await lastEmailCode(email)); // 6 digits submit by themselves
}
async function passwordSignIn(p, email, password) {
  await p.click('.auth-tabs [data-tab="password"]');
  await p.fill('#auEmail', email);
  await p.fill('#auPass', password);
  await p.click('.auth-form [type="submit"]');
}

const ready = (await reachable(`${API}/api/catalog`)) && (await reachable(BASE));

before(async () => {
  if (!ready) return;
  await resetEmulators();
  await seed();
  await db.put('staff/staff_inv_e2e1', { name: 'Ravi Kumar', email: WORKER_EMAIL, phone: '9000000011', roleKey: 'delivery', role: 'Delivery Worker', active: true, createdAt: Date.now() });
  await db.patch('settings', { merchantUpiId: 'srisai@okaxis', merchantUpiName: 'Sri Sai Stores', storeHours: { mode: 'force_open', open: '07:00', close: '21:00' } });
  // The owner already has a Firebase account (as in production: admins/{uid} = true).
  await createAuthUser({ localId: OWNER_UID, email: OWNER_EMAIL, emailVerified: true });
  await db.put(`admins/${OWNER_UID}`, true);
  await db.put(`staff/${OWNER_UID}`, { name: 'Owner', email: OWNER_EMAIL, active: true, roleKey: 'admin', role: 'Admin' });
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
  // Floating pill nav: 5 icon tabs, detached from the bottom edge, never covering the cart bar.
  assert.equal(await cust.$$eval('.bnav .nav-tab', (e) => e.length), 5);
  const nav = await cust.$eval('.bnav', (e) => { const r = e.getBoundingClientRect(); return { bottom: innerHeight - r.bottom, left: r.left, right: innerWidth - r.right }; });
  assert.ok(nav.bottom >= 8 && nav.left >= 12 && nav.right >= 12, 'nav floats with margins ' + JSON.stringify(nav));
  assert.equal(await cust.isHidden('#cartBadge'), true, 'no badge for an empty cart');
  await shot(cust, 'customer-home-nav');
  for (const b of (await cust.$$('.pcard .add-btn:not([disabled])')).slice(0, 3)) await b.click();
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
  assert.match(await cust.textContent('#cartBody'), /Pay on Delivery/);
  assert.doesNotMatch(await cust.textContent('#cartBody'), /Razorpay|Pay online|card/i);
  await cust.click('#placeBtn');
  // Sign-in sheet: Google first, an "or" divider, then Email & Password / Email OTP tabs. No PIN anywhere.
  await cust.waitForSelector('.auth .btn-google');
  assert.deepEqual(await cust.$$eval('.auth > *', (e) => e.slice(0, 3).map((x) => x.className)), ['btn btn-google btn-lg btn-block', 'auth-or', 'seg auth-tabs']);
  assert.deepEqual(await cust.$$eval('.auth-tabs [data-tab]', (e) => e.map((x) => x.textContent)), ['Email & Password', 'Email OTP']);
  assert.doesNotMatch(await cust.textContent('.sheet'), NO_PIN);
  assert.equal(await cust.$('.pin-input'), null);
  await cust.waitForTimeout(400); // let the sheet finish sliding in
  await shot(cust, 'customer-signin');
  // Create an account with email & password, with inline validation first.
  await cust.click('[data-mode="signup"]');
  await cust.click('.auth-form [type="submit"]');
  for (const id of ['auName', 'auEmail', 'auPass']) assert.equal(await cust.getAttribute('#' + id, 'aria-invalid'), 'true', id);
  assert.equal(await cust.isVisible('#auEmail-err'), true);
  await cust.fill('#auName', 'Lakshmi Devi');
  await cust.fill('#auEmail', CUSTOMER_EMAIL);
  await cust.fill('#auPass', 'short');
  await cust.click('.auth-form [type="submit"]');
  assert.match(await cust.textContent('#auPass-err'), /at least 8/);
  assert.equal(await cust.isVisible('#auEmail-err'), false, 'fixed fields clear their error');
  await cust.fill('#auPass', CUSTOMER_PASS);
  await shot(cust, 'customer-signup');
  await cust.click('.auth-form [type="submit"]');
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
  const orders = Object.values(await db.get('orders'));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].paymentMethod, 'cod');
  assert.equal(orders[0].status, 'placed');
  // The profile was created on sign-up with the name, without touching addresses.
  custUid = orders[0].uid;
  const prof = await db.get(`users/${custUid}/profile`);
  assert.deepEqual([prof.name, prof.email, prof.loginMethod, prof.role], ['Lakshmi Devi', CUSTOMER_EMAIL, 'password', 'customer']);
  assert.equal(Object.keys(await db.get(`users/${custUid}/addresses`)).length, 1);
  // Offers are opt-in: off by default, and the switch stores the customer's choice.
  await cust.goto(BASE + '/?emu=1#account');
  await cust.waitForSelector('[data-act="offers"]');
  assert.match(await cust.textContent('[data-act="offers"] .badge'), /Off/);
  await cust.click('[data-act="offers"]');
  await cust.waitForFunction(() => /On/.test(document.querySelector('[data-act="offers"] .badge')?.textContent || ''));
  assert.equal(await db.get(`users/${custUid}/notificationPreferences/offersAndReminders`), true);
  assert.equal(await cust.isVisible('#acctDot'), true, 'signed-in dot on the account tab');

  assert.match(await cust.textContent('.acct-head'), new RegExp(CUSTOMER_EMAIL.replace('.', '\\.')));

  // Another device: a wrong password shows a friendly error; "Forgot password?" sends a reset link.
  const other = await page(390);
  await other.goto(BASE + '/?emu=1#account');
  await other.waitForSelector('[data-act="login"]');
  await other.click('[data-act="login"]');
  await passwordSignIn(other, CUSTOMER_EMAIL, 'wrong-password-1');
  await other.waitForSelector('.auth-msg.notice-danger:not([hidden])');
  assert.match(await other.textContent('.auth-msg'), /Email or password is incorrect/);
  await other.click('[data-mode="reset"]');
  assert.equal(await other.inputValue('#auEmail'), CUSTOMER_EMAIL, 'email carried over');
  await other.click('.auth-form [type="submit"]');
  await other.waitForSelector('.auth-msg.notice-ok:not([hidden])');
  assert.match(await other.textContent('.auth-msg'), /reset link/);
  await other.click('[data-mode="signin"]');
  await passwordSignIn(other, CUSTOMER_EMAIL, CUSTOMER_PASS);
  await other.waitForSelector('[data-act="logout"]', { timeout: 10000 });
  await other.context().close();

  // A new customer with an email code: 5-minute expiry and 60-second resend countdown, attempts left on a wrong code.
  const third = await page(390);
  await third.goto(BASE + '/?emu=1#account');
  await third.waitForSelector('[data-act="login"]');
  await third.click('[data-act="login"]');
  await third.click('.auth-tabs [data-tab="otp"]');
  await third.fill('#auEmail', 'new.shopper@example.com');
  await third.click('.auth-form [type="submit"]');
  await third.waitForSelector('#auCode');
  assert.match(await third.textContent('.otp-exp'), /Code expires in [45]:\d\d/);
  assert.equal(await third.isDisabled('.otp-resend'), true);
  assert.match(await third.textContent('.otp-resend'), /Resend in \d+s/);
  const otp = await lastEmailCode('new.shopper@example.com');
  await third.fill('#auCode', otp === '000000' ? '111111' : '000000');
  await third.waitForSelector('#auCode-err:not([hidden])');
  assert.match(await third.textContent('#auCode-err'), /4 attempt\(s\) left/);
  await shot(third, 'customer-email-code');
  await third.fill('#auCode', otp);
  await third.waitForSelector('[data-act="logout"]', { timeout: 10000 });
  assert.match(await third.textContent('.acct-head'), /new\.shopper@example\.com/);
  await third.context().close();
});

test('worker claims, packs (one item unavailable), delivers with doorstep code and records split payment', { skip: !ready && 'dev servers not running' }, async () => {
  await work.goto(BASE + '/worker.html?emu=1');
  await work.waitForSelector('.login-card .auth .btn-google');
  assert.equal(await work.$('[data-mode="signup"]'), null, 'no sign-up on the staff portals');
  assert.doesNotMatch(await work.textContent('.login-card'), NO_PIN);
  // A customer account is signed out at once with "Unauthorized access".
  await passwordSignIn(work, CUSTOMER_EMAIL, CUSTOMER_PASS);
  await work.waitForSelector('.login-card .notice-danger', { timeout: 10000 });
  assert.match(await work.textContent('.login-card .notice-danger'), /Unauthorized access/);
  assert.equal(await work.$('#shiftBtn'), null, 'no portal content was shown');
  assert.equal(await work.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('firebase:authUser'))), false, 'signed out');
  await shot(work, 'worker-unauthorized');
  await emailCodeSignIn(work, WORKER_EMAIL);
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
  // A delivery worker (with a password set) is not allowed into the admin portal.
  const workerUid = Object.entries(await db.get('staff')).find(([k, v]) => v.email === WORKER_EMAIL && !k.startsWith('staff_inv_'))[0];
  await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ localId: workerUid, password: 'Worker-Pass-77' }) });
  await admin.goto(BASE + '/admin.html?emu=1');
  await admin.waitForSelector('.login-card .auth');
  await passwordSignIn(admin, WORKER_EMAIL, 'Worker-Pass-77');
  await admin.waitForSelector('.login-card .notice-danger', { timeout: 10000 });
  assert.match(await admin.textContent('.login-card .notice-danger'), /Unauthorized access[\s\S]*Delivery Worker[\s\S]*admin portal/);
  assert.equal(await admin.$('#aSide'), null, 'no admin content was shown');
  await emailCodeSignIn(admin, OWNER_EMAIL);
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
  await admin.fill('#stE', 'venkat@example.com');
  await admin.fill('#stP', '9000000077');
  await admin.click('#stGo');
  await admin.waitForTimeout(1000);
  assert.ok(Object.values(await db.get('staff')).some((s) => s.name === 'Venkat' && s.roleKey === 'delivery'));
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
