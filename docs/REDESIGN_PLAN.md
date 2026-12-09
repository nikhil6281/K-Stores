# Sri Sai redesign and upgrade: plan

Customer app (`/`), worker panel (`/worker`) and admin panel (`/admin`). Original Sri Sai identity: brand green `#146c36` with a warm saffron accent. No Blinkit or Zepto names, logos, colours or assets.

## What already exists (kept and built on)

- Vanilla JS + Vite multi-page build, Firebase Realtime Database (live listeners, no page refresh), Cloudflare Worker API that does every order, stock and money write.
- Continue with Google sign-in on all three portals; server-side role checks; "Unauthorized access" sign-out.
- Server-side pricing, idempotent order placement, stock reservation with database transactions (for products that track stock).
- Worker claim flow (atomic claim), packing checklist, doorstep delivery code, cash/UPI recording, admin sees who claimed each order.
- Floating bottom nav, tactile buttons, Telugu toggle, PWA manifest + service worker + offline page, customer push via Firebase Cloud Messaging (VAPID key already in `public/config.js`).
- Product images in the database (`productImages`, data URLs) or image links.

## Phases

Each phase ends with tests (API, rules, browser), screenshots at 360 px and desktop, a commit to `claude/vigilant-brahmagupta-phjxwt`, and a short report. Nothing is deployed until you approve.

| # | Phase | Main work |
|---|---|---|
| 1 | Design system | Tokens (colour, type, spacing, radius, shadow, motion), self-hosted Inter + Noto Sans Telugu, Lucide icons, skeletons, empty/error states with retry, dark mode for worker/admin |
| 2 | Customer storefront | Sticky header with ETA and rotating search placeholder, store-closed notice, banners, category grid, Buy again, Best sellers, Fresh vegetables, Daily essentials, Deals of the day with countdown; new product card with unit selector, stepper, low/out of stock, Notify me; instant search (typo-tolerant, recent, trending); categories sidebar with filters and sort; wishlist |
| 3 | Cart and checkout | Floating "View cart" bar, bill details (savings, delivery, handling fee, tip), coupons (server-validated), delivery instructions, address and payment choice, free-delivery progress; readable order IDs `SS-YYYYMMDD-NNNN` for new orders |
| 4 | Live order bar and tracking | Real-time bar above the nav on every page (swipe between orders, "Delivered ✓" then hides), timeline with timestamps, ETA, worker name + call, delivery code, cancel before packing, reorder, rating; orders list with filters and paging |
| 5 | Notifications | Permission asked after the first order; push for customer status changes and offers; worker push for new and assigned orders; admin push for new orders, unclaimed > 5 min, low stock; in-app inbox with unread badge; sound + vibration on staff panels |
| 6 | Worker panel | Tabs Available / My orders / Completed today, big one-tap status buttons, checklist, call, Maps, daily stats (count, average time) |
| 7 | Admin panel | Dashboard (KPIs, live feed, orders per hour, top products), orders table (search, filters, reassign, cancel with reason), products (variants, CSV import, low stock, enable/disable), categories, banners, coupons, delivery settings, customers, workers performance, offer push |
| 8 | Reliability, security, performance | Optimistic cart with retry, offline banner, rules for every new node, rate limits, input checks, Lighthouse mobile run and fixes, 44 px tap targets, contrast |

## Data changes (all additive; existing records keep working)

