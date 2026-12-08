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

Payments are **Pay on Delivery** only: cash, or UPI paid to the store's own UPI ID at the door. The worker records the method and the UPI reference, and the admin checks it. No payment gateway is used.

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

In local mode no WhatsApp or SMS is sent. Read the login code from http://127.0.0.1:8787/__dev/outbox?phone=9XXXXXXXXX (this route exists only in the local dev API, never in the deployed Worker). The seed creates sample products; set a store UPI ID in admin Settings to try UPI payments.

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
