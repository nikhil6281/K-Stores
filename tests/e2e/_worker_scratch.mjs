import { chromium } from 'playwright';
import { adminDb, resetEmulators } from '../../scripts/dev/harness.mjs';
import { seed } from '../../scripts/dev/seed.mjs';
await resetEmulators(); await seed();
const BASE = 'http://127.0.0.1:5173';
const API = 'http://127.0.0.1:8787';
const SP = '/tmp/claude-0/s/709957738360/scratchpad';
const db = adminDb();
await db.put('staff/staff_inv_e2e1', { name: 'Ravi Kumar', phone: '9000000011', roleKey: 'delivery', role: 'Delivery Worker', active: true, createdAt: Date.now() });
await db.patch('settings', { merchantUpiId: 'srisai@okaxis', merchantUpiName: 'Sri Sai Stores', storeHours: { mode: 'force_open', open: '07:00', close: '21:00' } });

const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const errs = [];
async function newPage(w = 400) {
  const ctx = await b.newContext({ viewport: { width: w, height: 860 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  return p;
}
const outbox = async (phone) => (await (await fetch(`${API}/__dev/outbox?phone=${phone}`)).json()).pop();

// 1. Customer places an order in the browser.
const c = await newPage();
await c.goto(BASE + '/?emu=1');
await c.waitForSelector('.pcard .add-btn:not([disabled])');
for (const btn of (await c.$$('.pcard .add-btn:not([disabled])')).slice(0, 3)) await btn.click();
await c.click('#cartBar');
await c.click('#placeBtn');
await c.fill('#lgPhone', '9876509999');
await c.click('#lgSend');
await c.waitForSelector('#lgOtp');
await c.fill('#lgOtp', (await outbox('9876509999')).code);
await c.waitForTimeout(2000);
await c.click('#placeBtn');
await c.waitForSelector('#aName');
await c.fill('#aName', 'Lakshmi Devi');
await c.fill('#aAddr', 'Door 4-12, Rudrampeta Main Road, Anantapur');
await c.click('#aSave');
await c.waitForTimeout(1000);
await c.click('#placeBtn');
await c.waitForSelector('#goTrack', { timeout: 15000 });
await c.click('#goTrack');
console.log('customer: order placed');

// 2. Worker signs in, goes online, claims, packs and delivers.
const w = await newPage();
await w.goto(BASE + '/worker.html?emu=1');
await w.waitForSelector('.lg-id');
await w.screenshot({ path: SP + '/w0-login.png' });
await w.fill('.lg-id', '9000000011');
await w.click('.lg-send');
await w.waitForSelector('.lg-otp');
await w.fill('.lg-otp', (await outbox('9000000011')).code);
await w.waitForSelector('#shiftBtn', { timeout: 15000 });
await w.click('#shiftBtn');
await w.waitForSelector('#shiftBtn.on');
await w.click('.wnav [data-tab="pool"]');
await w.waitForSelector('[data-claim]:not([disabled])');
await w.screenshot({ path: SP + '/w1-pool.png' });
await w.click('[data-claim]');
await w.waitForSelector('#od [data-adv="packing"]');
await w.click('#od [data-adv="packing"]');
await w.waitForSelector('#od .tick');
// Mark one item unavailable, tick the rest
await w.click('#od .na-btn');
await w.waitForTimeout(800);
for (let i = 0; i < 5; i++) {
  const ticks = await w.$$('#od .chk:not(.done):not(.na) .tick');
  if (!ticks.length) break;
  await ticks[0].click(); await w.waitForTimeout(700);
}
await w.screenshot({ path: SP + '/w2-packing.png' });
await w.click('#od [data-adv="packed"]');
await w.waitForSelector('#od [data-adv="out_for_delivery"]');
await w.click('#od [data-adv="out_for_delivery"]');
await w.waitForSelector('#od [data-reached]');
await w.click('#od [data-reached]');
await w.waitForSelector('#pOtp', { timeout: 10000 });
await w.click('[data-pm="upi"]');
await w.waitForSelector('#qrBox svg');
await w.screenshot({ path: SP + '/w3-pay-upi.png', fullPage: false });
// switch to split: cash + upi
await w.click('[data-pm="split"]');
const due = Number((await w.textContent('.due-box .v')).replace(/[^\d.]/g, ''));
await w.fill('#pCash', String(due - 20));
await w.fill('#pUpi', '20');
await w.fill('#pRef', 'utr123456789');
// Customer sees the delivery code
await c.waitForTimeout(3000); await c.screenshot({ path: SP + '/c-debug.png' }); console.log(await c.evaluate(() => document.querySelector('#trk')?.innerText.slice(0,300)));
await c.waitForSelector('[data-act="show-code"]', { timeout: 10000 });
await c.click('[data-act="show-code"]');
await c.waitForSelector('.code-box');
const shown = (await c.textContent('.code-box')).trim();
const sent = (await outbox('9876509999')).code;
console.log('customer app code matches sent code:', shown === sent);
await c.screenshot({ path: SP + '/c9-code.png' });
// Wrong code first
await w.fill('#pOtp', '000000');
await w.click('[data-complete]');
await w.waitForTimeout(1200);
await w.fill('#pOtp', shown);
await w.click('[data-complete]');
await w.waitForSelector('text=Delivered ✓', { timeout: 10000 });
console.log('worker: delivered');
await w.click('#okDone');
await w.click('.wnav [data-tab="today"]');
await w.waitForSelector('#hoBtn', { timeout: 10000 });
await w.screenshot({ path: SP + '/w4-today.png' });
await w.click('#hoBtn');
await w.click('#hoGo');
await w.waitForTimeout(1500);
await w.screenshot({ path: SP + '/w5-handover.png' });
await c.waitForTimeout(1000);
await c.screenshot({ path: SP + '/c10-delivered.png' });
console.log('errors:', errs.slice(0, 10));
await b.close();
process.exit(0);
