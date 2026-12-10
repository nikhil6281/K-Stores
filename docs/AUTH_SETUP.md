# Sign-in setup: Continue with Google only

All three portals have a single sign-in button: **Continue with Google**. There is no password, no emailed code and no phone PIN, so no email provider (Resend) or SMS/WhatsApp provider is needed.

| Portal | Who can get in |
| --- | --- |
| Store `/` | Anyone with a Google account. The first sign-in creates their customer account. |
| Worker `/worker` | The owner, and active staff with the Delivery or Packing role. |
| Admin `/admin` | The owner, and active staff with the Admin, Manager or Cashier role. |

- **Who gets in.** The API decides who is staff (`/api/worker/verify-staff`):
  - It checks `admins/{uid}` (owner) and `staff/{uid}` (active, with a `roleKey`) in the Realtime Database.
  - Anyone else is signed out at once and sees "Unauthorized access".
  - Nothing of a portal is drawn until this check passes, including after a page refresh.
- **Website:** Google opens in a popup. If the browser cannot open popups at all, the page goes to Google and comes back. If a popup blocker stops it, the card says so.
- **Android app:** Google blocks its sign-in page inside app WebViews. The app therefore shows the phone's own Google account picker (`@capacitor-firebase/authentication`), then signs in to Firebase with the Google ID token.
- **Customer profile:**
  - After every sign-in the store calls `/api/account/profile/sync`.
  - It creates `users/{uid}/profile` the first time: the Google name and email, `role: "customer"`, `createdAt`.
  - Later it updates only `email`, `emailVerified`, `loginMethod` and `lastLoginAt`.
  - Addresses, cart, notification choices and orders are never overwritten.
  - Customers type their mobile number in the delivery address, because Google does not give it to us.
- **Delivery code (unchanged):**
  - When the worker taps "Reached", the API makes a 6-digit code, stored encrypted with `OTP_SEAL_KEY`.
  - The customer sees it in the app under Orders → "Show delivery code" and tells it to the worker at the door.
  - The worker types it to complete the delivery.
  - The owner or an admin can re-issue it, or complete the delivery with a written reason (audit-logged).
  - No email, SMS or WhatsApp is sent.
- **Old phone-only accounts** (customers who used phone + PIN or WhatsApp codes) cannot sign in any more. Their data is not deleted. See step 6.
- **Old sign-in endpoints** (phone PIN, WhatsApp codes, email codes) answer `410 LOGIN_CHANGED` with "Sign-in has changed. Please refresh the page (or update the app) and use Continue with Google."

Steps 1–4 are checks and settings you do in the Firebase Console and on your computer. Step 5 is commands; I can run them once you approve.

---

## 1. Firebase Console (project `k-store-ae9dd`)

I checked these settings through the Firebase API while preparing this update.

1. **Authentication → Sign-in method:**
   - **Google:** enabled (already). In its settings, check that the "Public-facing name" reads *Sri Sai Stores* and pick your support email.
   - **Email/Password:** recommended **turn it off** after the deploy. The app no longer uses it.
     - Turning it off stops anyone from creating a password account in your project through the Firebase API.
     - It does not remove any account. Everyone who matters (you and all staff) already signs in with Google.
2. **Authentication → Settings → Authorized domains:**
   - Already lists `srisaistores.in`, `www.srisaistores.in` and `localhost`. Nothing to add.
   - The Android app does not need an entry: it signs in with a Google ID token, not a web popup.
3. **Authentication → Settings → User account linking:** keep **"Link accounts that use the same email"** (one account per email).
4. **Google Cloud Console → APIs & Services → OAuth consent screen** (same project): optional.
   - Set the app name *Sri Sai Stores*, the support email, and the home page, privacy policy and terms links on `srisaistores.in`.
   - This changes what people see in the Google window.

## 2. Android app: native "Continue with Google"

> **Status (9 Dec 2026):** the Android app `com.SriSai.app` is registered in Firebase ("Sri Sai Android"), the upload key's SHA-1 and SHA-256 are added, and `android/app/google-services.json` is in the repository. The **Play App Signing** fingerprints were added after the first upload to internal testing: the classical and post-quantum keys on 9 Dec, and the deployment certificate (SHA-1 `F9:BE:BB:32:…:23:E4`) on 10 Dec after sign-in failed with code 10. `google-services.json` was refreshed.

1. Firebase Console → **Project settings → General → Your apps → Add app → Android**:
   - package name `com.SriSai.app`;
   - nickname *Sri Sai Android*.
2. Add the **SHA-1** fingerprint of every key that signs the app, in the same Android app entry → **Add fingerprint**. Google sign-in fails with "developer error" for any build whose key is missing.
   - **Debug key** (builds from Android Studio):
     ```bash
     keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
     ```
   - **Upload key** (the keystore you sign release bundles with):
     ```bash
     keytool -list -v -keystore /path/to/your-upload-key.jks -alias your-alias
     ```
   - **Play App Signing key:** after you create the app in Play Console, open **Protected with Play → Play Store protection → App signing**, click **Download certificates** and add the SHA-1 and SHA-256 of every certificate in the zip. Copies installed from Play are signed with these keys. The page only shows the classical and post-quantum fingerprints as text, but the phone checks `deployment_cert.der`; without it Google sign-in fails with code 10 (developer error).
