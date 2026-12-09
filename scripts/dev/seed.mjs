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
  // Sizes (variants), each with its own price and MRP set by the admin.
  products.prod_potatoes.variants = { v500: { label: '500 g', price: 18, mrp: 22, sortOrder: 1 }, v1k: { label: '1 kg', price: 32, mrp: 40, sortOrder: 2 }, v2k: { label: '2 kg', price: 60, mrp: 80, sortOrder: 3, stockQty: 3 } };
  products.prod_chillies.variants = { v100: { label: '100 g', price: 9, mrp: 12, sortOrder: 1 }, v250: { label: '250 g', price: 20, mrp: 30, sortOrder: 2 } };
  products.prod_curd.stockQty = 3;
  const categories = {};
  const icons = { cat_veg: '🥬', cat_dairy: '🥛', cat_staples: '🌾', cat_oils: '🫙', cat_snacks: '🍪' };
  Object.entries(cat.categories).forEach(([id, c], n) => { categories[id] = { name: c.name, nameTe: c.nameTe || '', icon: icons[id] || '🛒', order: n + 1, active: true }; });
  await db.update({
    settings: { deliveryFee: 25, freeDeliveryThreshold: 299, minOrderValue: 50, whatsappNumber: '917989792937', storeHours: { mode: 'auto', open: '07:00', close: '21:00' }, orderConfirmationOtp: 'unverified', maxActiveOrdersPerWorker: 3, merchantUpiId: '', merchantUpiName: 'Sri Sai Stores' },
    categories, products,
    deals: { prod_paneer: { price: 85, endsAt: Date.now() + 6 * 3600000, active: true } },
    banners: {
      b1: { title: 'Fresh vegetables daily', titleTe: 'రోజూ తాజా కూరగాయలు', subtitle: 'Picked this morning, delivered in 30 mins', subtitleTe: 'ఈ ఉదయం తెచ్చినవి, 30 నిమిషాల్లో', theme: 'green', linkType: 'category', linkValue: 'cat_veg', order: 1, active: true },
      b2: { title: '₹50 off your first order', titleTe: 'మొదటి ఆర్డర్‌పై ₹50 తగ్గింపు', subtitle: 'Use code WELCOME50 on orders above ₹299', subtitleTe: '₹299 పైన WELCOME50 కోడ్ వాడండి', theme: 'saffron', linkType: 'coupon', linkValue: 'WELCOME50', order: 2, active: true }
    },
    coupons: {
      WELCOME50: { type: 'flat', value: 50, minOrder: 299, perUserLimit: 1, active: true, description: '₹50 off on orders above ₹299', descriptionTe: '₹299 పైన ఆర్డర్‌పై ₹50 తగ్గింపు' },
      SAVE10: { type: 'percent', value: 10, maxDiscount: 40, minOrder: 199, perUserLimit: 3, active: true, description: '10% off up to ₹40 on orders above ₹199' },
      FREEDEL: { type: 'free_delivery', value: 0, minOrder: 149, perUserLimit: 2, active: true, description: 'Free delivery on orders above ₹149' },
      OLDCODE: { type: 'flat', value: 30, minOrder: 0, perUserLimit: 1, active: true, expiresAt: Date.now() - 86400000, description: 'Expired' }
    },
    [`admins/${DEMO.owner.uid}`]: true,
    [`staff/${DEMO.owner.uid}`]: { name: DEMO.owner.name, active: true, roleKey: 'admin', role: 'Owner' },
    ...Object.fromEntries(Object.entries(DEMO.staff).map(([k, v]) => [`staff/${k}`, v]))
  });
  return { products: Object.keys(products).length, categories: Object.keys(categories).length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed().then(r => console.log('Seeded', r)).catch(e => { console.error(e); process.exit(1); });
}
