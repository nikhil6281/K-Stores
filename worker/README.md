# Sri Sai — API (Cloudflare Worker)

The backend for the Sri Sai customer app, worker portal and admin portal. Every action that changes an order, stock, payment or staff record goes through this API. The browser apps only read their own data from Firebase.

- Entry point: `src/index.js` (Cloudflare Worker). The same app runs locally through `scripts/dev/dev-api.mjs` for tests.
- Data: Firebase Realtime Database, accessed with a service account over REST.
- Payments: **Pay on Delivery only**: cash (the worker records cash given and change returned) or UPI to the owner's UPI ID through a QR with the amount filled in. The owner checks each UPI payment. There is no online payment gateway.
- Cron (every 5 minutes): expires orders not confirmed within 15 minutes and releases their stock, deletes expired login codes and rate-limit records, and removes precise GPS points 30 days after delivery.

## 1. Secrets

Set each secret from the `worker/` directory. Values are never committed.

```bash
npx wrangler secret put FIREBASE_PROJECT_ID
```
```bash
npx wrangler secret put FIREBASE_CLIENT_EMAIL
```
```bash
npx wrangler secret put FIREBASE_PRIVATE_KEY
```
```bash
npx wrangler secret put FIREBASE_DATABASE_URL
```
```bash
npx wrangler secret put OTP_SEAL_KEY
```

| Name | Required | What it is |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Yes | Firebase project id. |
| `FIREBASE_CLIENT_EMAIL` | Yes | Service-account client email. |
| `FIREBASE_PRIVATE_KEY` | Yes | Service-account private key (PEM, with BEGIN/END lines). |
| `FIREBASE_DATABASE_URL` | Yes | Realtime Database URL. |
| `OTP_SEAL_KEY` | Yes | A long random string (for example `openssl rand -hex 32`). Encrypts delivery codes so only the customer can see them in the app, and is mixed into email sign-in code hashes. Changing it makes codes that are live at that moment stop working (they last at most a few minutes). |
| `RESEND_API_KEY`, `EMAIL_FROM` | For email codes | Sends the 6-digit sign-in codes. `EMAIL_FROM` must use a domain verified in Resend (for example `Sri Sai Stores <no-reply@srisaistores.in>`); see `docs/AUTH_SETUP.md`. Without them, people sign in with Google or email & password. |
| `FIREBASE_PROJECT_NUMBER` | Only with App Check | Needed when `APP_CHECK_ENFORCE` is `true`. |

Non-secret settings are in `wrangler.toml` under `[vars]`: `FRONTEND_URL`, `ALLOWED_ORIGINS` and `APP_CHECK_ENFORCE`.

No WhatsApp or SMS is sent by the API. Everyone signs in with Firebase Authentication (Google, email & password, or a 6-digit email code from this API); the delivery code is shown only in the customer's app.

**Remove the old secrets** that are no longer used: `WHATSAPP_ACCESS_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MESSAGING_SERVICE_SID`, `TWILIO_PHONE_NUMBER`, `REVIEWER_PHONE`, `REVIEWER_OTP`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `OTP_TEST_MODE` and `FIREBASE_DATABASE_AUTH` (any that exist).

```bash
npx wrangler secret list
```
```bash
npx wrangler secret delete RAZORPAY_KEY_SECRET
```

Repeat the delete for each old name that the list shows. Also turn off the old webhook in the Razorpay dashboard. Historical Razorpay payment fields on old orders are kept and still shown in the admin portal.

## 2. Deploy

```bash
cd worker && npm install && npx wrangler deploy
```

Roll back to the previous version if something is wrong:

```bash
npx wrangler rollback
```

## 3. Endpoints

Customer:
- `GET /api/catalog` (products, categories and public store settings)
- `POST /api/create-order` (prices, stock and delivery fee are recomputed on the server; idempotent by `requestId`)
- `POST /api/order/cancel-unconfirmed` (only for orders left unconfirmed from before the update)
- `POST /api/cancel-order`, `/api/order/delivery-code`, `/api/record-offer-open`
- `POST /api/account/delete`

Login (Google and email & password are handled by Firebase Auth in the browser):
- `POST /api/auth/email-otp/send` (`{email, portal: "customer" | "staff"}` → `{expiresInSec: 300, resendInSec: 60}`).
  - Codes last 5 minutes; a new one can be asked for after 60 seconds (`429 RESEND_TOO_SOON` with `retryAfterSec`); at most 5 per email per hour.
  - `portal: "staff"` sends a code only to staff emails, with the same reply either way.
- `POST /api/auth/email-otp/verify` (`{email, otp}` → `{customToken, uid, created}`).
  - 5 wrong codes throw the code away (`INCORRECT_CODE` with `attemptsLeft`, then `TOO_MANY_ATTEMPTS`). A code works once.
  - Finds or creates the Firebase user for that email and marks it verified. A password on a never-verified account is removed, because the person who set it never proved they own the email.
- `POST /api/send-email-otp`, `/api/verify-email-otp`: older staff aliases.
- `POST /api/account/profile/sync` (`{name?}`): creates or updates `users/{uid}/profile` after sign-in; never touches addresses, cart or orders.
- `POST /api/worker/verify-staff`: `403 UNAUTHORIZED` ("Unauthorized access…") unless the caller is the owner or active staff.
- The old phone, PIN and WhatsApp paths answer `410 LOGIN_CHANGED`, so outdated pages and app copies ask the user to refresh.

Worker (staff with delivery or packing roles):
- `POST /api/staff/shift`, `/heartbeat`, `/claim-order`, `/release-order`, `/order/packing-item`, `/order/advance`, `/order/reached`, `/order/complete` (doorstep code plus payment record), `/order/report-issue`, `/handover-request`
- `GET /api/staff/summary?date=YYYY-MM-DD`

Admin (each route checks the caller's role permissions):
- `GET /api/admin/me`, `/finance/summary`, `/finance/upi`, `/reports`
- `POST /api/admin/customer/find-old-accounts` (`{phone}`) and `/api/admin/customer/link-old-account` (`{phone, oldUid, email, reason}`). Owner/admin only. Moves an old phone-only account's addresses and orders into the customer's email account, then removes the old account.
- `POST /api/admin/order/assign`, `/order/status`, `/order/deliver-override`, `/order/resolve-issue`, `/reissue-delivery-otp`, `/release-to-pool`
- `POST /api/admin/handover/confirm`, `/handover/reject`, `/handover/record`, `/upi/reconcile`, `/ledger/adjust`
- `POST /api/admin/staff/save`, `/staff/set-active`, `/staff/message`, `/send-offer`
- Older paths (`/update-order`, `/reassign-order`, `/deliver-without-otp`, `/cash-reconciliation`, `/api/notify-order-status`) are kept as permission-checked aliases.

Products, categories and settings are written by the admin portal directly to Firebase; the security rules allow this only for staff with the matching permission.

## 4. Local testing

From the repository root:

```bash
npm test
```

This starts the Firebase emulators, runs the API against them and runs the API and security-rules tests. See `docs/DEPLOYMENT.md` for the full release checklist.
