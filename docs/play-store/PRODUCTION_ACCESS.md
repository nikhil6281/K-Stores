# Getting Sri Sai onto the Play Store (production)

Status on 25 Dec 2026: the closed test is complete (12+ testers for 14+ days) and
**Apply for production** is open in Play Console. Two jobs are left for you, each about 15 minutes.
The rest is waiting for Google.

| Step | Who | Time |
|---|---|---|
| 1. Check a few things in Play Console | You | 5 min |
| 2. Apply for production (the form below) | You | 15–20 min |
| 3. Google reviews the application | Google | usually up to 7 days, sometimes longer |
| 4. Create the production release | You | 10 min |
| 5. Google reviews the release | Google | usually hours to a few days |
| 6. App is public on the Play Store | — | — |

Google decides at steps 3 and 5. Nothing here guarantees approval.

---

## Step 1: Quick checks before you apply

1. **Keep the closed test running.** Don't remove testers or stop the test until production is live.
2. **Quality → Android vitals:** look at crashes and "ANRs" (app not responding). Checked on
   25 Dec: no crashes and no ANRs in the last 28 days. Most other numbers say "Data unavailable",
   which is normal with this few users.
   **Engagement:** Vitals → Core value showed DAU/MAU 20%: after the first two days only about
   0–3 testers opened the app each day. Google looks at engagement, so ask testers to use the app
   for a few days before you apply (open it, search, add to cart, place an order if they need
   groceries).
3. **Policy and programs → Policy status** (or the Inbox): there should be no warnings.
4. **Think about your real feedback.** Write down what testers actually told you (WhatsApp, calls,
   in person, Play's private feedback). You'll use it in questions 3 and 7.

## Step 2: Apply for production

Dashboard → **Apply for production**. The form has 3 parts. Answer honestly; Google can refuse
answers that are vague or that don't match what it saw in the test.

The drafts below use facts from the project. **Change everything in [square brackets]** to what is
true for you, and delete any point that isn't true. If a box has a character limit, shorten.

### Part 1: About your closed test

**1. How easy was it to recruit testers for your app?**
Pick the option that is true for you.

**2. Describe the engagement you received from testers during your closed test.**

> Our testers are [family, friends and regular customers of our grocery shop] in Anantapur.
> 12 testers joined the closed test and stayed opted in for the full 14 days, and the app was
> installed on about 20 devices. [Describe honestly how often they used it, for example: most
> testers used it a lot in the first days and then when they needed groceries.] Testers browsed the catalogue in English and Telugu, searched for
> products, chose pack sizes, added items to the cart, [placed real orders paid in cash or by UPI on
> delivery,] tracked orders live and turned on order notifications. They also tried Google sign-in,
> saved addresses, log out and account deletion. We kept in touch with them on WhatsApp and by
> phone during the test.

**3. Provide a summary of the feedback that you received from testers. Include how you collected the feedback.**

> We collected feedback on WhatsApp, by phone and in person[, and through Google Play's private
> feedback]. Together with our own testing on real phones, the main points were:
> (1) Google sign-in did not work on some phones. (2) Log out, Delete account and turning on
> notifications could freeze the app. (3) Product pictures were not clear enough. (4) More product
> categories were needed, with Telugu names. [Add 1–2 more real comments from your testers, for
> example about delivery, prices or ease of use.]

### Part 2: About your app

**4. Who is the intended audience of your app?**

> Adults (18+) in Anantapur town who buy daily groceries from Sri Sai, our local grocery shop:
> families, working people and older customers who want to order from home. The app works in
> English and Telugu, and it delivers only inside the PIN codes the shop serves.

**5. Describe how your app provides value to users.**

> Customers can see what our shop has in stock and its prices, order vegetables, milk, rice, oil
> and other daily essentials from home, and get them delivered by our own staff. They pay in cash
> or by UPI when the order arrives, so no card or online payment is needed. They can follow the
> order live from packing to delivery, call the person delivering it, and share a delivery code at
> the door so only they can receive it. Search understands English, Telugu and typing mistakes.

**6. How many installs do you expect your app to have in your first year?**
Choose the lowest range (**0 – 10K**). The app is for one local shop.

### Part 3: Your production readiness

**7. What changes did you make to your app based on what you learned during your closed test?**

> - Google sign-in: switched to the standard Google sign-in screen and show a clear message if
>   sign-in fails (version 1.0.1).
> - Fixed Log out, Delete account and notifications freezing the app (version 1.0.2).
> - Replaced unclear product pictures with real product photos on a white background, and added a
>   tool for the shop to take clean product photos.
> - Added 8 new product categories and Telugu names for all categories.
> [- Add any other change you made after tester feedback, such as prices or delivery areas.]

**8. How did you decide that your app is ready for production?**

> 12 testers used the app on their own phones for more than 14 days[ and placed real orders]. The
> problems found during testing are fixed, and the main steps work on the phones we tested:
> browsing, search, cart, Google sign-in, checkout with cash or UPI on delivery, live tracking,
> the delivery code and account deletion. Android vitals in Play Console shows no crashes and no
> "app not responding" errors in the last 28 days. Our privacy
> policy, account deletion page and Data safety form are complete, and the shop's staff handle
> orders through the admin and delivery tools.

Press **Submit**. Google emails you with the result.

**If Google refuses:** the email says why. Usually it asks for a longer test or more engaged
testers. Keep the test running, get testers to use the app more, and apply again when Play Console
allows it.

## Step 3: Wait for Google

Usually up to 7 days. Keep testers opted in meanwhile.

## Step 4: Create the production release (after the approval email)

You don't upload a new file: you reuse version **1.0.2 (3)**, the one your testers have.

1. Play Console → **Test and release → Production**.
2. **Countries / regions** tab → **Add countries / regions** → tick **India** → **Add** → save.
3. **Releases** tab → **Create new release**.
4. **App bundles** → **Add from library** → choose **3 (1.0.2)** → **Add to release**.
5. **Release name:** leave the automatic name.
6. **Release notes:** type this between the language tags that are already there:
   `First release of Sri Sai: order groceries from Sri Sai, Anantapur, in English or Telugu. Pay in cash or by UPI on delivery and track your order live.`
7. **Next.** Warnings (such as the "DEX code optimisation" one) don't stop you; errors do. If there
   is an error, send me a screenshot.
8. **Save**, then go to **Publishing overview** → **Send changes for review** → confirm.

## Step 5: Wait for the release review

Usually a few hours to a few days. If **Managed publishing** is on (Publishing overview), you must
press **Publish** after approval; if it's off, the app goes live by itself.

## Step 6: After it's live

- The direct link works first: https://play.google.com/store/apps/details?id=com.SriSai.app
  Search on the Play Store can take a few hours or more to show it.
- Share the link with customers.
- Check **Quality → Android vitals** and **Ratings and reviews** every week, and reply to reviews.
- Testers keep the app and get updates like everyone else.
- Every later app update must be signed with `srisai-upload.jks` and use the next version code
  (`4`).
