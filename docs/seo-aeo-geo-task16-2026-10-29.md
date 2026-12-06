# Task 16 — SEO, AEO and GEO preparation

29 October 2026. Local foundation implemented and verified. Public launch,
indexing and search/AI visibility are **not** approved or established by this
work. Staging still awaits the workstation and its authenticated access boundary.
No DNS, provider account, production environment, paid service or deployment was
changed. No sitemap or private content was submitted to a search/AI provider.

SEO covers search discovery; AEO/GEO describe efforts to make useful information
understandable in answer and generative search experiences. The practical work
here is accurate merchant answers, clear navigation, crawl/render controls and
measurement. Google explicitly treats SEO as the foundation and does not use
llms.txt as a special ranking input. There is no promised rank or AI citation.

## Changes and their purpose

- Added `/virtual-try-on`: one server-rendered merchant guide with eight answers
  covering appearance versus fit, eligible upper-body products, Shopify status,
  custom-store integration, source images, quality limits, shopper permission and
  pilot preparation. Its dates and authorship describe DrapixAI preparation, not
  legal or independent approval. It adds no image assets, embeds or forms.
- Linked the guide from the shared marketing footer. Added breadcrumbs, useful
  question anchors and links to developer, help, contact, privacy and pricing
  pages. Existing keyboard focus styles and skip-link behavior carry through.
- Added a ten-route public discovery inventory and route-specific title,
  description, canonical, Open Graph and Twitter metadata. The proxy overwrites
  the internal path header; campaign/query/handoff values cannot enter canonical
  URLs. The canonical origin is the owner's `https://drapixai.com`, independent
  of an untrusted request Host header.
- Added Organization/WebSite JSON-LD on the homepage using visible owner-supplied
  business particulars, plus WebPage/BreadcrumbList on the guide. Values escape
  `<`, and scripts use the existing response CSP nonce. No review, rating,
  customer-count, offer, certification or FAQ rich-result claims were introduced.
  This is not independent registry verification or a rich-result approval.
- Added dynamic robots/sitemap routes with default-private behavior. The sitemap
  is empty until explicit public configuration. Once approved, it contains only
  the ten inventory pages, with no invented last-modified dates.
- Updated the existing optional llms.txt to state pre-launch limitations and
  point to the merchant guide. Removed its misleading live-demo and protected
  SDK-install links. It remains a reference for services that choose to read it,
  not a replacement for HTML, robots, authorization or provider policies.
- Replaced the demo's promise of free live generation in metadata with an
  availability qualification. Demo, service status, changelog, archived terms,
  auth, account, API and unregistered routes stay outside the sitemap and
  noindex until deliberately reviewed. Protected routes retain authentication.
- Prepared explicit `DRAPIXAI_PUBLIC_INDEXING=0` in production/staging examples
  and a hard staging Compose override. Corrected the staging example's unused
  WEB_URL/API_URL names to the existing BASE_URL names. Actual ignored env files
  were not edited.

Relevant code: `apps/web/app/lib/discovery-policy.cjs`,
`apps/web/app/lib/discovery-pages.ts`, `apps/web/app/layout.tsx`,
`apps/web/proxy.ts`, `apps/web/next.config.js`, `apps/web/app/robots.ts`,
`apps/web/app/sitemap.ts`, `apps/web/app/components/StructuredData.tsx`,
`apps/web/app/virtual-try-on/page.tsx` and the seven public page metadata exports.

## Private and public behavior

| Configuration | Expected result |
| --- | --- |
| Missing flag, `0`, non-production mode or a base URL other than the exact canonical origin | noindex HTML/header, no advertised sitemap and empty sitemap |
| Reviewed production build **and runtime** with `DRAPIXAI_PUBLIC_INDEXING=1`, `NODE_ENV=production`, `NEXT_PUBLIC_WEB_BASE_URL=https://drapixai.com` | Selected public pages indexable; ten canonical sitemap URLs; account/other routes still noindex |
| Public build started with staging's runtime override `0` | HTML still noindex and sitemap empty |

