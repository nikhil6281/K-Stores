# Sri Sai — online grocery store, Anantapur

Three web apps, an API and an Android wrapper:

| Part | Where | URL |
|---|---|---|
| Customer store | `index.html`, `app/customer/` | https://srisaistores.in |
| Worker portal (packing, delivery, cash) | `worker.html`, `app/worker/` | https://srisaistores.in/worker |
| Admin portal (owner, admin, manager, cashier) | `admin.html`, `app/admin/` | https://srisaistores.in/admin |
| API (Cloudflare Worker) | `worker/` | see `worker/README.md` |
| Database rules (Firebase Realtime Database) | `database.rules.json` | |
| Offer notifications (Cloud Functions) | `functions/` | |
| Android app (Capacitor) | `android/`, `capacitor.config.ts` | |
| Policy pages | `*-policy.html`, `terms.html`, `delete-account.html`, `contact-us.html`, `about-us.html` | |

Payments are **Pay on Delivery** only: cash (the worker app shows the change to give back), or UPI to the owner's UPI ID by a QR with the amount filled in. The owner checks UPI payments in the bank app. No payment gateway is used.

## Develop locally

Requires Node 20+ and Java 17+ (for the Firebase emulators).

Run each of these in its own terminal:

```bash
npm install
```
```bash
npm run emulators
```
```bash
npm run dev:api
```
```bash
npm run dev:seed
```
```bash
npm run dev
```

Then open http://127.0.0.1:5173/?emu=1. Add `?emu=1` to the worker and admin URLs too.

Sign in with an email and password, an email code or Google (the Auth emulator shows a test account picker). Email sign-in codes appear at http://127.0.0.1:8787/__dev/outbox?phone=name@example.com (this route exists only in the local dev API, never in the deployed Worker). Firebase setup, Resend and Android steps for going live are in `docs/AUTH_SETUP.md`. The seed creates sample products; set a store UPI ID in admin Settings to try UPI payments.

## Test

API and security-rules tests (start and stop the emulators by themselves):

```bash
npm test
```

Browser tests (needs the emulators, `dev:api` and `dev` running):

```bash
npm run test:e2e
```

## Release

See `docs/DEPLOYMENT.md` (deployment, rollback, environment variables, data migration), `docs/PLAY_STORE.md` (Google Play checklist) and `docs/RELEASE_REPORT.md` (audit, test results, open risks and owner decisions).
