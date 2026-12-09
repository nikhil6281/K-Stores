# Sign-in setup: Google, email & password, email codes

Phone + PIN sign-in is removed from all three portals. Everyone now signs in with Firebase Authentication:

| Portal | Continue with Google | Email & password | Email code (6 digits) | Create account |
| --- | --- | --- | --- | --- |
| Store `/` | Yes | Yes, with "Forgot password?" | Yes | Yes |
| Worker `/worker` | Yes | Yes, with "Forgot password?" | Yes, staff emails only | No |
| Admin `/admin` | Yes | Yes, with "Forgot password?" | Yes, staff emails only | No |

- **Who gets in.** The API decides who is staff (`/api/worker/verify-staff`):
  - `/worker` accepts the owner and the Delivery and Packing roles.
  - `/admin` accepts the owner and the Admin, Manager and Cashier roles.
  - Anyone else is signed out at once and sees "Unauthorized access".
  - Nothing of a portal is drawn until this check passes, including after a page refresh.
- **Email codes.**
  - A code lasts 5 minutes. A new code can be requested after 60 seconds.
  - 5 wrong tries throw the code away. At most 5 codes per email per hour.
  - Codes are stored only as salted hashes and work once.
  - On the staff portals, a code is emailed only to staff addresses, but the screen says the same thing either way.
- **One account per email.**
  - Google, password and email-code sign-ins with the same email reach the same account, with the same orders and addresses.
  - If someone created a password account with another person's email and never verified it, the real owner's first email-code sign-in removes that password and signs the other person out.
- **Customer profile.**
  - After every sign-in the store calls `/api/account/profile/sync`.
  - It creates `users/{uid}/profile` the first time: name, email, `role: "customer"`, `createdAt`.
  - Later it updates only `email`, `emailVerified`, `loginMethod` and `lastLoginAt`.
  - Addresses, cart, notification choices and orders are never overwritten.
- **Old phone-only accounts** (customers who used phone + PIN or WhatsApp codes) cannot sign in any more. Their data is not deleted. See step 6.

Steps 1–3 are done by you in the Firebase, Resend and DNS consoles. Steps 4–5 are commands; I can run them once you approve.

---

## 1. Firebase Console (project `k-store-ae9dd`)

I checked these settings through the Firebase API while preparing this update. They are already correct; just confirm them.

1. **Authentication → Sign-in method:**
   - **Email/Password:** enabled. Leave "Email link (passwordless sign-in)" **off**: the 6-digit codes come from our API, not Firebase.
   - **Google:** enabled. In its settings, check that the "Public-facing name" reads *Sri Sai Stores* and pick your support email.
2. **Authentication → Settings → Authorized domains:**
   - Already lists `srisaistores.in`, `www.srisaistores.in` and `localhost`. Nothing to add.
   - The Android app does not need an entry: it signs in with a Google ID token, not a web popup.
3. **Authentication → Settings → User account linking:** keep **"Link accounts that use the same email"** (one account per email). The app relies on it.
4. **Authentication → Settings → User actions:** keep **Email enumeration protection** on.
   - With it on, a wrong email and a wrong password show the same message. The app says: "Email or password is incorrect…".
5. **Recommended: Authentication → Settings → Password policy.**
   - Require at least **8 characters**, with enforcement on.
   - The app already asks for 8 at sign-up. The policy also covers the "Forgot password" page that Firebase hosts.
6. **Optional: Authentication → Templates.**
   - Set the sender name to *Sri Sai Stores* on "Password reset" and "Email address verification".
   - These emails come from Firebase (`noreply@k-store-ae9dd.firebaseapp.com`), not from Resend.

## 2. Resend: let sign-in codes reach every customer

**Why:** the API sends email codes through Resend. Without a verified domain, Resend's shared sender only delivers to the Resend account owner's own inbox. Customers would see "We could not send the email right now…".

Google and email & password sign-in work without this step.

1. Sign in at resend.com → **Domains → Add domain** → enter `srisaistores.in`. Pick a region near India from the list Resend offers.
2. Resend shows DNS records, usually:
   - an MX and a TXT (SPF) record on the `send` subdomain;
   - a TXT (DKIM) record named `resend._domainkey`.
