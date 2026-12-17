# Mobile storefront example

This is an in-app web view for a single example product. Host the view on a merchant-owned HTTPS origin. Keep the app ID, API origin and product mapping in trusted configuration. A mobile application must restrict navigation, reject arbitrary embedded content and clear the view when the shopping session ends.

1. Replace the example product and app ID in index.html with the confirmed product and configured app. Load the SDK provided by the same tested release as the API.
2. Implement POST /mobile/try-on-token on the merchant backend. Authenticate the shopper, validate the origin and request, and check current consent, age eligibility, store access and product availability. Enforce rate limits. The app ID alone proves no identity.
3. From the merchant backend send the permanent key as a bearer token to POST /sdk/storefront-token with the server-selected channel mobile, appId and a productIds array containing that product only. Return only the short-lived token in a private, non-cacheable JSON response. Keep keys and tokens out of logs.
4. The SDK validates the product and sends the app ID, obtains a queue position when enabled, requests the preview and confirms successful image decoding. Test the photo chooser, consent withdrawal, app suspension, reconnection, back navigation and shopping checkout on a device.

From the repository root, run `node scripts/test-storefront-journey.mjs` with the project's Playwright module and Chrome. It serves the example over loopback, replaces the token issuer and upstream responses with synthetic fixtures and never contacts the public domain. This is a browser rehearsal. Native iOS and Android builds and real store credentials remain separate release checks.
