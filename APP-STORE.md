# Getting Bedwright into the App Store

Bedwright is a web app, so the iPhone version wraps the same pages in a native shell (Capacitor). The pages are bundled inside the app, and the server functions stay on bedwright.vercel.app.

## What Apple will check, and where Bedwright stands
| Rule | What it means here | Status |
|---|---|---|
| 4.2 Minimum functionality | A wrapped website must do more than the site. | Pages are bundled (work offline), plus the camera, Share sheet saving and direct Wi-Fi printing to OctoPrint/Klipper that a browser blocks. |
| 3.1.1 In-app purchase | Tokens are digital goods used in the app, so the iPhone app must sell them with Apple in-app purchase. | Built: the app buys through RevenueCat (`bedwright_tokens_50`, `_150`, `_400` consumables) and `/api/revenuecat-webhook` adds the tokens. Stripe stays on the website. Apple keeps 15% under the Small Business Program. |
| 3.1.3 / US storefront | Apple's US rules (since the 2025 court ruling) also allow a link to web checkout. | Not used, so the app is approved worldwide on the same build. |
| 5.1.1(v) Account deletion | Apps with sign-up must let people delete the account in the app. | Built: Tokens, Delete account. |
| 4.8 Sign in with Apple | Needed when an app offers Google sign-in, unless it also offers another private option. | Email sign-in link is offered next to Google. Adding Sign in with Apple in Supabase is still a good idea. |
| 5.1.2 Privacy | Privacy policy and accurate privacy labels. | `/privacy/` and `/terms/` pages. Labels: email (account), photos (app functionality), purchases. No tracking. |
| 1.2 / AI content | Generated content must be filtered for abuse. | Tripo's safety checker is on, the Terms forbid harmful uploads and the helper declines harmful asks. Consider adding photo moderation before launch. |

## Steps (on a Mac with Xcode)
1. Apple Developer Program, $99 a year, under your name or business.
2. In the repo: `npm i -D @capacitor/cli` and `npm i @capacitor/core @capacitor/ios @capacitor/app @capacitor/browser @capacitor/camera @revenuecat/purchases-capacitor`, then `npx cap add ios`.
3. `sh scripts/build-ios-web.sh && npx cap sync ios`, then `npx cap open ios`.
4. In Xcode: set the Team, bundle id `app.bedwright.ios`, add the URL type `app.bedwright.ios` (for sign-in), camera and photo library usage text ("Bedwright uses the camera to turn a photo into a 3D model"), and the In-App Purchase capability.
5. App Store Connect: create the app, three consumable products with the ids above, a support URL, the privacy URL `https://bedwright.vercel.app/privacy/` and screenshots (6.7-inch and 6.1-inch).
6. RevenueCat: add the app and products, set its webhook to `https://bedwright.vercel.app/api/revenuecat-webhook` with the same Authorization text as `REVENUECAT_WEBHOOK_AUTH`, and put the RevenueCat iOS key in the app's start-up code (`Purchases.configure`).
7. Archive, upload, test in TestFlight, then submit. Give the reviewer a test account with some tokens.

## Left for Cole
- Apple Developer account and a Mac with Xcode (or a Mac build service).
- App Store Connect products, RevenueCat account, screenshots and the review submission.
- A support email address for the App Store listing and the privacy page.
