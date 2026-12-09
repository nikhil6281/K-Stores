# Sri Sai — Deployment, rollback and configuration

> **Sign-in update (Google, email & password, email codes):** follow `docs/AUTH_SETUP.md` for the Firebase, Resend and Android steps, deploy order and rollback. The steps below are the general deployment reference.

This release changes the API, the database security rules, the three web apps (customer, worker, admin) and the Cloud Functions. **Nothing here deletes or rewrites existing data.** Deploy in the order below. Each step can be rolled back on its own.

## 0. Before you start (backups)

1. **Database export.** Firebase console → Realtime Database → ⋮ → *Export JSON*. Keep the file somewhere private. It contains customer data.
2. **Current rules.** Firebase console → Realtime Database → Rules. Copy the current rules into a private file (the console also keeps a rules history).
3. **Current API version.** Run `npx wrangler deployments list` in `worker/` and note the current version id.
4. **Current website.** The live site is the `gh-pages` branch. Note its latest commit id: `git ls-remote origin gh-pages`.

## 1. Configure the API secrets

See `worker/README.md` → *Secrets*. New in this release:

- `OTP_SEAL_KEY` (required, a long random string; encrypts delivery codes and protects email-code hashes)
- `RESEND_API_KEY` and `EMAIL_FROM` (email sign-in codes; `EMAIL_FROM` needs a domain verified in Resend)
- `FIREBASE_PROJECT_NUMBER` (only if App Check is enforced)

No longer used, delete after the new API is live: `WHATSAPP_ACCESS_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `REVIEWER_PHONE`, `REVIEWER_OTP`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `OTP_TEST_MODE`, `FIREBASE_DATABASE_AUTH` (any that exist). The database nodes `whatsappOtps` and `orderConfirmationOtps` can be deleted too.

## 2. Deploy the API first

```bash
cd worker && npm install && npx wrangler deploy
```

The new API still accepts the old login paths. The old website's online-payment button stops working as soon as the API is replaced, because the Razorpay endpoints are removed. Do steps 2–5 together in one short window, preferably when the store is closed.

Rollback:

```bash
cd worker && npx wrangler rollback
```

## 3. Deploy the database rules

Deploy right after step 2. The new rules make orders, payments, stock and finance records writable **only by the API**.

```bash
npx -y firebase-tools@15 deploy --only database --project k-store-ae9dd
```

Rollback: paste the rules saved in step 0 into the console and click *Publish*.

## 4. Set the store settings (admin portal → Settings)

Sign in to `/admin` as the owner and set:

- **Your UPI ID** (Settings → "UPI for customer payments"). Required. When the customer pays by UPI, the worker shows a QR for this UPI ID with the order amount already filled in, so UPI money comes straight to you. Use your own (owner) or shop UPI ID, never a worker's. Until it is set, workers can only take cash.
- Delivery fee, free-delivery threshold, minimum order, delivery PIN codes, store open/closed, announcement.

Then open **Staff** and check every existing worker's role. Workers who were added before this release and have no role are treated as **Delivery**. Give Admin, Manager or Cashier roles explicitly.

## 5. Deploy the website (customer, worker and admin)

GitHub Pages serves the **`gh-pages` branch** (Settings → Pages → "Deploy from a branch"). The "Deploy K-Stores to GitHub Pages" workflow on `main` builds fine, but its deploy step fails while Pages is set to a branch. Either switch Pages to "GitHub Actions" (then every push to `main` publishes), or publish by hand:

```bash
npm ci && npm run build
```
```bash
git worktree add ../ghp origin/gh-pages
```
```bash
cd ../ghp && git rm -rq . && cp -a ../K-Stores/dist/. . && git add -A && git commit -m "Publish site" && git push origin HEAD:gh-pages
```

`gh-pages` must contain the **built** files from `dist/`, not the source. The service worker version is `sri-sai-v31`, so installed copies update on their next visit.

Rollback: revert the publish commit on `gh-pages` (`git revert <commit>` in the worktree, then push). The last source-based site is commit `801c781`.

## 6. Deploy Cloud Functions

The functions now only send offers, and only to customers who turned on **Offers & reminders**. Order-status notifications come from the API, so the old status trigger is removed, and so are the email-code functions (which had a fixed reviewer code).

```bash
cd functions && npm install && cd .. && npx -y firebase-tools@15 deploy --only functions --project k-store-ae9dd
```

When asked whether to delete `onOrderStatusChanged`, `sendEmailOtp` and `verifyEmailOtp`, answer **yes**.

## 7. Android app

Rebuild the app so it contains the new web code:

```bash
npm run build:mobile
```

Then open `android/` in Android Studio, raise `versionCode`, and build a signed bundle. See `docs/PLAY_STORE.md`.

## 8. Smoke test on production

1. Customer: sign in (email & password, email code or Google), add 2 items, place a Pay on Delivery order, see it in *Orders*.
2. Worker: go on shift, claim the order, tick the packing list, mark packed and out for delivery, mark reached.
3. Customer: open the order and read the delivery code.
4. Worker: choose UPI, show the QR (pay a small test amount yourself or cancel instead), tick "Payment successful", enter the delivery code and complete. Also try Cash: enter ₹100 given and check the change shown.
5. Admin: Finance → UPI checks → verify; Workers & cash → confirm the handover.
6. Admin: Reports → download today's orders and check that it opens.

---

## Environment variables

**API (Cloudflare Worker).** Listed in `worker/README.md`.

**Web apps** (`config.js` and `public/config.js`, both public by design):

- `firebase` (web config)
- `apiBaseUrl`
- `fcmVapidKey`
- `appCheckSiteKey` (empty until App Check is set up)
- store name, phone and city

No secrets are kept in these files.

**Cloud Functions.** No custom variables. They use the default service account.

**Local development only:**
- `ALLOW_DEV_ORIGINS=true` (dev API)
- `?emu=1` in the browser (emulator mode)

Never set either in production.

## Data migration notes

- **No destructive migration.** Customer uids are unchanged (`usr_p_` + hash of the phone number), so accounts, addresses, carts and order history carry over.
- Old orders keep all their fields, including historical Razorpay payment ids and refund records. Nothing is rewritten; they stay in the database and in your JSON export. The new admin portal shows their status and totals but not the Razorpay ids, so use the Razorpay dashboard for those.
- **The collection ledger starts at go-live.** Orders delivered before this release have no ledger entries, so they are not included in worker cash balances. Old `cashReconciliations` records are kept but not used in the new totals.
- **Existing staff.** Staff without a `roleKey` get the Delivery role. Owners are still the uids in `admins/`.
- **Old online orders** still in `payment_pending` are not shown to workers. They are left untouched. Check the Razorpay dashboard for any of them that was paid.
