# Sri Sai — Release report (Pay on Delivery redesign)

Branch: `claude/vigilant-brahmagupta-phjxwt`. Nothing in this release has been deployed to production; see `docs/DEPLOYMENT.md`.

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
  - cash/UPI/split payment record with the store's UPI QR and transaction reference;
  - today's collections and handover request, and messages from admin.
- **Admin portal:**
  - dashboard and orders (assign, release, status, cancel, reset code, owner override with reason);
  - finance with date filters: worker balances, handovers, UPI verification and the ledger;
  - products (photos, Telugu names, stock, price history, CSV import/export) and categories;
  - staff and roles, settings (including the merchant UPI ID), alerts, audit log and reports.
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
| 6 | No record tying money to a worker | Cash disputes; UPI to personal accounts | Immutable ledger per order. UPI only to the store's merchant ID by QR. The reference is required and de-duplicated, and the admin verifies it against the bank statement. A screenshot is never accepted as proof |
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
  - **Money:** cash makes one ledger entry and retries do not double count; UPI needs a reference and duplicates are rejected; handover request and cashier confirmation work; UPI reconciliation and corrections are role-restricted and audited; owner override needs a reason and the owner or admin role.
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
- **UPI verification is manual.** The app checks that a reference exists and is not reused, but only the admin's check against the bank statement proves the money arrived.
- **Owner override.** An owner or admin can mark an order delivered without the customer's code. Every use is audited with a reason; review the audit log regularly.
- **Login messages.** WhatsApp delivery depends on the approved Meta template and account health. SMS through Twilio is a fallback only if configured.
- **Product photos are stored in the database** as compressed images (under 440 KB each). This is fine for the current catalogue size; with many hundreds of products, move them to Firebase Storage.

## 5. Decisions and information needed from the owner

1. **Merchant UPI ID:** set it in admin Settings before going live. It must be a business account in the store's name.
2. **Support email:** `grievance@srisai.in` / `support@srisai.in` are on a different domain from `srisaistores.in`. Confirm that these mailboxes exist, or give the correct address.
3. **Business details:** the policy pages show no GST number, legal entity name or registration. Add them only if they exist; none were invented.
4. **Grievance timelines:** `contact-us.html` promises acknowledgement within 48 hours and resolution within one month. Confirm that you can meet these.
5. **Cancellation rules:** customers can cancel in the app until the order is packed. After that they must call the store, and the store can cancel with a reason. Confirm this matches `refund-policy.html` and your practice.
6. **Delivery code template:** to also send the delivery code by WhatsApp, get a Meta template approved and set `WHATSAPP_DELIVERY_TEMPLATE_NAME`.
7. **Old online orders:** check the Razorpay dashboard for any old paid orders that still need refunds, then disable the Razorpay webhook and delete its keys.
8. **Staff roles:** review every existing worker in admin → Staff. Unassigned staff default to Delivery.
9. **App Links:** `assetlinks.json` has the old package name (see `docs/PLAY_STORE.md` § 5).
10. **Old Razorpay backups:** `scripts/archive/` holds old Razorpay backups that are not deployed. Delete them if you don't need them.
