// Seeds the local database emulator with the catalogue and demo staff. Local only.
import { readFileSync } from 'node:fs';
import { adminDb, loadRules } from './harness.mjs';

export const DEMO = {
  owner: { uid: 'owner_demo', name: 'Store Owner' },
  staff: {
    w_suresh: { name: 'Suresh', phone: '9000000001', roleKey: 'delivery', role: 'Delivery Worker', active: true },
    w_ravi: { name: 'Ravi', phone: '9000000002', roleKey: 'delivery', role: 'Delivery Worker', active: true },
    p_lakshmi: { name: 'Lakshmi', phone: '9000000003', roleKey: 'packer', role: 'Packing Staff', active: true },
    c_anita: { name: 'Anita (Cashier)', phone: '9000000004', roleKey: 'cashier', role: 'Cashier', active: true },
    m_kiran: { name: 'Kiran (Manager)', phone: '9000000005', roleKey: 'manager', role: 'Manager', active: true },
    w_old: { name: 'Disabled Worker', phone: '9000000009', roleKey: 'delivery', role: 'Delivery Worker', active: false }
  }
};

export async function seed({ withRules = true } = {}) {
  const db = adminDb();
  const root = new URL('../../', import.meta.url);
  if (withRules) await loadRules(readFileSync(new URL('database.rules.json', root), 'utf8'));
  const cat = JSON.parse(readFileSync(new URL('catalog.json', root), 'utf8'));
  const products = {};
  let i = 0;
  for (const [id, p] of Object.entries(cat.products)) {
    products[id] = { name: p.name, nameTe: p.nameTe || '', price: p.price, mrp: p.mrp || p.price, unit: p.unit || '', categoryId: p.category, inStock: p.inStock !== false, image: p.image || '', hasImage: false, keywords: p.keywords || '', sortOrder: i++, bestseller: i <= 6 };
  }
  products.prod_tomatoes.stockQty = 40;
  const categories = {};
  const icons = { cat_veg: '🥬', cat_dairy: '🥛', cat_staples: '🌾', cat_oils: '🫙', cat_snacks: '🍪' };
  Object.entries(cat.categories).forEach(([id, c], n) => { categories[id] = { name: c.name, nameTe: c.nameTe || '', icon: icons[id] || '🛒', order: n + 1, active: true }; });
  await db.update({
    settings: { deliveryFee: 25, freeDeliveryThreshold: 299, minOrderValue: 50, whatsappNumber: '917989792937', storeHours: { mode: 'auto', open: '07:00', close: '21:00' }, orderConfirmationOtp: 'unverified', maxActiveOrdersPerWorker: 3, merchantUpiId: '', merchantUpiName: 'Sri Sai Stores' },
    categories, products,
    [`admins/${DEMO.owner.uid}`]: true,
    [`staff/${DEMO.owner.uid}`]: { name: DEMO.owner.name, active: true, roleKey: 'admin', role: 'Owner' },
    ...Object.fromEntries(Object.entries(DEMO.staff).map(([k, v]) => [`staff/${k}`, v]))
  });
  return { products: Object.keys(products).length, categories: Object.keys(categories).length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed().then(r => console.log('Seeded', r)).catch(e => { console.error(e); process.exit(1); });
}
