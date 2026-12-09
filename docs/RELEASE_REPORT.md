# Sri Sai — Release report (Pay on Delivery redesign)

Branch: `claude/vigilant-brahmagupta-phjxwt`, merged into `main`.

**Deployed on 2026-12-08:**
- API: Cloudflare Worker `ra-store-api`, version `5c2363e3-194c-4dfe-8852-dfb1a4d82c5e`, with the new `OTP_SEAL_KEY` secret. Roll back with `npx wrangler rollback` in `worker/`.
- Database rules: published from `database.rules.json`. The previous rules and a full database export were saved before the change; they are not in the repository because the export holds customer data.
- Website: built files published to `gh-pages`. The previous source-based site is commit `801c781` on that branch.
- Cloud Functions: not deployed. Billing is off for the Firebase project, so functions cannot run there; the API sends order notifications.
- Live check: `node tests/smoke-live.mjs` passes (store, search, cart, checkout, worker and admin portals, policy pages). Real orders still need a sign-in test by the owner.

## Update: Android app ready for Google Play; privacy policy (published 2026-12-09)

- Website: `gh-pages` commit `1932c92` (previous `52f5d43`); service worker cache `sri-sai-v35`. The privacy policy has a new "Android app" section (permissions asked only on use, no ads or tracking, children). The website itself is otherwise unchanged; the new app-only code (phone notifications, Back button, no service worker in the app) does nothing in a browser.
- Android: signed bundle `sri-sai-1.0.0-1.aab` (version code 1) and upload key handed to the owner; see `docs/play-store/README.md`. Firebase Android app `com.SriSai.app` registered with the upload key's fingerprints; the Play App Signing fingerprints are added after the first upload.
- Live check: `node tests/smoke-live.mjs` passes.

## Update: Redesign batch 3 — worker and admin panels, performance (deployed 2026-12-09)

- API: Worker version `b375d482-59a3-4674-8766-881fe7916f58`. Roll back to the previous version `d4e7f878-f932-420b-8f3a-71a1299df94c` with `npx wrangler rollback` in `worker/`.
- Database rules: no change. The live rules were read back and match `database.rules.json`. The rules and a full database export from just before (27 products, 130 orders, 11 customers, 4 staff, 13 categories) were saved outside the repository.
- Website: `gh-pages` commit `52f5d43` (source `7aa3ff7`). The previous build is `517b923`. The service worker cache is now `sri-sai-v34`.
- `main`: fast-forwarded from `aaaae51` to `7aa3ff7`.
- Live checks passed: `node tests/smoke-live.mjs`; the new admin endpoints refuse requests without sign-in; the home, admin and worker pages load with no page errors on a 360px screen; the home page asks for the product list once and no longer loads Google's sign-in helper on first visit.
- Lighthouse on the live site (mobile): Performance 88 (was 87), Accessibility 100, Best Practices 96, SEO 100; first paint 1.3 s, largest paint 3.9 s, layout shift 0.012. The test ran after closing time, so the largest element was the "Store is closed now" notice, which is drawn once the store settings arrive. The Best Practices item is product photos linked from other shops' websites (Flipkart, BigBasket, Zepto) that the test machine cannot reach.
- Android: the app needs a new build and upload to show these changes.


