# DrapixAI Brand Launch Package

This is the non-GPU launch pack for introducing DrapixAI try-on to fashion brands.

## Brand-Facing Assets

- Demo video: show one real product page, upload person photo, generate result, and review the final try-on image.
- Before/after examples: include original person image, original garment image, final result, quality score, and latency.
- Integration docs: point developers to `drapixai_ai/docs/garment_api.md` and `drapixai_ai/docs/sdk_react.md`.
- Refer merchants to `/pricing` for current plan details. Explain separately which products can be saved and which can be tried on.
- Onboarding checklist: use the checklist below before giving a brand live SDK access.
- Supported garments list: use the catalog and preview rules below.

## Onboarding Checklist

1. Brand account created and plan selected.
2. Production domain saved and API key domain locked.
3. **Shopify** — [Install the app and confirm your store](shopify-launch.md#from-shopify-to-storefront-try-on). All three eligible families sync. Shopify bottoms and one-pieces are catalog only. When preparation is available and no tops are ready, setup checks and caches up to five queued tops. Check the match and approve a draft preview before publishing.
4. **Not on Shopify? Upload garments manually** in Onboarding. Enter the name, store ID or SKU and product type. Upload one photo. Keep the page open for up to a minute for automatic matching after approval. For several items, import a CSV in the Dashboard and confirm the photos yourself.
5. Syncing and caching use no try-on credits. A successful shopper try-on counts once delivery is confirmed.
6. At least five internal try-ons reviewed in admin quality review.
7. Average warm latency checked against the 10-12 second target.
8. Any warnings reviewed before sending public traffic.
9. SDK installed on one product template first.
10. Live rollout starts with limited product coverage.

## Supported Garments

| Choose | Catalog value | Product types |
| --- | --- | --- |
| Tops | `upper` | Shirt, T-shirt, polo, blouse, top, short kurti, hoodie, sweatshirt |
| Bottoms | `lower` | Jeans, pants, trousers, shorts, skirt, leggings, joggers |
| Full Body / One-Pieces | `one-piece` | Dress, jumpsuit, one-piece |

Not supported in this version: Sarees, dupattas, shawls, and other draped or multi-wrap garments (as well as complex multi-layer outfits and outerwear).

Use a clear photo of one garment on a plain background. Show the entire item without a model or mannequin. Long kurtas are also excluded.

A catalog entry alone cannot start a try-on. Only approved tops and individually approved private-beta bottoms can be prepared for previews. One-piece previews are still in development. If a photo is saved as catalog only, upload it again when preparation opens.

## Quality Review Gate

Every launch candidate should be checked in the admin quality review screen:

- person input
- garment input
- result
- quality score
- latency
- warnings
- approve/reject decision

Approve only when the output preserves face, pose, body shape, garment color, sleeve style, hem behavior, and natural lighting.

## Demo Video Outline

1. Open a product page with the DrapixAI button installed.
2. Upload a clear front-facing person photo.
3. Generate one standard try-on result.
4. Show the result image beside the garment image.
5. Show admin quality review with score and latency.
6. End with the integration promise: one SDK install, confirmed product mapping, image bytes plus quality and latency metadata.

## Launch Notes

- Keep shopper access closed until every applicable release check passes. A catalog import or private preview cannot authorize a launch.
- Test each garment family and quality separately. See the [launch checklist](launch-remaining.md).
