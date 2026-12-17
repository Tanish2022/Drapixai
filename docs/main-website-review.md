# DrapixAI website review

Work on the main site in `apps/web`. Keep the public prelaunch site and private staging separate. Preserve the brand, typography, page structure and annotated photos. Review locally first.

## One work list

Each row has one owner in the plan. Reuse the evidence for later rows on the same build. Repeat a check when a relevant input changes.

| Order | Work | Evidence to collect before closing |
| --- | --- | --- |
| 1 | Merchant copy and help | Review the local homepage, demo, plans, signup, onboarding, dashboard, merchant guide, Help and developer pages. A first-time visitor can identify supported garments, next action, trial conditions and billing basis. |
| 2 | Navigation and accessibility | Check keyboard focus and menus, zoom, text contrast, error announcements and horizontal overflow on phones, tablets and desktop. Use the same viewport checks for later pages. |
| 3 | Demo and comparisons | Use cleared, matching garment, wearer and result images. Label examples separately from live renders. Test keyboard and touch controls, consent, rejected images, outages and timeouts. |
| 4 | Plans and calculator | Use the shared plan catalog. Show monthly plans and metered API separately. Test zero, plan boundaries, out-of-quota behavior, duplicate requests, failures, cancellation and monthly invoices. Keep checkout in test mode. |
| 5 | Merchant account and dashboard | Follow one synthetic merchant through registration, email verification, first product, preview, store approval, usage, billing and recovery. Confirm a second merchant cannot see the first merchant’s data. |
| 6 | Google sign-in, account protection and Trust Center | Verify the exact redirect origins, verified emails, account linking, 2FA, session revocation and recovery. Publish only documented controls, photo handling, retention, deletion and reporting contacts. |
| 7 | Store integrations | Test a Shopify development store, a custom product page and a direct API client. Confirm the right product and domain, server-only secrets, expiring credentials and signed callbacks. |
| 8 | Learning and discovery | Link each question to one canonical answer. Keep metadata, structured data, public sitemap and crawler guidance consistent. Exclude private pages. Check actual indexing separately from reachability. |
| 9 | Performance and staging | Measure loading states, page weight and latency on a throttled phone and a tablet. On private staging measure concurrent shoppers and service failures separately from GPU throughput. Record region, build, device and percentiles. |
| 10 | Model and release | Compare the proposed weights and stock baseline with the same approved inputs. Measure quality, rejected results, latency and quota effects through the storefront. Check rollback and complete the existing launch checklist. |

## Keep the website aligned with product changes

Reviewed against the working copy on 16 December 2026. This is a change checklist, not a release approval. Use the existing ten work areas above. A planned feature can appear as planned, a private test must stay labeled as private, and an available feature must work for the advertised account and region.

### Phase 2 · Updating the main product catalog

Edit [public-plan-catalog.json](../apps/api/src/lib/public-plan-catalog.json) once. Both applications import [the validated catalog](../apps/api/src/lib/product-catalog.ts). Treat every field as browser-visible. Keep credentials, provider plan IDs, private model paths, enterprise agreements and customer information out of this file.

1. Use integer minor units for INR and USD, whole counts for successful results and whole days for the trial. The trial, monthly subscriptions and monthly metered API use separate terms. Preserve plan IDs used in existing invoices.
2. For an approved top, move the same key and label between `model.tops.ready` and `model.tops.beta`. The onboarding picker offers ready tops. The dashboard also labels review categories. Bottoms need both `private_beta` in the catalog and a server-enabled category. A missing capability response hides those options. Product discovery and the SDK use the same restricted list. The model worker still performs its own safety and approval checks.
3. With API and website dependencies installed, run `npm run sync:product-docs` to refresh the generated offer in [the API guide](public-api-v1.md). Review the diff. Run `npm run test:product-catalog` and the launch and browser checks. CI checks the guide and the current versioned trial terms. A changed fee or duration requires reviewing and versioning the terms separately. Never rewrite a document a merchant already accepted.
4. Build and release the website and API together from the same revision. A browser with a stale fee or duration cannot complete the new checkout. Retain the original trial consent audit records for reconciliation. If consent is missing or inconsistent, resolve it before retrying. Test provider plan amounts, available methods, a new checkout, an old invoice, a renewal and cancellation in the billing sandbox. Review customer notice and any changes to existing subscriptions before changing a rate or allowance.

A catalog edit does not provision provider prices, enable live payments, approve a new model, or publish the separate prelaunch site. New plan IDs, HD, additional public garment families and public enrollment require explicit implementation and release review. The deployment can further restrict access. Use the [consistency tests](../scripts/test-product-catalog.cjs) to exercise a temporary offer without modifying the source file.

### Before a merchant can pay

