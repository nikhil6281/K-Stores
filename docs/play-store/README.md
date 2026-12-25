# Sri Sai on Google Play: step-by-step guide

Only Google can approve the app. This guide covers everything Google asks for. You need to click through **Play Console** yourself with your own Google account. Never share that account's password with anyone.

Your account is a **personal account created after 13 November 2023**, so Google requires:

1. a **closed test** with **at least 12 testers**,
2. who stay opted in for **14 days in a row**,
3. before you can **apply for production**, which publishes the app to everyone.

See [Google's testing requirement](https://support.google.com/googleplay/android-developer/answer/14151465).

| Item | Value |
| --- | --- |
| App ID (package name) | `com.SriSai.app`. This is permanent after the first upload. |
| First version | `1.0.0` (version code `1`) |
| Target Android | Android 16 (API 36). This meets Google's 31 August 2026 requirement. |
| File to upload | `sri-sai-1.0.0-1.aab` (sent to you in the chat) |
| Upload key | `srisai-upload.jks` plus its password (sent to you in the chat). See "Keep the key safe" below. |

The files for the store listing are in this folder:

- `icon-512.png`
- `feature-graphic-1024x500.png`
- `screenshots/phone-1 … phone-7` (1080×1920)

---

## Step 1: Create the app

Play Console → **Create app**.

- **App name:** `Sri Sai: Grocery Delivery`
- **Default language:** English (India) – en-IN
- **App or game:** App
- **Free or paid:** Free. This cannot be changed to paid later. Groceries are paid at the door, which is allowed: Google Play Billing is only for digital goods.
- Tick both declarations (Developer Program Policies and US export laws) → **Create app**.

## Step 2: Store listing

Grow users → Store presence → **Main store listing**.

- **App name:** `Sri Sai: Grocery Delivery`
- **Short description** (75 of 80 characters):
  `Vegetables, milk & daily groceries delivered in Anantapur. Pay on delivery.`
- **Full description:** copy the block below.

```
Sri Sai is your local grocery shop in Anantapur, now on your phone.

Order fresh vegetables, fruits, milk, curd, rice, atta, oils and daily essentials from Sri Sai and get them delivered to your door. Pay in cash or by UPI when your order arrives – no card or online payment needed.

WHAT YOU CAN DO
• Browse by category, or search in English or Telugu (typing mistakes are understood)
• Choose the pack size you want – 250 g, 500 g, 1 kg and more
• See the MRP, our price and how much you save
• Add delivery instructions and a tip for the delivery partner if you like
• Save your home, work and other addresses
• Track your order live: placed, accepted, packing, packed, out for delivery, delivered
• See who is packing or delivering your order and call them
• Share a delivery code with the delivery partner at your door, so only you can receive the order
• Cancel before packing starts, reorder with one tap, and rate your order
• Turn on order updates to get a notification at every step
• Use the app in English or Telugu

PAY ON DELIVERY
Pay the delivery partner in cash, or scan the Sri Sai store UPI QR code at your door. The app never asks for your card, UPI PIN or bank details.

WHERE WE DELIVER
Anantapur town (PIN codes shown in the app). The delivery time shown in the app is an estimate.

PRIVACY
No ads and no tracking. You sign in with your Google account. You can delete your account at any time in the app (Account → Delete my account).
Privacy policy: https://srisaistores.in/privacy-policy.html

HELP
Call or WhatsApp us from Account → Help & support in the app, or visit https://srisaistores.in/contact-us.html
```

- **App icon:** `icon-512.png`
- **Feature graphic:** `feature-graphic-1024x500.png`
- **Phone screenshots:** upload `screenshots/phone-1` to `phone-7` in order. The screenshots use test data (a sample customer, sample address and sample orders).
- Leave tablet screenshots empty. They are optional for a phone app.
- **App category:** Shopping. **Tags:** Grocery, Food delivery (if offered).
- **Contact details:**
  - email `nickeygonu@gmail.com`
  - phone `+91 79897 92937` (optional; it is shown publicly)
  - website `https://srisaistores.in`

Before you submit, please replace the product photos linked from other shops in Admin → Products (11 of them come from BigBasket, Zepto and Flipkart). Google can reject or remove apps that use other companies' pictures.

**Tablet screenshots** (Play Console asks for them because the app also runs on tablets): `docs/play-store/screenshots/tablet-7/` (1080×1920, for **7-inch**) and `docs/play-store/screenshots/tablet-10/` (1440×2560, for **10-inch**), 6 each.

## Step 3: App content

Policy and programs → **App content**. Answer each section like this.

| Section | Answer |
| --- | --- |
| **Privacy policy** | `https://srisaistores.in/privacy-policy.html` |
| **Sign-in details** (was "App access") | **Yes**, part of the app is restricted. Google's reviewers cannot use their own accounts, so make a separate Gmail account only for them (no 2-step verification). Name: `Customer test account`; enter that Gmail and its password straight into Play Console, never in a chat. In "Any other information", paste the note below this table. Tick "Sign-in details … provide full access". |
| **Ads** | No, my app does not contain ads |
| **Content rating** | Fill in the questionnaire with the answers below the table. Expected result: rated for everyone (3+). |
| **Target audience** | Age **18 and over** only. "Could your store listing unintentionally appeal to children?" → No. |
| **News app** | No |
| **Data safety** | See Step 4 |
| **Government app** | No |
| **Financial features** | "My app doesn't provide any financial features". Orders are paid on delivery; there are no loans, wallets or in-app payments. |
| **Health** | My app does not have any health features |
| **Advertising ID** | No, my app does not use the advertising ID. The app removes it on purpose. |
| **Account deletion** | Yes, users can delete their account in the app. Web link: `https://srisaistores.in/delete-account.html` |
| **Trader status** (if asked) | Tells EU/UK users who is behind the app. Selling groceries as a shop usually means **trader**, which shows your contact details to users in those regions. Answer what is true for you. |

**Note for reviewers** (Sign-in details → "Any other information", 434 of 500 characters):

```
Browsing needs no login. Google sign-in is needed to order and see orders. Tap Account > Log in > Continue with Google, choose "Add another account" if the account above is not on the device, and sign in with it. We are a real grocery shop in Anantapur, India; orders are cash on delivery. To try checkout, type any address with PIN 515001. Please stop before "Place order", or cancel the order from Orders: it reaches our real shop.
```

**Content rating questionnaire.** Email: `nickeygonu@gmail.com`. Category: **All other app types**. Answer No to:

- violence
- fear
- sexuality
- gambling
- bad language
- drugs, tobacco or alcohol (true only if you do not sell tobacco or alcohol in the app)
- user interaction or chat between users
- sharing the user's location with other users
- digital purchases
- web browsing

## Step 4: Data safety form

**Does your app collect or share any of the required user data types?** → Yes.

- Is all data encrypted in transit? → **Yes**
- Account creation methods → tick **OAuth** only. The app signs in with Google and has no password of its own.
- Account deletion link → `https://srisaistores.in/delete-account.html`. Users can also delete the account in the app: Account → Delete my account.
- Can users ask to delete some data without deleting the account? → **Yes**. Saved addresses and "My list" items can be removed in the app, and notifications turned off.
- Additional badges (independent security review) → leave unticked. No such review has been done.

Shared with third parties → **No** for every type. Google Firebase and Cloudflare only process data for the store as service providers, which Google does not count as sharing.

| Data type | Collected | Optional? | Purpose |
| --- | --- | --- | --- |
| Personal info → **Name** | Yes | Required | App functionality, Account management |
| Personal info → **Email address** | Yes | Required | App functionality, Account management |
| Personal info → **Phone number** | Yes | Required (to order) | App functionality |
| Personal info → **Address** | Yes | Required (to order) | App functionality |
| Personal info → **User IDs** | Yes | Required | Account management |
| Location → **Precise location** | Yes | **Optional** (only if you tap "Use my current location") | App functionality |
| Location → **Approximate location** | Yes | **Optional** (same tap) | App functionality |
| Financial info → **Purchase history** | Yes | Required | App functionality |
| App activity → **In-app search history** | Yes | Required (searches with no result, saved without who searched) | Analytics |
| App activity → **Other user-generated content** | Yes | **Optional** (order notes for the delivery partner; order rating comment) | App functionality |
| App activity → **Other actions** | Yes | **Optional** ("My list" items and "Notify me" stock alerts) | App functionality |
| Device or other IDs | Yes | Optional (notification token, only if you turn notifications on) | App functionality |

Answer **Not collected** for everything else: contacts, photos, files, audio, health, messages, web history, crash logs and payment info. The app never asks for card, bank or UPI PIN details.

The phone number and address are typed by the customer, not read from the phone.

## Step 5: First upload (closed test)

1. **Test and release → Testing → Closed testing** → open the default track ("Closed testing – Alpha") or create one.
2. **Countries/regions:** add **India**.
3. **Testers:**
   1. Create an email list, for example "Sri Sai testers".
   2. Add the **Gmail addresses of at least 12 people** (more is safer, in case someone drops out).
   3. Save.
   4. Copy the **opt-in link** shown on that page.
4. **Create new release**:
   1. If asked about **Play App Signing**, choose **"Use a Google-generated key" (recommended)**.
   2. Click **Add from library** and pick the newest bundle already uploaded to internal testing (today: `3 (1.0.2)`, file `sri-sai-1.0.2-3.aab`). Upload a new file only if there is a newer build.
   3. Release name: `1.0.2 (3)`.
   4. Release notes: `First version of the Sri Sai app.`
5. **Next → Save → Review release**. Fix anything Play Console marks red, then **Start rollout to Closed testing**.
6. **Send me the signing fingerprints.** Google signs the copies testers install with its own key, so Google sign-in needs that key's fingerprint added to Firebase.
   - Go to **Protected with Play → Play Store protection → App signing** (older consoles: **Test and release → Setup → App signing**).
   - Click **Download certificates**. The zip holds every key Google signs with: `deployment_cert.der`, `hybrid_classical_cert.der` and `hybrid_pqc_cert.der`.
   - Register the SHA-1 and SHA-256 of **all** of them. `deployment_cert.der` is the one the phone checks; it is not shown as text on the page, so copying only the fingerprints on screen is not enough.
   - Send the zip (or the fingerprints) to me in the chat. They are not secret.
   - I'll add them to Firebase. Until then, "Continue with Google" fails in installs from Play.
7. The first review usually takes a few hours to a few days. When the closed test is live, send testers the message below.

### Message for your 12+ testers (WhatsApp)

```
Namaste! Sri Sai's new app is almost ready for Google Play, and Google needs 12 people to test it for 14 days. Please help:
1. Open this link on your Android phone, signed in with the Gmail I added: <OPT-IN LINK>
2. Tap "Become a tester", then "Download it on Google Play" and install "Sri Sai".
3. Keep the app installed for 14 days and open it every few days – browse, add to cart, check your orders.
4. Tell me if anything looks wrong.
Thank you!
```

**During the 14 days:**

- Testers must stay opted in and keep the app installed.
- Ask them to open it a few times; Google looks at engagement.
- Note any feedback. When applying for production, Google asks what you learned from the test.

## Step 6: Apply for production (after 14 days)

Full step-by-step guide with draft answers for Google's form: [PRODUCTION_ACCESS.md](PRODUCTION_ACCESS.md).

1. Play Console → **Dashboard → Apply for production** (it unlocks after 14 days with 12+ testers).
2. Answer the questions honestly: how you recruited testers, what feedback you got, what you changed, and why the app is ready.
3. After Google approves (usually up to 7 days), go to **Test and release → Production → Create new release**.
4. Add the latest bundle. If nothing changed since the test, use the closed-test bundle from the library. Otherwise I'll build a new one with the next version code (`4` after `1.0.2 (3)`); Play refuses a version code it has seen before.
5. Countries: **India** → **Review → Start rollout to Production**.

## Keep the key safe

- `srisai-upload.jks` and its password let you upload updates.
- Save both in **two places**, for example Google Drive and a pen drive, and write the password on paper.
- Never put them in the GitHub repository; it is public.
- If they are ever lost, Play Console → App signing → **Request upload key reset** lets Google accept a new key. This takes a few days.

## Every update later

1. I raise `versionCode` in `android/app/build.gradle` (1 → 2 → 3 …) and `versionName`.
2. I run `npm run build:mobile`, then `cd android && ./gradlew bundleRelease`, with `android/keystore.properties` pointing at the key.
3. You upload the new `.aab` to the same track.

Changes to the website, the API and the database go live for app users without a new upload. The app's own screens are inside the `.aab`, so changes to screens need a new upload.
