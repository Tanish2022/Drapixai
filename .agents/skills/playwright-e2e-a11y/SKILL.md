---
name: playwright-e2e-a11y
description: Use for DrapixAI web journey, accessibility, SDK embedding, OAuth or route performance tests locally and on approved private Oracle staging.
---

# Verify a shopper or merchant journey

Read `apps/web/AGENTS.md`, `scripts/lib/website-routes.mjs` and `scripts/verify-website-experience.mjs`. Check the installed Next.js docs before web edits. Keep real identities, OTPs, tokens and photos out of traces.

## Local checklist

- [ ] Build with `npm run build`. Check Playwright, Chromium and axe-core availability. Run `node scripts/verify-website-experience.mjs --with-speed` and `node scripts/verify-website-experience.mjs --speed-mobile` in a disposable workspace if report writes are restricted. Inspect `scripts/measure-website-speed.mjs` for sampled routes and metrics.
- [ ] Cover guest, merchant and admin in separate browser contexts. Exercise navigation, first load, refresh, expired login, back, empty/loading/error states and cross-tenant denial. Use role/label locators and visible readiness assertions.
- [ ] Run axe on pages and open dialogs in light/dark modes. Review incomplete results. Tab and reverse-tab through controls, verify visible focus, Enter/Space, Escape and focus return. Check names, errors, live status, contrast and 200% zoom plus 320 CSS px reflow.
- [ ] Embed `apps/web/public/sdk.js` on a separate allowed test origin. Check a denied origin, repeated mounts, consent, keyboard close, upload limits, timeout/reconnect, one delivery receipt and no duplicate charge. Run `npm run test:sdk-deadline`.

## Private staging and speed

- [ ] Separately confirm approved Oracle tunnel, exact commit, isolated tenant, billing disabled and stubbed generation. Use Google test accounts only with approved callbacks. Exercise state/nonce validation, cancel, expired/replayed callback, account-link conflicts, 2FA, protected dashboard and logout. Report missing configuration as blocked.
- [ ] Measure navigation to usable primary content. Separate fresh contexts from warm repeat visits. Record connection/CPU profile, route, role, viewport, sample count, failures and nearest-rank p95 for each group. Require p95 <1 s standard and <2.5 s slow-mobile. Report LCP separately. Flag insufficient samples and retain failed visits.
- [ ] Return sanitized repro steps and failing selectors. Keep local fixture results separate from observed staging and real-user measurements.

**Never** fake OAuth success, bypass CSP or authentication, use fixed sleeps as readiness, pool cold and repeat timings, or claim accessibility from axe alone.