- [ ] **Entry and eligibility (4–6).** Separate a free waitlist application, an account, reviewed store ownership, private preview access, paid trial and monthly subscription. Show the next available action when enrollment is closed. Explain eligibility to returning waitlist applicants. Confirm who may accept paid business terms. A guardian invitation for the waitlist must never authorize a subscription.
- [ ] **Founder offer (4–5).** Reconcile the first 20 verified brand subscribers at launch and 25% off for 12 months with the prelaunch owner. Decide eligible plans, start date, handling of plan changes, tax, cancellation and rejoining. Verify the award server-side and test concurrent last-slot claims, duplicate payment events, invoices and expiry. No customer discount based solely on a registration, email match or browser flag.
- [ ] **Billing (4, 7–8).** The catalog now supplies monthly amounts, quotas, the API rate, trial duration, regional fees, enrollment status and payment options. Check the price after trial, currency, taxes, cancellation deadline and any usage limits against sandbox checkout. Explain monthly API billing before sending visitors to the protected subscription page. Include a worked example, same-key retry rules and the first-of-month India billing date in help and support answers.
- [ ] **Availability (1, 3, 5, 7).** The dashboard now filters bottoms against the API response. Verify per-merchant access and the serving profile together in staging. Exercise the sari and complex-layer exclusions with approved test images. Treat enterprise customization as an enquiry. Keep HD, dresses and other unverified categories out of paid entitlements until separately approved.
- [ ] **Proof and trust (3, 6).** Retain the result-only blouse label until matching originals are cleared. Review the readiness badge against actual preview flaws and record exact media rights and model provenance. Check upload consent, deletion, retention, support contacts, sign-in options and recovery against tested behavior.

### Before the main site takes over the domain

- [ ] **Preserve links (8).** Check `/merchant-guide`, `/blog`, `/blog/review-a-try-on#examples` and `/#waitlist` in a fresh browser. Keep or map the old paths if the main app takes over the root. Keep an actual homepage target for the waitlist fragment or a clear successor action. Check marketing PDFs and previously issued links. Keep the live prelaunch unchanged during development.
- [ ] **Release information (8–10).** The latest dated main changelog entry is October 2026. Distinguish privately tested work from public releases. Review the demo's indexing eligibility, titles, descriptions, FAQ structured data, canonical URLs, sitemap, robots and llms.txt. Keep private staging excluded. Check actual deployment and search status separately.

### For every relevant product update

| Change originates in | Review together | Evidence to retain |
|---|---|---|
| Plan catalog, trial or billing configuration | Home, pricing, calculator, registration, subscription, dashboard, docs, help, assistant, checkout, invoices, refunds and terms | Compare displayed and server-calculated amounts at boundaries, renewals and cancellation. Version legal changes and preserve prior accepted text. |
| Model, quality rules or access flags | Home, gallery, product selector, upload validation, onboarding, plans, SDK, API, guide, status and support | Show the same category and quality availability for the same account. Confirm unsupported requests do not use allowance. |
| Account, integration or data handling | Sign-in, recovery, settings, Trust Center, consent, policies, docs and support | Check signed-out, eligible, restricted and outage states. Never publish test credentials or unverified claims. |
| Public route, feature or offer | Changelog, navigation, footer, discovery files, prelaunch and marketing handoff | Verify old links and mobile destinations. Notify the responsible owner of copy changes before publication. |

For each applicable row, update affected copy and tests in the same change. Record the revision, environment, evidence and remaining exceptions. Reuse unchanged checks when evidence still matches. Treat a conflict between a public promise and checkout or service behavior as a release blocker.

## First visit and source recovery on 16 December 2026

From a signed-out homepage, **See before and after** opens the saved green shirt comparison at `/demo#examples`. The guest does not need to upload a photo, start a trial or sign in. Keep the teal blouse labeled as a result only. On narrow screens the photo and controls precede the detailed observations. Inspect the collar, badge and cuff before judging the example. On returning to the homepage, **Compare plans** opens `/pricing#monthly-plans` with the shared Standard allowance and enrollment status. **Read trial terms** leads to the price, renewal conditions and cancellation policy. The homepage SDK code opens on request.

The final production-mode browser fixture passed 36 checks across 49 automated accessibility states and 31 routes at 320 px. It tested keyboard access to the SDK, navigation to the comparison and plan sections, the closed trial notice, the mobile slider touch area and the support dialog. Five synthetic server values were checked against the client JavaScript. The first and final throttled Chrome runs at 390 px observed first paint at 1,712 and 788 ms and LCP at 2,480 and 1,424 ms respectively. The builds differ, so repeat on the same build before drawing performance conclusions. The fixture used a simulated API and cannot establish payment, model or real account readiness. Keep the photo permissions review open.

On a 390 × 844 screen the initial privacy notice previously used 341 px. The revised notice uses 237 px and retains equal accept and reject choices. Below 1,024 px the support control sits at the end of the page so it cannot cover the slider. At 320, 390, 768, 1,024 and 1,440 px the saved image and first monthly price were visible at their respective link destinations, with no page overflow, browser errors or inference requests. These are emulated screen sizes. Verify real devices separately.

The final local evidence folders are `runtime/launch-evidence/website-experience-1a0387780d6d` and `runtime/launch-evidence/first-visit-20261216`. The latter contains Windows user-protected source recovery and a change inventory. Always restore to a new folder. Review the API, web, deployment, documentation, scripts and marketing changes separately before selecting a clean release revision. A local checkpoint does not replace a tested independent backup.

## Local review on 14 December 2026

