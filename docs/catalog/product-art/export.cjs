const { chromium } = require('playwright');
const order = require('./order.json');
(async () => {
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const p = await b.newPage({ viewport: { width: 700, height: 700 } });
await p.goto('file://' + process.cwd() + '/gallery.html');
await p.addStyleTag({ content: 'body{background:transparent!important;display:block;padding:0}svg{background:transparent!important;border-radius:0;display:block}' });
for (const id of order) await p.locator('#' + id).screenshot({ path: `out/${id}.png`, omitBackground: true });
await b.close();
})();