3. **Download `google-services.json`** after adding the fingerprints. Put it at `android/app/google-services.json`.
   - The file is not secret and may be committed.
   - **The Android build fails without it**, because the Google sign-in plugin needs the `default_web_client_id` it provides.
   - Download it again whenever you add a fingerprint.
4. Build and open the app:
   ```bash
   npm run build:mobile
   ```
   Then in Android Studio raise `versionCode` and run it on a phone. Log in → Continue with Google should show the phone's account picker.

`android/variables.gradle` already sets `rgcfaIncludeGoogle = true`, and `capacitor.config.ts` configures the plugin. I could not compile the Android app in my environment (no Android SDK), so this first build is yours to check.

## 3. Owner and staff

- **Owner:** your current owner account stays as it is (`admins/{your uid} = true`). It is already a Google account: sign in at `/admin` with the same Google account.
- **Staff:** Admin → **Staff → Add staff**. Enter name, their **Google account email (Gmail)** and role.
  - On their first sign-in at `/worker` (Delivery, Packing) or `/admin` (Admin, Manager, Cashier) with Continue with Google, using that exact email, the invite links to their account.
  - Disabling a staff member blocks them immediately.
  - Staff who already have accounts keep them: all current staff accounts are Google accounts.
- **Database rules:** `database.rules.json` keeps the same uid-based structure:
  - `users/{uid}` is readable and writable only by that user;
  - `admins/{uid}` and `staff/{uid}` with `roleKey` control staff access;
  - all order, money and stock writes go through the API;
  - everything not listed is denied.

## 4. Before the deploy: quick check on your phone and computer

Nothing to do here until after step 5; it is listed so you know what to try:

- On a computer: srisaistores.in → Log in → Continue with Google.
- On a phone browser: the same (Chrome may open Google in a new tab, then return).
- In the Android app: only after step 2 and a new build.

## 5. Deploy (one short window, store closed if possible)

The current live website still shows PIN sign-in. The new API answers those old screens with "Sign-in has changed. Please refresh…". So deploy the API, rules and site together.

1. **Backups**:
   - export the database (Realtime Database → ⋮ → Export JSON);
   - copy the current rules;
   - note the live versions: API `7cb8a126-5f74-45f5-93dc-67ab76f0d7c9`, site `gh-pages` commit `a5e9217`.
2. **API:**
   ```bash
   cd worker && npx wrangler deploy
   ```
3. **Rules:** publish `database.rules.json`, either from the console or:
   ```bash
   npx -y firebase-tools@15 deploy --only database --project k-store-ae9dd
   ```
4. **Website:** build and publish `dist/` to `gh-pages`, as in `docs/DEPLOYMENT.md` step 5. The service worker cache name changes, so installed copies update on their next visit.
5. **Clean-up** (after backups, optional):
   - delete the `customerPins` and `emailOtps` nodes, if present (no longer used);
   - delete the Worker secrets `RESEND_API_KEY` and `EMAIL_FROM`, if present (no longer used):
     ```bash
     cd worker && npx wrangler secret delete RESEND_API_KEY
     ```
   - keep `OTP_SEAL_KEY`: it encrypts delivery codes.
   - turn off Email/Password in the Firebase Console (step 1).
6. **Check on the live site:**
   - sign in to the store with Google, place a Pay on Delivery order and see it in Orders;
   - sign in to `/worker` and `/admin` with your Google account;
   - try a customer Google account on `/admin` and see "Unauthorized access".

**Rollback**
- API: `cd worker && npx wrangler rollback` (back to `7cb8a126…`).
- Site: revert the publish commit on `gh-pages` (back to `a5e9217`).
- Rules: paste the saved rules into the console and publish.
- No data is changed by the deploy itself.
- The rolled-back API also offers staff an emailed code, which needs `RESEND_API_KEY`. So delete that secret only once you are happy with the new version; staff can always use Google.

## 6. Customers who used phone sign-in

Old phone-only accounts cannot sign in any more. When this update was prepared there were 3 of them, with 14 orders between them. Their data stays in the database.

When such a customer contacts the store:

1. Ask them to sign in once on srisaistores.in with Continue with Google.
2. **Confirm it is really them**, for example by calling back the old number.
3. Admin → **Settings → Link an old phone account**:
   - enter the old mobile number → **Find old account**;
   - enter their Google account email and a reason → **Move to new account**.
4. The old addresses, order history, name and phone move into the new account, and the old account is removed. The move is written to the audit log.

The sign-in screen tells these customers what to do: "Used to log in with only your mobile number? Continue with Google, then ask the store to move your old orders and addresses to your Google account."
