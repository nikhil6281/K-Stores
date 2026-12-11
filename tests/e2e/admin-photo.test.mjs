// Browser test of the admin product photo: Add photo -> white background preview -> Save.
// Needs the same servers as portals.test.mjs: `npm run emulators`, `npm run dev:api` and `npx vite`.
// Resets the emulator data at the start. Run with: npm run test:e2e
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { adminDb, resetEmulators, googleSignIn } from '../../scripts/dev/harness.mjs';
import { seed } from '../../scripts/dev/seed.mjs';

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:5173';
const API = process.env.E2E_API || 'http://127.0.0.1:8787';
const SHOTS = process.env.E2E_SHOTS || '';
const OWNER_EMAIL = 'owner@example.com';
const PID = 'prod_tomatoes';
const db = adminDb();
const errors = [];
let browser, admin;

const reachable = async (u) => { try { await fetch(u); return true; } catch { return false; } };
const external = (t) => /Failed to load resource|ERR_TUNNEL|ERR_NAME|ERR_CONNECTION|fonts\.g/.test(t);
const ready = (await reachable(`${API}/api/catalog`)) && (await reachable(BASE));

/** A synthetic shop photo drawn in the page: a red pack with a white label on warm paper, or a full-frame pack. */
async function makePhoto(page, kind) {
  const b64 = await page.evaluate((k) => {
    const c = document.createElement('canvas'); c.width = 480; c.height = 360;
    const x = c.getContext('2d');
    if (k === 'full') {
      for (let i = 0; i < 12; i++) for (let j = 0; j < 9; j++) { x.fillStyle = (i + j) % 2 ? '#c8282d' : '#1f5ac8'; x.fillRect(i * 40, j * 40, 40, 40); }
    } else {
      x.fillStyle = '#ece4d4'; x.fillRect(0, 0, 480, 360);
      x.fillStyle = '#be1e28'; x.fillRect(150, 80, 180, 200);
      x.fillStyle = '#fafafa'; x.fillRect(190, 140, 100, 60);
    }
    return c.toDataURL('image/png').split(',')[1];
  }, kind);
  return { name: `${kind}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

before(async () => {
  if (!ready) return;
  await resetEmulators();
  await seed();
  const { uid } = await googleSignIn(OWNER_EMAIL, 'Owner');
  await db.put(`admins/${uid}`, true);
  await db.put(`staff/${uid}`, { name: 'Owner', email: OWNER_EMAIL, active: true, roleKey: 'admin', role: 'Admin' });
  // An old photo link: a new photo must replace it (the store shows a link first).
  await db.patch(`products/${PID}`, { image: 'https://example.com/old.jpg' });
  browser = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  admin = await ctx.newPage();
  admin.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  admin.on('console', (m) => { if (m.type() === 'error' && !external(m.text())) errors.push(`console: ${m.text()}`); });
});
after(async () => { await browser?.close(); });

test('admin adds a product photo: white background, preview, strength, save', { skip: !ready && 'dev servers not running' }, async () => {
  await admin.goto(BASE + '/admin.html?emu=1');
  await admin.waitForSelector('.login-card .auth');
  await admin.evaluate(() => { window.__E2E_GOOGLE_ACCOUNT = { email: 'owner@example.com', name: 'Owner' }; });
  await admin.click('.auth .btn-google');
  await admin.waitForSelector('[data-nav="products"]', { timeout: 15000 });
  await admin.click('[data-nav="products"]');
  await admin.click(`[data-pe="${PID}"]`);
  await admin.waitForSelector('#fIprev');
  assert.match(await admin.textContent('.ph-pick'), /Add photo/);
  assert.equal(await admin.$eval('#fIs', (e) => e.disabled), true, 'strength is off until there is a photo');

  // 1. A pack on paper: cleaned to a white background, strength chosen automatically.
  await admin.setInputFiles('#fI', await makePhoto(admin, 'pack'));
  await admin.waitForFunction(() => document.querySelector('#fImsg')?.dataset.tone === 'ok');
  assert.match(await admin.textContent('.ph-tag'), /White background/);
  assert.match(await admin.textContent('#fIsv'), /Auto \(\d+\)/);
  const corners = await admin.$eval('#fIprev img', async (img) => {
    await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const at = (px, py) => Array.from(x.getImageData(px, py, 1, 1).data.slice(0, 3));
    return { size: [c.width, c.height], tl: at(4, 4), br: at(c.width - 5, c.height - 5), mid: at(c.width >> 1, Math.round(c.height * 0.2)) };
  });
  assert.deepEqual(corners.size, [640, 640], 'square catalogue photo');
  assert.ok(corners.tl.every((v) => v >= 245) && corners.br.every((v) => v >= 245), 'corners are white: ' + JSON.stringify(corners));
  assert.ok(corners.mid[0] > 150 && corners.mid[1] < 90, 'the pack keeps its colour: ' + corners.mid);
  if (SHOTS) await admin.screenshot({ path: `${SHOTS}/admin-photo-clean.png` });

  // 2. Moving the slider re-runs with that strength; turning white background off keeps the photo as taken.
  await admin.$eval('#fIs', (e) => { e.value = '20'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  assert.equal(await admin.textContent('#fIsv'), '20');
  await admin.waitForFunction(() => document.querySelector('#fImsg')?.dataset.tone === 'ok');
  await admin.uncheck('#fIw');
  await admin.waitForFunction(() => document.querySelector('.ph-tag')?.textContent === 'New photo');
  assert.equal(await admin.$eval('#fIs', (e) => e.disabled), true);
  await admin.check('#fIw');
  await admin.waitForFunction(() => document.querySelector('.ph-tag')?.textContent === 'White background');

  // 3. Save stores the photo and replaces the old photo link.
  await admin.click('#fGo');
  await admin.waitForSelector('#fGo', { state: 'detached', timeout: 10000 });
  const img = await db.get(`productImages/${PID}`);
  assert.match(String(img), /^data:image\/(webp|jpeg);base64,/);
  assert.ok(img.length < 450000, 'fits the database limit');
  const prod = await db.get(`products/${PID}`);
  assert.equal(prod.hasImage, true);
  assert.ok(prod.imageVersion >= 1);
  assert.equal(prod.image, undefined, 'old photo link removed');

  // 4. Reopen: the saved photo shows, and can be cleaned again or left alone (Undo).
  await admin.click(`[data-pe="${PID}"]`);
  await admin.waitForSelector('#fIcur:not([hidden])', { timeout: 10000 });
  assert.match(await admin.textContent('.ph-tag'), /Saved photo/);
  await admin.click('#fIcur');
  await admin.waitForSelector('#fIundo:not([hidden])');
  await admin.waitForFunction(() => ['ok', 'warn'].includes(document.querySelector('#fImsg')?.dataset.tone));
  await admin.click('#fIundo');
  assert.match(await admin.textContent('.ph-tag'), /Saved photo/);

  // 5. A pack filling the whole photo: nothing is erased, it is placed on white as it is.
  await admin.setInputFiles('#fI', await makePhoto(admin, 'full'));
  await admin.waitForFunction(() => document.querySelector('#fImsg')?.dataset.tone === 'warn');
  assert.match(await admin.textContent('.ph-tag'), /Kept as it is/);
  assert.match(await admin.textContent('#fImsg'), /fills the whole photo|could not be separated/);
  if (SHOTS) await admin.screenshot({ path: `${SHOTS}/admin-photo-kept.png` });

  assert.deepEqual(errors, []);
});
