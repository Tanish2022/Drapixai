---
name: shopify-app-storefront
description: Use for Shopify install and OAuth, storefront proxy requests, theme extensions, compliance webhooks, uninstall or App Store review.
---

# Validate a Shopify integration

Compare `apps/shopify/shopify.app.toml.example` and `apps/shopify/shopify.app.development.toml.example` with `apps/api/src/routes/shopify.ts`, `shopify-embedded.ts`, `shopify-storefront.ts` and `shopify-webhooks.ts`.

## Trust boundaries

- [ ] Justify each scope against the operation. Check `read_products` and `write_app_proxy` against the current extension and remove unnecessary requests. Pin redirect destinations, bind expiring single-use OAuth state to the session and canonical shop, verify callback HMAC and store tokens only on the server.
- [ ] Follow [Shopify proxy authentication](https://shopify.dev/docs/apps/build/online-store/app-proxies/authenticate-app-proxies). Verify the proxy `signature` using its own sorted parameter canonicalization including repeated values and constant-time HMAC comparison. Enforce timestamp freshness, reject ambiguous identity fields, and resolve tenant and product through the active installation.
- [ ] For webhooks authenticate the untouched raw body using Shopify's webhook HMAC before parsing. Deduplicate deliveries durably, queue idempotent actions and acknowledge promptly. Exercise all [mandatory privacy topics](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance) including `customers/data_request`, `customers/redact` and `shop/redact`. Test invalid signatures, retries, out-of-order events and verified erasure.

## Merchant walkthrough

- [ ] In `apps/shopify/extensions/drapixai-tryon/` check `blocks/tryon-button.liquid` and `assets/drapixai-theme.js`. Escape settings, follow selected variants, handle theme editor remounts, load the SDK once and hide unavailable products. Check mobile, keyboard access and a disabled block.
- [ ] On uninstall disable access and pending work, remove tokens and preserve required deletion workflows. Reinstall with fresh authorization. Reject stale uninstall events against the new installation. Match permanent shop and custom alias to one trial history.
- [ ] Run `npm --prefix apps/api run test:shopify` and `python apps/shopify/scripts/test_shopify_config.py`. Separately rehearse an approved development store install → product → preview → uninstall → reinstall. Review current App Store requirements, privacy links, billing disclosures, reviewer steps and requested scopes before submission.

**Never** share a signature parser across OAuth, proxy and webhook protocols, trust a browser shop field, expose Admin credentials in Liquid or publish to a live theme during tests.