The main website preview is bound to the local computer. It keeps the brand, both homepage photos and the six annotations on each. No public site, billing provider or training checkpoint changed. The review build ID is `gXDTLkVOyWN1f-SjH-akB`. The isolated test builds use synthetic configuration and have separate IDs.

| Work | Local result | Still needed for release |
| --- | --- | --- |
| 2. Navigation | Mobile menu waits for its controls to load. Escape returns focus. The browser suite found zero automated accessibility violations in 49 states and no horizontal page overflow on 31 routes at 320 px. | Check a real screen reader, browser zoom and touch targets with testers. |
| 3. Demo | `/demo#examples` compares a saved wearer and green shirt result with a slider and buttons. The teal blouse is a result only. Both work offline from the model. | Confirm publication rights and the original model version. Obtain matching source photos before making a second comparison. |
| 4. Pricing | `/pricing#calculator` reads the server's public catalog. Zero, 500, 501, 2,000 and 2,001 results and malformed input were checked. Duplicate settlement produced one ₹8 charge. Failures and rejected outputs incurred ₹0. Monthly issuance created one bill on repeated runs. | Confirm provider-hosted checkout, mandate, cancellation and signed webhook delivery in test mode. Keep real charges off. |
| 5. Merchant flow | Registration, OTP errors, setup, dashboard, matching customer ID, support lookup and account outages were exercised with synthetic data. A separate disposable database verified signup, 2FA and billing. | Repeat one end-to-end journey on the candidate staging build, including product approval, deletion and a second tenant. |
| 6. Account and trust | `/trust` links to authenticator setup, API key management and privacy controls. A synthetic provider tested Google button visibility, consent and callback configuration. The database rejected password-only and Google-only login after 2FA enrollment. | Create a web OAuth client for the exact test origin and `/api/auth/callback/google`. Keep Google secrets and the matching web/API sync token server-side. Exercise the real consent, cancellation, existing-account and recovery paths on staging. |
| 7. Integration | `/docs` links to the Next.js installer, custom websites, Shopify and API examples. Six snippet checks passed. A local fixture exercised installation twice. API and Shopify contract tests passed. | Verify a real development store, approved test domain and signed callbacks. Keep public installation disabled until approved. |
| 8. Discovery | The merchant guide links ten answers to their sections. Local public mode exposed 11 eligible URLs. Private mode returned an empty sitemap and noindex. Protected routes stayed excluded. | Check the deployed canonical URLs and Search Console after approval. AI citations and rankings cannot be established locally. |
| 9. Performance | One cold Chrome simulation at 390 px, 1.6 Mbps download, 150 ms latency and fourfold CPU slowdown measured first paint at 800 ms and observed LCP at 1,416 ms. Eight preview pages passed at five widths from 320 to 1,440 px. | Restore private Oracle access. Measure repeated p50/p95 timings, concurrent traffic, failure recovery and device performance. The local result is a single observation. |
| 10. Model | Stock FASHN v1.5 remains selected. 15 staging and output-safety tests and 10 Linux artifact checks passed with test doubles and synthetic files. The standard profile still allows one GPU job at a time. | Obtain the approved fine-tuned artifact, digest, permissions and rollback target. Compare it with stock using the same held-out tops through both the API and widget. Verify hands, faces, sleeves, text, rejections and billing. Measure 1, 2 and 4 simultaneous requests before changing concurrency. |

### Repeating the checks

Run `node scripts/verify-website-experience.mjs`, `node scripts/verify-discovery-runtime.mjs` and `node scripts/verify-billing-runtime.mjs` from the repository root. The browser suite needs Playwright, Chrome and axe-core. The billing suite needs Docker and creates isolated PostgreSQL and Redis fixtures. Keep local evidence under `runtime/launch-evidence`. Run the Next builds one at a time because Next updates generated type paths.

The local review is not a release sign-off. Recheck the clean candidate with the launch gates below, including a browser asset check for the deployment's own server secrets. The local scan only compared the two configured secret values with 65 browser JavaScript files.

## Local review route

1. Start at `/` signed out. Check the woman and man, their six markers and each readiness caption. Open the demo and check the offline state with the API disconnected.
2. Compare `/pricing` with `apps/api/src/lib/public-plan-catalog.json`. Check the trial invoice, recurring mandate, cancellation deadline and one month of API use. Follow the refund link.
3. Read `/virtual-try-on`, `/docs` and `/help` as a merchant integrating a single shirt. Check that Shopify testing and live access are clearly distinguished.
4. Visit `/auth/register`. Confirm terms and optional analytics are separate. Test private account pages only with a synthetic merchant on an authorized test API.

## Release safeguards

Use the existing [public launch checklist](public-launch-readiness-checklist.md) and [security release gate](security-release-gate.md) for sign-off. Keep a record of the exact revision, environment, tests, failures and owner for any remaining work. A copy review does not establish production readiness.

Before publication, confirm image and model rights for the exact assets, exercise a restore from an independent backup, rehearse incident alerts and rollback, and test deletion of a synthetic shopper’s data. Record the evidence privately. Never include credentials, raw customer data or private photos in the report.