| Path | Change | Migration |
|---|---|---|
| `products/{id}/variants` | Optional list `{id, label, price, mrp, stockQty?}` (for example 250 g / 500 g / 1 kg) | None: a product without variants is one unit, as today |
| `orders/{key}/id` (new orders) | `SS-20261209-0042` from a daily counter (`counters/orders/{yyyymmdd}`, transaction) | Old orders keep their current `id`; nothing is rewritten |
| `orders/{key}` | `variantId`/`variantLabel` per item, `couponCode`, `discount`, `handlingFee`, `tip`, `instructions`, `workerContact {uid, name, phone}` (only while packing, packed or out for delivery; removed when the order ends), `rating {stars, comment, at, workerUid}` (written once by the API), `unclaimedAlert` | New fields only |
| `coupons/{code}` | Admin-managed: type, value, min order, max discount, expiry, active, per-user limit | New |
| `couponRedemptions/{code}/{uid}` | Written by the API in the same update as the order | New |
| `banners/{id}`, `deals/{id}` | Admin-managed home content | New |
| `users/{uid}/wishlist`, `users/{uid}/recentSearches` | Customer-owned | New |
| `users/{uid}/inbox/{id}` | `{title, body, type, url, at, read, orderId?}` written by the API (newest 50 kept); the customer can only mark messages read or delete them | New |
| `stockAlerts/{productId}/{uid}` | "Notify me" requests, written by the API | New |
| `staffTokens/{uid}/{hash}` | Staff push devices `{token, app: worker\|admin, updatedAt}`; written by the signed-in active staff member, read only by the API | New |
| `settings` | `etaMinutes`, `handlingFee`, `tipOptions`, `lowStockThreshold`, `supportPhone` | Defaults used when missing |
| `customerIndex/{uid}` | One small row per customer for the admin list `{name, email, phone, joinedAt, lastLoginAt, orders, delivered, spent, lastOrderAt}`, kept up to date by the API on sign-in, order and delivery; removed when the customer deletes their account. Not readable from any browser (API only) | Built once from `users` and `orders` the first time the owner opens Customers (adds data only), or again with "Recount" |
| `meta/customerIndex` | `{version, builtAt, count}` for the list above | New |

## Files

New:
- `app/shared/tokens.css` (design tokens, light + dark), `app/shared/icons.js` (Lucide subset), `app/shared/ui.js` (skeletons, empty/error states, offline banner, sound + vibration)
- `app/customer/` split by route for code splitting: `home.js`, `product.js`, `cart.js`, `orders.js`, `livebar.js`, `account.js`, `categories.js`
- `app/admin/` split: `dashboard.js`, `charts.js`, `orders.js`, `products.js`, `marketing.js` (banners, deals, coupons, offer push), `customers.js`
- `worker/src/lib/coupons.js`, `worker/src/lib/notify.js` (customer, worker and admin push + inbox)
- `tests/api/coupons.test.mjs`, `tests/api/notify.test.mjs`, new browser tests

Changed:
- `index.html`, `admin.html`, `worker.html` (fonts, CSP, skeleton shell)
- `app/shared/base.css`, `core.js`, `tactile.js`, `firebase.js`
- `app/customer/main.js`, `search.js`, `i18n.js`, `customer.css`
- `app/worker/main.js`, `worker.css`
- `app/admin/main.js`, `admin.css`
- `worker/src/app.js`, `routes/customer.js`, `routes/staff.js`, `routes/admin.js`, `routes/scheduled.js`, `lib/orders.js`, `lib/util.js`, `lib/messaging.js`
- `database.rules.json`, `public/sw.js`, `public/manifest.json`
- `tests/api/*`, `tests/e2e/portals.test.mjs`, `scripts/dev/seed.mjs`
- `docs/DEPLOYMENT.md`, `docs/RELEASE_REPORT.md`, `README.md`, `worker/README.md`

## Decisions (from the owner, 2026-12-09)

- Sign-in stays **Continue with Google only**; the order code stays the **doorstep delivery code** shown in the customer's app. Timeline: Placed → Accepted → Packing → Packed → Out for delivery → Delivered (or Cancelled).
- The tracking screen's call button calls the **assigned worker's own phone** (from their staff record). The number is copied onto the order only while it is out for delivery or being packed by that worker, and removed when the order ends.
- Product sizes (250 g / 500 g / 1 kg): **the admin sets each size's price and MRP**.
- Releases in **three batches**, each after approval: (1) design system + storefront + cart, (2) live order bar, tracking + notifications, (3) worker + admin panels.

## Not changed on purpose

- Roles stay as database records checked by the API on every request and by the database rules. Firebase custom claims would duplicate this and need token refreshes when a role changes.
- No online payment gateway: Cash or UPI on delivery only. Tips, if enabled, are collected with the order amount through the store's cash/UPI and shown per worker in the cash report.
