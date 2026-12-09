# Sri Sai — Google Play readiness checklist

**Step-by-step Play Console guide with every answer: [`docs/play-store/README.md`](play-store/README.md).**

This is a checklist, not an approval. Only Google can approve the app, and the owner has to submit the Play Console forms personally. Items marked **Owner** need a decision or information that only the owner has.

## 1. Target API level

- The app targets **API 36 (Android 16)**: `android/variables.gradle` has `targetSdkVersion = 36` and `compileSdkVersion = 36`, with `minSdkVersion = 24`.
- Google Play now requires new apps and app updates to target API 36 or higher. Existing apps must target at least API 35 to stay available to new users on newer devices.
- Check the current deadline in Play Console before each release. Third-party sources disagree on whether an extension applies.
- Before every upload, raise `versionCode` in `android/app/build.gradle`. It is currently `1`.

## 2. Account deletion

Play requires account deletion both inside the app and through a web link.

- **In-app.** Account → Delete my account → type `DELETE`. This calls `/api/account/delete`, which:
  - deletes the profile, addresses, cart, notification tokens and preferences, and the sign-in record;
  - keeps order records needed for accounts and tax, marked as belonging to a deleted account.
- **Web link** for the Data safety form: `https://srisaistores.in/delete-account.html`.
  - It explains how to delete in the app.
  - For people without the app, it prepares a WhatsApp or email request to the store.
  - It lists what is deleted and what is kept.
- **Owner:** requests that arrive by WhatsApp or email must be handled by hand. In the admin portal there is no "delete customer" button. Handle them within the time stated on the page, or change the page.

## 3. Data safety form (suggested answers — Owner to confirm)

| Data type | Collected | Why | Optional? |
|---|---|---|---|
| Name | Yes | App functionality (delivery) | Required to order |
| Phone number | Yes | Order updates, delivery contact | Required to order |
| Email address | Yes | Account login (Continue with Google), account management | Required |
| Physical address | Yes | Delivery | Required to order |
| Precise location | Only when the customer taps "Use my location" on an address | Delivery | Optional. Kept with the saved address until the customer deletes it; removed from orders 30 days after delivery and when the account is deleted |
| Purchase history | Yes | App functionality, accounts | Required |
| User IDs | Firebase account id | Account management | Required |
| Device or other IDs | Push notification token | Order notifications, opt-in offers | Optional |
| Search history | Searches with no results, stored without the user id | Improve the catalogue | Not linked to the user |

Use these answers for the rest of the form:

- **Shared with third parties:** No. No SMS or WhatsApp provider is used. Firebase (Google) and Cloudflare process data on the store's behalf as service providers, which Play counts as not "sharing".
- **Payment information:** Not collected. Payment happens at the door. The app stores only the amount, the method (cash or UPI), the cash given and change returned, and a UPI transaction reference if the worker enters one.
- **Encrypted in transit:** Yes (HTTPS).
- **Users can request deletion:** Yes, with the link from section 2.
- **Analytics or advertising SDKs:** None in the web code.

**Owner:** check the Android project for any SDKs added outside this repository before you submit.

## 4. Store listing and policies

- **Privacy policy:** `https://srisaistores.in/privacy-policy.html`, also linked from the app's Account screen.
- **Contact:** the email and phone in the listing must match `contact-us.html`.
  - Support and grievance email on the site: `nickeygonu@gmail.com`, shown alongside the older `@srisai.in` addresses. Use `nickeygonu@gmail.com` as the Play Console contact email.
- **Reviewer access.** The store can be browsed without signing in. Ordering needs Continue with Google, and any Google account works; a new account is created on first sign-in. In Play Console → App access, say so (for example: "Tap Log in → Continue with Google and pick any Google account"). If Play asks for a login anyway, create a separate Google account for reviewers and give its details only in that form. Delete reviewer test orders afterwards.
- **Google sign-in in the app** needs the Play App Signing SHA-1 in Firebase before release; see `docs/AUTH_SETUP.md` step 2.
- **Financial features declaration:** answer that the app has no in-app payments. Orders are paid on delivery. There is no wallet, credit or loan.
- **Content rating, target audience (not children) and news app (no):** Owner fills these in.

## 5. Digital Asset Links

- `public/.well-known/assetlinks.json` names the package `in.rastore.app`, but the app id is `com.SriSai.app` (`capacitor.config.ts`).
- The current Android app has no verified App Links, so this does not break anything today.
- **Owner**, if you add App Links later:
  1. Change `package_name` to `com.SriSai.app`.
  2. Replace the fingerprint with the **App signing key** SHA-256 from Play Console → Setup → App integrity.

## 6. Permissions

- `INTERNET`, `ACCESS_NETWORK_STATE`: load products and place orders.
- `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`: asked only when the customer taps "Use my location" on an address (foreground only, never in the background).
- `POST_NOTIFICATIONS`: asked only when the customer turns on order updates (Android 13+). The app uses Firebase Cloud Messaging through `@capacitor-firebase/messaging`; the web service worker is not used inside the app.
- `com.google.android.gms.permission.AD_ID` is removed in the manifest (`tools:node="remove"`), so the Advertising ID answer is "No".
- Added by libraries: `VIBRATE`, `WAKE_LOCK`, `c2dm.RECEIVE` (FCM).

## 7. Before submitting

- [ ] Production smoke test from `docs/DEPLOYMENT.md` passes.
- [ ] Merchant UPI ID set in admin Settings.
- [ ] Reviewer phone and code set and tested.
- [ ] `versionCode` raised and a signed bundle built.
- [ ] Data safety, App access, Content rating and Financial features forms done.
- [ ] Old Razorpay webhook disabled and the old Razorpay keys removed from the API.
