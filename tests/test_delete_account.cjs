const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('🧪 Verifying Account & Data Deletion Page & Integration...');

const root = path.resolve(__dirname, '..');
const rootFile = path.join(root, 'delete-account.html');
const publicFile = path.join(root, 'public', 'delete-account.html');
const distFile = path.join(root, 'dist', 'delete-account.html');

assert(fs.existsSync(rootFile), 'delete-account.html must exist in repository root');
assert(!fs.existsSync(publicFile), 'public/delete-account.html must not exist (it would replace the built page)');
assert(fs.existsSync(distFile), 'dist/delete-account.html must exist after build');
assert(!fs.readFileSync(distFile, 'utf8').includes('app/shared/policy.css'), 'built delete-account.html must use the bundled stylesheet');
console.log('✅ Source and built deletion page verified');

const content = fs.readFileSync(rootFile, 'utf8');

// Title & Meta
assert(content.includes('<title>Delete your account — Sri Sai'), 'Title must name the app (Sri Sai)');
assert(content.includes('srisaistores.in/delete-account.html'), 'Canonical tag must point to https://srisaistores.in/delete-account.html');
assert(content.includes('79897 92937') || content.includes('7989792937'), 'Helpline must contain 79897 92937');
assert(content.includes('nickeygonu@gmail.com'), 'Email must contain nickeygonu@gmail.com');
assert(content.includes('515001'), 'Must mention Anantapur PIN 515001');

// Methods
assert(content.includes('Option 1') && content.includes('in the app'), 'Must document in-app deletion');
assert(content.includes('Option 2') && content.includes('id="delForm"'), 'Must offer a web request path that does not need the app');
assert(!/Compliant|submitted successfully|Reference ID/i.test(content), 'Must not claim compliance or fake a submitted request');
assert(content.includes('Notification tokens'), 'Must list push notification token deletion');
assert(content.includes('saved addresses'), 'Must list saved delivery addresses deletion');
assert(content.includes('Tax') || content.includes('tax') || content.includes('GST'), 'Must explain statutory tax/accounting retention');

// Customer app: in-app deletion and a link to the web page
// The customer app is split into modules (main, home, account, ...): check them all.
const custDir = path.join(root, 'app', 'customer');
const appJs = fs.readdirSync(custDir).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(path.join(custDir, f), 'utf8')).join('\n');
assert(appJs.includes('href="delete-account.html"'), 'customer app must link to delete-account.html');
assert(appJs.includes("'/api/account/delete'"), 'customer app must offer in-app deletion');

// Other policy pages
const policies = ['privacy-policy.html', 'terms.html', 'about-us.html', 'contact-us.html', 'refund-policy.html', 'shipping-policy.html'];
for (const p of policies) {
  const pPath = path.join(root, p);
  const pContent = fs.readFileSync(pPath, 'utf8');
  assert(pContent.includes('delete-account.html'), `${p} must include link to delete-account.html in footer-nav`);
}
console.log('✅ All policy navigation links to delete-account.html verified');

console.log('🎉 All Account & Data Deletion tests PASSED successfully!');