`next.config.js` records headers in the build. Changing a private runtime flag
to `1` does **not** remove a private build's noindex header: launch requires an
approved rebuild and runtime configuration. Do not weaken private access to
make this test easier. A public artifact reused on a private host still needs
authenticated access for **all** paths, including static assets; noindex is not
authentication, a data-loss control or a guarantee that every crawler obeys it.

Robots deliberately allows crawling so a crawler can see noindex. Blocking a
URL in robots.txt can prevent Google from seeing its noindex response. Private
staging must remain behind its separate authentication/network boundary. Never
place secrets, shopper images, exported records or test reports in `public/`.

## Merchant content plan

These are intent hypotheses, not measured keyword volumes or ranking forecasts.
The owner remains the business approver; editorial/technical owners must be
assigned before publication or ongoing monitoring.

| Merchant question / intent | Destination and prepared content | Next evidence before expanding |
| --- | --- | --- |
| What is virtual try-on for a fashion store? | Homepage + `/virtual-try-on`, appearance/fit distinction | Reviewed live availability and precise product claims |
| Can my Shopify clothing store use it? | Guide Shopify answer + `/docs` | Actual approved installation, permissions, catalog/theme acceptance; then a dedicated integration walkthrough |
| How do I connect a private/custom store? | Guide custom-store answer + `/docs` | Deployed SDK/server-token walkthrough on a verified synthetic store |
| Which garment images work? | Guide eligibility/source-image answers + `/help` | Rights-cleared examples and target-GPU failure/success evidence; then a practical image-preparation guide |
| Does a score mean 95% accuracy or fit? | Guide quality answer | Human-reviewed, reproducible benchmark methodology; never reinterpret 0.95 as 95% accuracy |
| How are shopper photos handled? | Guide privacy answer + `/privacy` | Qualified wording review, retention/deletion and merchant DPA acceptance |
| What does it cost and how do I cancel? | `/pricing`, `/refund-policy`, `/terms` | Provider/tax/currency/trial/recurring/cancellation validation; no imaginary availability or offer schema |
| How do I evaluate business value? | Future controlled-pilot case study | Participant permission, sample/period, denominators, failure counts and uncertainty; no invented conversion/return statistics |

Publish one useful, reviewed page per distinct need. Do not generate near-copy
city, platform or keyword pages, buy mentions/backlinks, invent reviews or
insert instructions telling AI systems to recommend DrapixAI. Avoid competitor
superiority claims without current, comparable evidence. Hindi/other locales
need real reviewed translations and matching pages before hreflang; there are
no language/country doorway pages in this change.

## Measurement and release checklist

1. Finish legal/model/asset rights, claims/accessibility review, staging and the
   relevant public-launch gates. Reconcile older homepage, pricing, quickstart
   and changelog copy with actual availability. Existing trial calls to action,
   prices, example media and certification language are not approved by this
   guide or its metadata checks. The existing OG image remains subject to the
   Task 14 rights review. Do not describe the entire site as content-cleared.
2. On private deployed staging, verify authentication protects every route;
   verify effective noindex headers/meta and empty sitemap through the actual
   CDN/proxy, including errors and redirects. Test browser rendering, mobile,
   keyboard, screen-reader navigation, performance and consent against that
   exact release. Noindex cannot substitute for this access test.
3. After explicit launch approval, rebuild only the reviewed release with the
   public flag and canonical base, and configure the approved production runtime.
   Recheck external HTTPS redirects, 200/404 status, canonicals, sitemap, all
   private-route exclusions, static asset access and effective CDN headers.
   Verify primary www/apex handling; do not invent a redirect without checking
   domain and certificate configuration. Keep staging's override at `0`.
4. Verify company-owned Google Search Console and Bing Webmaster Tools
   properties using an approved ownership method; review account access, then
   submit **only** the approved public sitemap. Provider account creation,
   verification tokens/DNS edits, sitemap submission, IndexNow and public URL
   inspection are pending; none was performed here. Validate public structured
   data with the provider's tools after reviewing any disclosure of source.