3. Open the DNS settings wherever `srisaistores.in` is managed (your domain registrar or DNS host). Add each record **exactly** as Resend shows it: type, name and value.
   - **Do not change** the existing records that point the site to GitHub Pages.
   - Optional but recommended: a TXT record `_dmarc` with value `v=DMARC1; p=none;`.
4. Back in Resend, click **Verify DNS records**. It can take from a few minutes to a few hours.
5. When the domain shows **Verified**, tell me. I will set the sender on the API:
   ```bash
   cd worker && npx wrangler secret put EMAIL_FROM
   ```
   Value: `Sri Sai Stores <no-reply@srisaistores.in>`. `RESEND_API_KEY` is already set.
6. Test: on srisaistores.in, open Log in → **Email OTP**, and send a code to an email that is not your Resend account's. Check the inbox and the spam folder.

## 3. Android app: native "Continue with Google"

Google blocks its sign-in page inside app WebViews, so the Android app uses the phone's own Google account picker (`@capacitor-firebase/authentication`). The website is unchanged.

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
   - **Play App Signing key:** after you create the app in Play Console, open **Test and release → Setup → App signing** and copy the SHA-1 of the *App signing key certificate*. Copies installed from Play are signed with this key.
3. **Download `google-services.json`** after adding the fingerprints. Put it at `android/app/google-services.json`.
   - The file is not secret and may be committed.
   - **The Android build fails without it**, because the Google sign-in plugin needs the `default_web_client_id` it provides.
4. Build and open the app:
   ```bash
   npm run build:mobile
   ```
   Then in Android Studio raise `versionCode` and run it on a phone. Log in → Continue with Google should show the phone's account picker.

`android/variables.gradle` already sets `rgcfaIncludeGoogle = true`, and `capacitor.config.ts` configures the plugin. I could not compile the Android app in my environment (no Android SDK), so this first build is yours to check.

## 4. Staff and owner records

- **Owner:** your current owner account stays as it is (`admins/{your uid} = true`).
  - Sign in at `/admin` with the same Google account or email you use today.
  - To add a password, tap "Forgot password?" on the sign-in screen.
- **Staff:** Admin → **Staff → Add staff**. Enter name, **email** and role.
  - On their first sign-in at `/worker` (Delivery, Packing) or `/admin` (Admin, Manager, Cashier), with Google or an email code using that exact email, the invite links to their account.
  - They can then set a password with "Forgot password?".
  - Disabling a staff member blocks them immediately.
- **Database rules:** `database.rules.json` keeps the same uid-based structure:
  - `users/{uid}` is readable and writable only by that user;
  - `admins/{uid}` and `staff/{uid}` with `roleKey` control staff access;
  - all order, money and stock writes go through the API.
  - The only change is that the `customerPins` block is removed.

## 5. Deploy (one short window, store closed if possible)

The old website calls the old PIN endpoints, which the new API answers with "Sign-in has changed. Please refresh…". So deploy the API, rules and site together.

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
5. **Clean-up:**
   - back up, then delete the `customerPins` node (one record, no longer used);
   - keep `OTP_SEAL_KEY`: it still encrypts delivery codes and now also protects email-code hashes.
6. **Check on the live site:**
   - create a customer with email & password, place a Pay on Delivery order and see it in Orders;
   - sign in with an email code (after step 2 of this guide);
   - sign in to `/worker` and `/admin` with your staff accounts;
   - try a customer account on `/admin` and see "Unauthorized access".

**Rollback**
- API: `cd worker && npx wrangler rollback` (back to `7cb8a126…`).
- Site: revert the publish commit on `gh-pages` (back to `a5e9217`).
- Rules: paste the saved rules into the console and publish.
- No data is changed by the deploy itself.

## 6. Customers who used phone sign-in

Old phone-only accounts cannot sign in any more. When this update was prepared there were 3 of them, with 14 orders between them. Their data stays in the database.

When such a customer contacts the store:

1. Ask them to sign in once on srisaistores.in with their email (Google, password or email code).
2. **Confirm it is really them**, for example by calling back the old number.
3. Admin → **Settings → Link an old phone account**:
   - enter the old mobile number → **Find old account**;
   - enter their new sign-in email and a reason → **Move to new account**.
4. The old addresses, order history, name and phone move into the new account, and the old account is removed. The move is written to the audit log.

The sign-in screen tells these customers what to do: "Used to log in with only your mobile number? Log in with your email, then ask the store to move your old orders and addresses to it."
