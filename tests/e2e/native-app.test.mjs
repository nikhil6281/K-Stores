// The customer app as the Android app runs it: a fake Capacitor bridge makes the app take its
// phone-only paths (NATIVE), and answers plugin calls the way the real plugins do.
// Guards against a plugin object being passed through a promise: Capacitor plugins answer to every
// property name, "then" included, so such a promise never settles and the action freezes.
// Needs the same servers as portals.test.mjs: `npm run emulators`, `npm run dev:api`, `npx vite`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { adminDb, resetEmulators } from '../../scripts/dev/harness.mjs';
import { seed } from '../../scripts/dev/seed.mjs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173';
const API = process.env.E2E_API || 'http://127.0.0.1:8787';
const EMAIL = 'app.tester@example.com';
const db = adminDb();
const reachable = async (u) => { try { await fetch(u); return true; } catch { return false; } };
const ready = (await reachable(`${API}/api/catalog`)) && (await reachable(BASE));
let browser, p;
const errors = [];

function fakeAndroid() {
  const P = (name, promise = [], cb = []) => ({ name, methods: [...promise.map(n => ({ name: n, rtype: 'promise' })), ...cb.map(n => ({ name: n, rtype: 'callback' }))] });
  const answers = { 'FirebaseMessaging.checkPermissions': { receive: 'granted' }, 'FirebaseMessaging.requestPermissions': { receive: 'granted' }, 'FirebaseMessaging.getToken': { token: 'fake-device-token' } };
  window.androidBridge = { postMessage() {} };
  window.__calls = [];
  window.Capacitor = {
    isNativePlatform: () => true, getPlatform: () => 'android',
    PluginHeaders: [
      P('FirebaseMessaging', ['checkPermissions', 'requestPermissions', 'getToken', 'deleteToken', 'createChannel'], ['addListener', 'removeListener']),
      P('FirebaseAuthentication', ['signInWithGoogle', 'signOut'], ['addListener', 'removeListener']),
      P('App', ['exitApp'], ['addListener', 'removeListener']),
      P('Haptics', ['impact', 'notification', 'vibrate', 'selectionStart', 'selectionChanged', 'selectionEnd']),
    ],
    nativePromise(plugin, method) { window.__calls.push(`${plugin}.${method}`); return Promise.resolve(answers[`${plugin}.${method}`] || {}); },
    nativeCallback(plugin, method) { window.__calls.push(`${plugin}.${method}`); return `cb${window.__calls.length}`; },
  };
}
const calls = () => p.evaluate(() => window.__calls);

async function signIn() {
  await p.goto(BASE + '/?emu=1#account');
  await p.waitForSelector('[data-act="login"]');
  await p.click('[data-act="login"]');
  // Emulator only: the app signs in with this stand-in Google account (see portals.test.mjs).
  await p.evaluate((e) => { window.__E2E_GOOGLE_ACCOUNT = { email: e, name: 'App Tester' }; }, EMAIL);
  await p.click('.auth .btn-google');
  await p.waitForSelector('[data-act="logout"]', { timeout: 10000 });
  return p.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k => k.startsWith('firebase:authUser'))) || '{}').uid);
}

before(async () => {
  if (!ready) return;
  await resetEmulators();
  await seed();
  browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await ctx.addInitScript(fakeAndroid);
  p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
});
after(async () => { await browser?.close(); });

test('app: notifications turn on, log out and delete account finish', { skip: !ready && 'dev servers not running' }, async () => {
  const uid = await signIn();
  assert.ok(uid, 'signed in');
  assert.equal(await p.evaluate(() => window.Capacitor.isNativePlatform()), true);

  // Order notifications: the phone's token is saved on the account.
  await p.tap('[data-act="push"]');
  await p.waitForFunction(() => localStorage.getItem('ss_push') === '1', null, { timeout: 5000 });
  const tokens = Object.values(await db.get(`users/${uid}/fcmTokens`) || {});
  assert.equal(tokens[0]?.token, 'fake-device-token');
  assert.equal(tokens[0]?.platform, 'android');

  // Log out: the token is removed, the phone's Google choice is cleared, and the user sees it.
  await p.tap('[data-act="logout"]');
  await p.tap('.sheet .c-yes');
  await p.waitForSelector('.toast >> text=You are logged out', { timeout: 6000 });
  assert.ok((await calls()).includes('FirebaseMessaging.deleteToken'));
  assert.ok((await calls()).includes('FirebaseAuthentication.signOut'));
  assert.equal(await db.get(`users/${uid}/fcmTokens`), null, 'token removed on log out');
  await p.evaluate(() => { location.hash = '#account'; });
  await p.waitForSelector('[data-act="login"]');

  // Delete account: finishes and signs out.
  const uid2 = await signIn();
  await p.tap('[data-act="delete-account"]');
  await p.fill('.sheet .confirm-input', 'DELETE');
  await p.tap('.sheet .c-yes');
  await p.waitForSelector('.toast >> text=Your account has been deleted.', { timeout: 8000 });
  await p.evaluate(() => { location.hash = '#account'; });
  await p.waitForSelector('[data-act="login"]');
  assert.equal(await db.get(`users/${uid2}/profile`), null, 'profile removed');

  assert.deepEqual(errors, []);
});