What changed
- Worker panel: tabs are now Available / My orders / Completed / Messages with clear icons. My orders shows each order's progress (5-step bar), item count and how long ago it was placed; orders on the way have one-tap Navigate (Google Maps) and Call buttons on the card. The order screen always has Call, and Navigate for delivery workers. Completed shows today's (or any day's) deliveries with the time each took, the customer's stars, average time per order and ride time, customer rating, tips, then the money section (cash, UPI, cash with you, hand-over) as before. Packing staff see packed count and average packing time. The panel opens on My orders when you already have orders.
- Admin dashboard: "Right now" (waiting orders with the oldest one's age, packing, out for delivery, alerts, today's money, live orders) and a new "Sales" section with Today / Yesterday / 7 days / This month / Custom: orders, delivered sales, average order value, items ordered, orders by hour of day, top products and (for several days) orders per day. Every chart has hover/tap details and a "Show as table" view. Works in dark mode and on phones.
- Admin Customers (owner, admin, manager): every customer with phone, orders, delivered orders, amount spent, last order and sign-up date; search by name, email or phone; sort by recent activity, most orders, top spenders or newest. Tapping a customer shows their saved addresses (with map pin), order history (worker and stars per order) and totals; tapping an order opens it. Cashiers and workers cannot see this.
- Admin Staff → Performance: deliveries, packed orders, average delivery / ride / packing time, rating and tips per worker for any date range.
- Admin orders table: each active order shows how long it has been in its current step ("Placed for 12 min"), in red when it is past the usual time; the worker column also shows who packed it when someone else delivered. Menu and buttons use the same icon set as the store.
- Store speed: the product list is requested as soon as the page starts (in parallel with the app code), `config.js` no longer blocks the first paint, and Google's sign-in helper (an extra script and hidden page) loads only for signed-out visitors once the page has settled or when a sign-in screen opens, not on every visit. Sessions are stored exactly as before, so nobody is signed out.
- Service worker cache `sri-sai-v34`.

New API endpoints (all check the staff role on the server)
- `GET /api/admin/customers` and `GET /api/admin/customer?uid=` (permission `customers.read`: owner, admin, manager), `POST /api/admin/customers/rebuild` (owner/admin, rate-limited, audited).
- `GET /api/admin/sales?from&to` (reports or finance permission; up to 3 months).
- `GET /api/admin/staff/performance?from&to` (reports or staff management; up to 3 months).
- `GET /api/staff/summary` now also returns `work` (the worker's own deliveries, times and ratings for that day).

Data (additions only): `customerIndex/{uid}` and `meta/customerIndex` (see `docs/REDESIGN_PLAN.md`). No security-rules change is needed: the existing rules already refuse every browser read and write outside the listed paths, and the queries use existing indexes. Nothing existing is changed or removed.

Lighthouse (mobile, simulated slow 4G): the live site before this batch scored Performance 87, Accessibility 100, Best Practices 96, SEO 100 (LCP 3.9 s). The batch-3 build on a local server went from 83 to 86–87 with LCP 4.2 s → 3.6 s; the local server is slower than GitHub Pages and cannot use the live API (it refuses the local address), so the live score is measured again after release. The remaining Best Practices item is a console error caused by the test machine's network proxy, not by the site.

Tests: API 66/66 (new: customer list built from existing data, kept current by orders and deliveries, search/sort, one customer's history, recount permissions, deleted accounts removed, database rules refuse direct reads, worker completed-today numbers, team performance, dashboard sales and permissions), end-to-end 3/3 (now also checking the worker tabs and completed list, dashboard charts and table view, staff performance and the customer history), static checks pass, lint shows only the 6 old warnings.

Preview (360 px phone, local test data): `docs/screenshots/batch3-preview.png`.

Release steps (after approval): back up the rules and database, deploy the API, publish the website (no rules change), fast-forward `main`, run `node tests/smoke-live.mjs`, run Lighthouse on the live site. Roll back: `npx wrangler rollback` in `worker/` and re-publish the previous `gh-pages` commit.

Owner to check: open Admin → Customers once (the list is built from your existing customers and orders the first time), Admin → Staff → Performance, and the Sales section on the dashboard. Ask a worker to open Completed after their next delivery. Sign out and sign in again with Google on a phone to confirm sign-in.

## Update: Redesign batch 2 — live order bar, tracking and notifications (deployed 2026-12-09)

- API: Worker version `d4e7f878-f932-420b-8f3a-71a1299df94c`. Roll back to the previous version `6d538ad8-8415-467f-93e0-70bc541bc728` with `npx wrangler rollback` in `worker/`.
- Database rules: published from `database.rules.json`; the published rules were read back and match. Only `staffTokens` and `users/{uid}/inbox` were added. Anonymous reads of both are refused (checked). The rules and a full database export from just before (27 products, 129 orders, 11 customers, 4 staff, 13 categories) were saved outside the repository.
- Website: `gh-pages` commit `517b923` (source `9556df1`). The previous build is `327b398`. The service worker cache is now `sri-sai-v33`.
- `main`: fast-forwarded from `0dab740` to `29e6180`.
- Live checks passed: `node tests/smoke-live.mjs` (store, search, cart, sign-in prompt, worker and admin portals, policy pages) and a 360px check of the home page with no page errors. Pushes to real phones could not be tested from the test machine; check them with the steps below.
- Owner to check after release: sign in on your phone, place a small order, and watch the bar above the bottom menu change as a worker takes and packs it. On each worker's and admin's phone, tap "Turn on order alerts" (worker: New tab or ⋮ menu; admin: bell at the top) and allow notifications, then place a test order and confirm the alert arrives.
- Android: the app needs a new build and upload to show these changes.

What changed
- Live order bar: a card above the bottom navigation on every screen while an order is in progress ("Order is being packed · Arriving in 12 mins", progress bar, Track). It updates by itself as the order moves. With several orders it shows "2 orders in progress" and you swipe between them. When an order is delivered it shows "Delivered ✓" for 5 seconds, then hides. It hides under sheets and on the search screen, and sits above the cart bar when both show.
- Tracking: a header with the current step and a minutes-left countdown; the name of the worker packing or delivering the order with a Call button (the worker's own phone from their staff record, copied onto the order only while it is being packed or delivered and removed when it ends); timeline with times; rating (1–5 stars and an optional comment) once delivered, for 30 days, one rating per order. Ratings of 1–2 stars raise an admin alert.
- Customer notifications: all push messages are now in English and short. Every order update (and opted-in offers) also goes to a new in-app inbox: a bell in the header with an unread badge, "Mark all as read", and tapping a message opens that order. Status toasts no longer pile up; they show only when the live bar or the open tracking screen does not already show the change.
- Worker panel: "Turn on order alerts" (banner on the New tab and in the ⋮ menu) saves the phone for push. Pushes: "New order available" (online workers) and "Order assigned to you". The new-order sound is now the shared two-tone chime with vibration, and an order assigned by the store shows "Order #… was assigned to you".
- Admin panel: a bell button in the top bar turns on push for that device. Pushes: "New order", "Order waiting for a worker" (not taken for 5 minutes, once per order), low stock (once, when stock crosses the low-stock level). While the panel is open, a new order plays a chime, vibrates and shows a toast.
- Push links are full https addresses (from `FRONTEND_URL`), and tapping a staff notification opens or focuses the admin or worker panel instead of the store.
- Service worker cache `sri-sai-v33`; the manifest theme colour matches the brand green.

Database rules (additions only, nothing removed or loosened)
- `staffTokens/{uid}/{id}`: write by that signed-in staff member only while their staff record is active (or by the owner); `{token, app: worker|admin, updatedAt}` only; nobody can read it from a browser.
- `users/{uid}/inbox/{id}`: the customer can read their own messages, mark them read, or delete them; they cannot create or change a message.

Tests: API 58/58, end-to-end 3/3 (now also checking the live bar position, the inbox badge, the worker name and call link, and rating a delivered order), static checks pass, lint shows only the 6 old warnings.

Release steps (after approval): back up the rules and database, deploy the API, publish the rules, publish the website, fast-forward `main`, run `node tests/smoke-live.mjs`.

Configuration: nothing new is needed. Push uses the existing `fcmVapidKey` in `public/config.js` and the API's existing Firebase service-account secret. Each worker and admin must tap "Turn on order alerts" once on their own phone or computer, and allow notifications when the browser asks.

## Update: Redesign batch 1 — storefront, cart and admin marketing (deployed 2026-12-09)

- API: Worker version `6d538ad8-8415-467f-93e0-70bc541bc728`. Roll back to the previous version `e752aaa0-1e06-4308-bb22-2844c9c3edb3` with `npx wrangler rollback` in `worker/`.
- Database rules: published from `database.rules.json`. The change only adds rules (deals, banners, coupons, coupon redemptions, order counters, stock alerts, product sizes and descriptions, wishlist, new settings); no existing rule was removed or tightened. The rules and a full database export from just before (27 products, 129 orders, 11 customers, 4 staff, 13 categories) were saved outside the repository.
- Website: `gh-pages` commit `327b398` (source `ddce3ab`). The previous build is `1fafea8`. The service worker cache is now `sri-sai-v32`.
- `main`: fast-forwarded from `2d06865` to `ddce3ab`.
- Android: the project is synced (`npx cap sync android`); the app needs a new build and upload to show the redesign.
- Live checks passed: `node tests/smoke-live.mjs` (store, search, size-aware add to cart, cart with bill and cash/UPI on delivery, Google sign-in prompt, worker and admin portals, policy pages), with no page errors.
- Product photos linked from other websites could not be loaded from the test machine (its network blocks those hosts); the store's uploaded photos load. A photo that fails to load now shows the category icon instead of a broken image.
- Owner to check after release: Admin → Settings → "Checkout & store front" (delivery time shown, tips on by default at ₹10/20/30, handling fee ₹0, low-stock level 5); add banners, deals and coupons in Admin → Marketing.
- What changed: see `docs/REDESIGN_PLAN.md` (batch 1) and the commits `5a2ab68`, `15643ac`, `0e180fd`, `ddce3ab`.

## Update: Continue with Google only (deployed 2026-12-09)

- API: Worker version `e752aaa0-1e06-4308-bb22-2844c9c3edb3`. Roll back to the previous version `67284605-a8e5-4bb5-8cf8-d2b6fc79c164` (same code as `7cb8a126`) with `npx wrangler rollback` in `worker/`.
- Database rules: published from `database.rules.json`; the rules and a full database export from just before were saved outside the repository.
- Website: `gh-pages` commit `1fafea8`. The previous build is `a5e9217`.
- Live checks passed: `node tests/smoke-live.mjs`; all three portals show only "Continue with Google" with no page errors; old sign-in paths answer `410 LOGIN_CHANGED`. A real Google sign-in on the live site still needs a check by the owner.
- Not done yet (optional, after a backup): delete the unused `RESEND_API_KEY` secret and the `customerPins` node; turn off Email/Password in the Firebase Console.

- **One sign-in method everywhere:** a single "Continue with Google" button on the store, `/worker` and `/admin`, with a loading state and friendly errors (popup blocked, network, too many tries) in English and Telugu.
  - Website: Google popup (a full-page redirect only where popups cannot work at all).
  - Android app: the phone's Google account picker (`@capacitor-firebase/authentication`); needs `google-services.json` and the SHA-1 fingerprints, see `docs/AUTH_SETUP.md`.
- **Removed:** phone + PIN, email & password (sign-up, sign-in and reset), emailed sign-in codes, the Resend email sending, the custom-token minting, the `customerPins` and `emailOtps` rules and clean-up jobs. The old API paths answer `410 LOGIN_CHANGED` so outdated pages and app copies ask the user to refresh or update.
- **Access control:**
  - `/worker` (owner, Delivery, Packing) and `/admin` (owner, Admin, Manager, Cashier) sign out anyone else at once and show "Unauthorized access".
  - Nothing of a portal is drawn before the check, including after a refresh.
  - The owner and all current staff accounts are already Google accounts, so nobody loses access.
- **Customer profile:** created on the first Google sign-in through `/api/account/profile/sync`; it never overwrites addresses, cart or orders. Customers type their mobile number with the delivery address.
- **Delivery code unchanged:** the worker taps "Reached", the customer reads the 6-digit code in the app (Orders → Show delivery code), the worker enters it to complete the delivery. The owner can re-issue it or approve the delivery with a reason.
- **Old phone accounts:** Admin → Settings → Link an old phone account moves their addresses and orders into the customer's Google account.
- **Tests:** 39 API and rules tests and 3 browser tests pass against the emulators, with no console errors.
  - The browser tests sign in through the real "Continue with Google" button, using an emulator-only stand-in for the Google window (the stand-in cannot run on the live site).
  - They cover a new customer's first order, a second device with the same account, unauthorized sign-out on both staff portals, a staff invite, the delivery code and old-account linking.
- **Setup and deploy steps:** `docs/AUTH_SETUP.md` covers the Firebase Console, Android SHA-1 and `google-services.json`, staff, deploy order and rollback.

## Update: PIN sign-in, floating nav, tactile buttons (deployed 2026-12-08)

- API: Worker version `7cb8a126-5f74-45f5-93dc-67ab76f0d7c9`. Roll back to the previous version `5c2363e3-194c-4dfe-8852-dfb1a4d82c5e` with `npx wrangler rollback` in `worker/`.
- Database rules: published from `database.rules.json`; the rules from just before were saved outside the repository.
- Website: `gh-pages` commit `a5e9217`. The previous build is `1a7b8cf`.
- Live checks passed:
  - `node tests/smoke-live.mjs`;
  - the floating nav, the PIN sign-in screen and staff email-only sign-in, with no console errors.
- The Android app needs a new build and Play release to get the new sign-in and haptics. Until then, installed copies ask users to update when they next sign in.

- **No WhatsApp or SMS codes anywhere.**
  - Customers sign in with their mobile number and a 4-digit PIN. A new customer gives a name and sets a PIN. An existing customer sets a PIN the first time and keeps their orders and addresses.
  - 5 wrong PINs lock the number for 15 minutes. Easy PINs (1234, 0000, ...) are refused.
  - The owner or an admin can reset a PIN from Settings → Customer sign-in help. The reset is written to the audit log.
  - Orders no longer need a confirmation code.
  - Staff sign in with Google or an email code only.
  - The doorstep delivery code is still required; it is shown only in the customer's app.
- **Floating pill navigation** with five icon tabs: Home, Categories, Cart (with a count badge), Orders (with a live-order dot) and Account (with a signed-in dot). A highlight slides to the active tab.
- **Tactile feedback** across the store, worker and admin apps:
  - Buttons press in and spring back, with a ripple.
  - Main buttons show a loading state, then a check mark.
  - On Android the phone vibrates gently (`@capacitor/haptics`); the web stays silent.
  - Respects "reduce motion".
- **After deploying:**
  - Delete the unused Worker secrets: `WHATSAPP_ACCESS_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, the three `RAZORPAY_*` and `FIREBASE_DATABASE_AUTH`.
  - Delete the database nodes `whatsappOtps` and `orderConfirmationOtps`.
  - Keep `OTP_SEAL_KEY` and never change it, because it protects the PINs.

## 1. What changed

- **API (`worker/src`), rebuilt on the same database:**
  - verified sign-in and role-based permissions;
  - Pay-on-Delivery-only orders with server-side prices and stock;
  - order confirmation code for unverified phone numbers;
  - doorstep delivery code;
  - worker pool with atomic claim;
  - collection ledger, cash handovers, UPI checks, audited corrections;
  - CSV reports;
  - a 5-minute cron.
- **Database rules:** orders, payments, stock, ledger, staff and login-code records can be written only by the API. Clients can write only their own profile, addresses, cart and preferences. Catalogue writes are limited to managers and admins.
- **Customer app:**
  - new original Sri Sai design and bilingual (English/Telugu) search, with Telugu and transliterated aliases;
  - categories, persistent cart and Pay on Delivery checkout ("Pay conveniently at your doorstep using Cash or UPI.");
  - live tracking, in-app delivery code, reorder and address book;
  - opt-in order notifications, plus a separate opt-in for offers (off by default);
  - in-app account deletion.
- **Worker portal:**
  - shift on/off, order pool and claim, packing checklist (can mark items unavailable);
  - call and map links, "reached", doorstep code entry;
  - payment at the door: for cash, the worker enters the cash the customer gave and the app shows the change to return; for UPI, the worker shows a QR for the owner's UPI ID with the amount filled in and ticks "Payment successful" (transaction number optional); cash + UPI split is also supported;
  - today's collections and handover request, and messages from admin.
- **Admin portal:**
  - dashboard and orders (assign, release, status, cancel, reset code, owner override with reason);
  - finance with date filters: worker balances, handovers, UPI verification and the ledger;
  - products (photos, Telugu names, stock, price history, CSV import/export) and categories;
  - staff and roles, settings (including the owner's UPI ID for the QR), alerts, audit log and reports.
- **Policies:** refund, delivery, terms, privacy and account-deletion pages rewritten for Pay on Delivery. Unsupported claims are removed: refund timelines for online payments, the "Google Play Compliant" and "DPDP Act Compliant" badges, and the fake "request submitted" reference.
- **Removed:**
  - the Razorpay checkout, refund and webhook code (API endpoints, Express server, client keys);
  - test and reviewer login bypasses;
  - the unused React app;
  - the duplicate status-notification and email-code Cloud Functions.

  All of these remain in git history. Historical payment fields on old orders are not touched.

## 2. Security audit — issues found and fixed

| # | Issue found in the previous code | Risk | Fix |
|---|---|---|---|
| 1 | API decoded Firebase ID tokens without checking the signature | Anyone could forge a token and act as any customer, worker or admin | RS256 signature, issuer, audience and expiry checks (`worker/src/lib/google.js`). Tested with forged, tampered, expired and foreign tokens |
| 2 | Hard-coded reviewer/test login codes in the API and in Cloud Functions (`123456`), and a test-mode flag | Login to any of those accounts without the phone | Removed. Optional reviewer login only through two secrets, both required |
| 3 | Cloud Function logged email login codes in plain text | Codes readable in logs | Function removed; codes are only stored hashed |
| 4 | Database rules let clients write order and payment fields | Customers or workers could mark orders paid or delivered, or change totals | Server-only writes for orders, finance, stock and staff. 8 rules tests |
| 5 | Delivery completed by the worker without proof from the customer | Fake deliveries | 6-digit code, hashed, expiring, attempt-limited, single use, and never shown to the worker. Repeated wrong attempts alert the owner |
| 6 | No record tying money to a worker | Cash disputes; UPI to personal accounts | Immutable ledger per order, including cash given and change returned. UPI only to the owner's UPI ID (set by the owner, never by workers) through a QR with the amount filled in. A UPI reference is optional but, when entered, cannot be reused. The owner verifies every UPI payment in the bank app; a screenshot is never accepted as proof |
| 7 | Offers sent unless the user opted out | Consent | Offers only to users who turned them on |
| 8 | Reports included customer phone numbers and addresses | Personal-data exposure | CSV exports contain order ids, area/PIN, amounts and worker names. There are no customer names, phone numbers or addresses |

Kept from the previous version and checked: the service worker never caches API, admin or worker pages; the customer, worker and admin pages have a strict Content-Security-Policy; and all user text is HTML-escaped.

Still recommended, not yet done:

- Enable **App Check** (set `appCheckSiteKey` and `APP_CHECK_ENFORCE=true`).
- Enable 2-step verification on the Google, Cloudflare, Meta and GitHub accounts that control the store.
- Rotate the Firebase service-account key if it has ever been shared or committed.

## 3. Test report

Run on the Firebase emulators with the real API code.

- `npm test`: **38 API and rules tests, all passing.**
  - **Rules:** clients cannot write orders or finance; customers read only their own orders; workers see the pool and only their own claimed orders; staff, admin and code stores are protected; the catalogue is validated.
  - **Auth:** forged, tampered, expired and foreign tokens are rejected; phone code login works (wrong code, correct code, single use); the old reviewer bypass numbers no longer work.
  - **Ordering:** sign-in required; online prepayment rejected; server prices used; a stale total gives `PRICE_CHANGED`; duplicate submission makes one order; stock, minimum order and service area are enforced; the confirmation code is required for unverified phones.
  - **Delivery:** two workers claiming at once, exactly one wins; disabled staff are blocked; the packing list must be complete and unavailable items reduce the amount due; no completion without "reached" plus the code; the code is never revealed to the worker; wrong attempts lock and alert; expired codes are refused; another worker cannot complete the order.
  - **Money:** cash makes one ledger entry and retries do not double count; cash given and change returned are recorded, and cash given below the amount kept is refused; a UPI reference is optional, must look valid when entered, and cannot be reused; handover request and cashier confirmation work; UPI reconciliation and corrections are role-restricted and audited; owner override needs a reason and the owner or admin role.
  - **Other:** cancellation windows; delivery code visible to the customer only; role-respecting assignment with no privilege escalation; CSV without phone or address; account deletion blocked while an order is active, then allowed; cron expires unconfirmed orders; internal errors are not leaked.
- `npm run test:e2e`: **3 browser tests, all passing** (Chromium, phone and desktop widths).
  1. A customer browses, searches "tamata" (finds Tomato), logs in, places a Pay on Delivery order, and turns on Offers & reminders (off by default).
  2. A worker claims it, packs it with one item unavailable, sees the reduced amount, enters a wrong then the right doorstep code, and records a split cash + UPI payment. The test also checks that the code never appears on the worker's page.
  3. The owner confirms the cash handover, verifies the UPI payment, edits a price (price history recorded), adds a staff member, saves settings and downloads a report with no phone numbers.
- `npm run build`: succeeds.
- `npm run lint`: no errors (style warnings only).

Not tested here:

- real WhatsApp, SMS and email delivery;
- push notifications on real devices;
- the Android build on a device;
- the production Firebase project;
- iOS Safari.

Do the smoke test in `docs/DEPLOYMENT.md` § 8 after deploying.

## 4. Remaining risks

- **First deployment.** The API, rules and website must go out together (`docs/DEPLOYMENT.md` steps 2–5). Between the API and the website deploys, old-site customers cannot pay online. That is intended, but customers with the old app cached may see errors until it updates.
- **Ledger starts at go-live.** Worker cash balances do not include deliveries made before the release.
- **UPI verification is manual.** Without a reference number, the owner matches each UPI payment in the bank app by amount and time. Until the owner marks it verified, it shows as "pending" and is not counted as received.
- **Owner override.** An owner or admin can mark an order delivered without the customer's code. Every use is audited with a reason; review the audit log regularly.
- **Login messages.** WhatsApp delivery depends on the approved Meta template and account health. SMS through Twilio is a fallback only if configured.
- **Product photos are stored in the database** as compressed images (under 440 KB each). This is fine for the current catalogue size; with many hundreds of products, move them to Firebase Storage.

## 5. Decisions and information needed from the owner

1. **UPI ID:** set your (owner or shop) UPI ID in admin → Settings before going live. Customers' UPI payments go straight to it.
2. **Support email:** `nickeygonu@gmail.com` is now shown alongside `grievance@srisai.in` / `support@srisai.in`. If the `@srisai.in` mailboxes are not read, remove them from the policy pages.
3. **Business details:** the store is not GST-registered at present, so no GST number is shown. Add a GST number and legal entity name to the policy pages when you register.
4. **Grievance timelines:** `contact-us.html` promises acknowledgement within 48 hours and resolution within one month. Confirm that you can meet these.
5. **Cancellation rules:** customers can cancel in the app until the order is packed. After that they must call the store, and the store can cancel with a reason. Confirm this matches `refund-policy.html` and your practice.
6. **Delivery code template:** to also send the delivery code by WhatsApp, get a Meta template approved and set `WHATSAPP_DELIVERY_TEMPLATE_NAME`.
7. **Old online orders:** check the Razorpay dashboard for any old paid orders that still need refunds, then disable the Razorpay webhook and delete its keys.
8. **Staff roles:** review every existing worker in admin → Staff. Unassigned staff default to Delivery.
9. **App Links:** `assetlinks.json` has the old package name (see `docs/PLAY_STORE.md` § 5).
10. **Old Razorpay backups:** `scripts/archive/` holds old Razorpay backups that are not deployed. Delete them if you don't need them.
