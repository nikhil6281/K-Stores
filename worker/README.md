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
```bash
npx wrangler secret put WHATSAPP_ACCESS_TOKEN
```

| Name | Required | What it is |
|---|---|---|
| `FIREBASE_PROJECT_ID` | Yes | Firebase project id. |
| `FIREBASE_CLIENT_EMAIL` | Yes | Service-account client email. |
| `FIREBASE_PRIVATE_KEY` | Yes | Service-account private key (PEM, with BEGIN/END lines). |
| `FIREBASE_DATABASE_URL` | Yes | Realtime Database URL. |
| `OTP_SEAL_KEY` | Yes | A long random string (for example `openssl rand -hex 32`). Encrypts delivery codes so only the customer can see them in the app. If you change it, codes for orders already out for delivery must be reset from the admin portal. |
| `WHATSAPP_ACCESS_TOKEN` | Yes, for WhatsApp login codes | Meta WhatsApp Cloud API token. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_MESSAGING_SERVICE_SID` or `TWILIO_PHONE_NUMBER` | Optional | SMS fallback for login codes. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional | Email sign-in codes for staff. Without them, staff sign in with phone or Google. |
| `FIREBASE_PROJECT_NUMBER` | Only with App Check | Needed when `APP_CHECK_ENFORCE` is `true`. |
| `REVIEWER_PHONE`, `REVIEWER_OTP` | Optional | A Google Play review login. Works only when **both** are set; `REVIEWER_OTP` must be 6 digits. Delete both after review. |

Non-secret settings are in `wrangler.toml` under `[vars]`: WhatsApp phone/template ids, `WHATSAPP_DELIVERY_TEMPLATE_NAME` (optional), `FRONTEND_URL`, `ALLOWED_ORIGINS` and `APP_CHECK_ENFORCE`.

**Remove the old secrets** that are no longer used: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` and `OTP_TEST_MODE`.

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
- `POST /api/order/confirm-otp`, `/api/order/resend-confirmation-otp`, `/api/order/cancel-unconfirmed`
- `POST /api/cancel-order`, `/api/order/delivery-code`, `/api/record-offer-open`
- `POST /api/account/delete`

Login:
- `POST /api/auth/whatsapp/send-otp`, `/api/auth/whatsapp/verify-otp` (older paths kept as aliases)
- `POST /api/send-email-otp`, `/api/verify-email-otp` (staff)
- `POST /api/worker/verify-staff`

Worker (staff with delivery or packing roles):
- `POST /api/staff/shift`, `/heartbeat`, `/claim-order`, `/release-order`, `/order/packing-item`, `/order/advance`, `/order/reached`, `/order/complete` (doorstep code plus payment record), `/order/report-issue`, `/handover-request`
- `GET /api/staff/summary?date=YYYY-MM-DD`

Admin (each route checks the caller's role permissions):
- `GET /api/admin/me`, `/finance/summary`, `/finance/upi`, `/reports`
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