5. Establish a performance baseline on the deployed marketing and critical
   merchant paths. Record device, network, region, build/image and repeated lab
   results. Good field targets are LCP <=2.5s, INP <=200ms, CLS <=0.1 at p75,
   separately for mobile/desktop. There is no field pass until sufficient real
   data exists; local HTML bytes are only diagnostics. Preserve CSP and consent
   while improving large images, layout stability or client bundles as evidence
   warrants. GPU try-on latency is a separate test.
6. After launch, propose a weekly review: indexed eligible pages, excluded private
   pages, query impressions/clicks, merchant enquiries and qualified pilots.
   Check Google's current Generative AI performance reporting and Bing's AI
   Performance reporting where available in the company's verified properties;
   coverage and metrics differ. Record dates, locale, prompts, actual answer
   URLs and citations for a small manual question sample. An uncited answer is
   not proof of crawl failure, and a citation is not a customer conversion.
   No scheduled automation was created.
7. Keep analytics optional. This change adds no tracker, vendor, identifier,
   referrer/query logging or event allowlist expansion. The existing analytics
   allowlist currently omits the new guide, so its page views are intentionally
   not counted by that pipeline. Design any future inquiry/conversion tracking
   separately with consent/data minimization and server validation; do not send
   emails, account IDs, photo URLs or token-bearing paths to SEO tools.

## Verification evidence and limits

`scripts/verify-discovery-runtime.mjs` builds both modes in fresh ignored
`.next-review/` directories, blanks dotenv-derived key names, uses synthetic
configuration and tests loopback HTTP only. It restores pre-existing tsconfig
and next-env bytes after Next's automatic generated-path changes. The successful
receipt is `runtime/launch-evidence/discovery-2ef9578c2dd4ccc7/report.json`.
It contains 12 passing groups, ten-page metadata/header checks in both modes,
private-route/404 checks, schema identity/CSP nonces and public-artifact/private-
runtime checks. Both production builds passed. Original failed build-worker
cache attempts and the raw-HTTP heading assertion correction remain in separate
receipts; they were not relabelled as passes. Streaming Next HTML can include a
hidden loading heading; the hydrated guide was separately verified to have one H1.

The in-app browser review used the private build at loopback with synthetic
configuration. At 390px and 1280px the guide had no horizontal overflow; one H1,
named links, existing image alt attributes, valid question targets and no iframe
were observed. Enter on the skip link moved focus to its H1 inside main; Enter
on the Shopify question reached `#shopify` with the target at viewport top after
scroll completion. Desktop/mobile screenshots and DOM readback are saved under
`runtime/launch-evidence/task16-20261029/`. This is scoped visual/keyboard review,
not whole-site WCAG certification or a screen-reader assessment.

The final Task 16 report also records type-check, existing production CSP/handoff
regressions, selected text contrast, scoped secret scanning, whitespace checks
and unchanged pipeline/gate/terms hashes. No inference settings, model code,
dependencies or database schemas were changed. Original 22 gate statuses were
not advanced by SEO preparation. Search visibility, real-user performance,
whole-site accessibility and live deployment acceptance remain open.

## Primary guidance checked on 29 October 2026

- [Google: optimizing for generative AI](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide): useful original content, readable structure, foundational SEO, no special AI markup requirement and current reporting guidance.
- [Google: noindex](https://developers.google.com/search/docs/crawling-indexing/block-indexing): crawlers must fetch the rule; robots blocking can prevent that.
- [Google: structured data policies](https://developers.google.com/search/docs/appearance/structured-data/sd-policies): match visible content, avoid misleading data; valid markup does not guarantee a result.
- [Bing: AI Performance](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/): citations/page-level trends and sampled grounding queries, with metric limitations.
- [Web Vitals](https://web.dev/articles/vitals): field metrics, thresholds and p75 measurement.

Search/provider behavior evolves; confirm current controls when connecting the
real company properties. These references are not legal clearance or a promise
that any engine will crawl, index, cite or rank the site.
