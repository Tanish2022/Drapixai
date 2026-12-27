# Merchant onboarding simplification — 16 October 2026

The new `/onboarding` entry point gives brands one current task across three stages: add one product, complete a private preview, then verify and install on their store. Password signup and ordinary sign-in default to this flow; explicit safe return paths, including Shopify installation handoffs, remain intact.

## Changes

- Signup asks for brand name, email and password. The optional phone field remains in account settings. Email verification has its own screen with code autofill, resend and a way to correct account details. Terms acceptance and server verification remain required.
- Enter the product name and store ID or SKU, choose the garment and product types, then upload one photo. Keep the page open for up to a minute. When the photo is approved, Onboarding matches it to that SKU automatically. If it takes longer, refresh progress and check the match.
- For [Shopify setup](shopify-launch.md#from-shopify-to-storefront-try-on), install the app and confirm the store. Tops, Bottoms and Full Body / One-Pieces sync automatically. Shopify bottoms and one-pieces remain catalog only. Sarees, dupattas, shawls and other draped or multi-wrap items are skipped.
- With preparation available and no tops ready, setup checks up to five queued tops and caches the prepared photos for reuse. Confirm each match and approve the preview before publishing the draft theme. Syncing and caching use no try-on credits. A successful shopper try-on counts once delivery is confirmed.
- Choose Tops, Bottoms or Full Body / One-Pieces. Not supported in this version: Sarees, dupattas, shawls, and other draped or multi-wrap garments (as well as complex multi-layer outfits and outerwear).
- A catalog entry alone cannot start a try-on. Only approved tops and individually approved private-beta bottoms can be prepared for previews. One-piece previews are still in development. If a photo is saved as catalog only, upload it again when preparation opens.
- Preparation, a confirmed match, completed previews for a prepared product, store ownership, recorded result approval, warning-free examples and quota determine the next action. Browser storage cannot mark setup complete. This is setup guidance, not a public-launch certificate or proof that a storefront widget is installed.
- Progress is loaded from the account. Failed loading has a retry action; known garment rejection codes explain how to fix the photo. Preparation failure does not erase saved catalog details.
- Technical setup and bulk management remain accessible through the full workspace. Direct links resolve after authenticated panels load.
- Settings now uses the session endpoint's `{ ok: true }` response instead of expecting a browser-visible API key. Permanent credentials remain in the existing server session/proxy flow.
- The new route has the same signed-session protection, CSP and no-index headers as the other private workspace routes.

## Verification and limits

- Node 22 onboarding state tests cover pending/rejected photos, missing caches, missing mappings, preview eligibility, unrelated/failed/missing previews, ownership, result review, allowance and safe error messages. These checks run in CI.
- TypeScript and the production web build pass; existing launch-readiness contract tests pass.
- Browser checks use the production frontend with an isolated loopback mock API and synthetic accounts/images. They cover authentication redirect, product save, automatic single-photo matching, manual bulk confirmation, progress after reload, preview and installation stages, unavailable-service recovery, Settings access and mobile rendering. These fixtures are not real preparation, approval or quality evidence.
- Real email delivery, live staging, merchant usability sessions, actual garment preparation, GPU try-on quality and storefront installation still need integration evidence. This work does not close those launch gates.
- No inference model, Standard quality setting, realism threshold, concurrency limit or backend approval rule was changed.
