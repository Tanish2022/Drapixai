# DrapixAI website and API performance review

This review covers the main merchant app, storefront SDK and API. The Netlify prelaunch and workstation training are separate. The browser run used a local production Next.js build, a real browser and synthetic API responses. It measures browser delivery and interaction. It does not measure live merchant API latency, GPU throughput or customer traffic.

| # | Requested check | Result and scope |
|---|---|---|
| 1 | Skeleton screens | The route loading UI shows a skeleton and an accessible loading message. Account errors have a recovery path. |
| 2 | Modern images | Both product portraits use WebP. The shared logo now uses a 4,164-byte WebP instead of serving the 318,224-byte master. |
| 3 | Duplicate requests | Status refresh coalesces overlapping calls within the page. The homepage cancels obsolete session checks and uses a small authenticated identity query. |
| 4 | Debounced search | The dashboard product picker waits 180 ms after typing and searches loaded products locally. Customer ID lookup runs on explicit submission. |
| 5 | Pagination | Catalog APIs use cursors. Dashboard product choices are bounded to 50 per page plus the current selection. Onboarding still traverses catalog pages for complete matching choices. |
| 6 | Static CDN | Hashed Next assets and the versioned installer support shared caching. Global delivery and edge hit rates require verification on the chosen host. Keep account pages, authenticated API responses and private media out of shared caches. |
| 7 | Background jobs | GPU renders, Shopify preparation and catalog feed imports already have worker paths. |
| 8 | N+1 queries | The storefront token route validates up to 50 products with at most two tenant-scoped reads. Tests include missing, ambiguous, rejected and stale entries. |
| 9 | Compression | Next response compression is enabled. The production-browser fixture requests a JS chunk with gzip negotiation and checks the response headers. |
| 10 | Redis cache | Prepared garments already have an expiring Redis cache pointer. Account identity, approvals and balances continue to come from authoritative reads. |
| 11 | Unused packages | Reviewed direct runtime dependencies of the web and API packages. No verified unused direct production package was identified for removal. |
| 12 | External timeouts | Added a deadline to the AWS secret lookup and connect/request timeouts to storage. Homepage session and telemetry requests have deadlines. External job timeouts depend on the operation. |
| 13 | AI token streaming | The product generates an image. The shopper sees job progress and receives the image after the quality decision. There is no text-token inference response to stream. |
| 14 | Immediate updates | Search, page selection and pending controls respond locally. Billing, approvals and completed renders show success once the server confirms it. |
| 15 | Lazy images | The lower portrait uses lazy loading and low fetch priority. The above-the-fold portrait has priority. |
| 16 | Parallel reads | Independent dashboard and onboarding reads run concurrently. The database pool bounds actual database concurrency. |
| 17 | Indexes | Added a render history index and a merchant/product/status lookup index. On disposable PostgreSQL 17 with 40,000 rows per table, the planner chose each new index. The migration still needs normal staging review and rollout. |
| 18 | OpenTelemetry | API requests taking at least 500 ms can emit a bounded, batched server span. A local OTLP receiver verified the route template and status without the raw path parameter. |
| 19 | Region placement | The staging Neon settings point to Singapore. Confirm the production API and database regions and measure round-trip time before launch. |
| 20 | Server rendering | Static homepage sections render on the server. Account navigation and personalized calls to action remain interactive client components. |
| 21 | Third-party loading | The optional external video loads only after a visitor chooses to load it. The fixture checks both the initial absence of provider traffic and the subsequent request. |
| 22 | JavaScript splitting | Next’s App Router provides route chunks. Moving homepage copy and illustrations out of the client component reduces the scope of hydration. |
| 23 | Long lists | The dashboard renders a page of garments and a bounded window of product choices, compatible with keyboard and native select controls. Very large onboarding catalogs still merit a server-side search. |
| 24 | Narrow database reads | Identity, usage checks, catalog projections and several analytics reads select only the fields their callers consume. |
| 25 | Connection pooling | Private runtime configuration uses the Neon pooler and a bounded Prisma pool. Budget total connections across all web/API replicas and background jobs. |
| 26 | Re-renders | Profile, menu and session state now live in the navigation component. Appending catalog pages deduplicates by ID using a set. |
| 27 | Browser caching | The shared logo uses a content-hashed URL. Next static files and hash-named installer archives can use immutable caching. The public SDK’s stable URL must still be able to update. |
| 28 | Load balancing | Nginx web and API upstreams share peer state across its workers. Service DNS supplies the peers at startup. Reload the gateway after changing replicas. Production failover and application capacity need a host-level test. |
| 29 | Fonts | Public pages use system fonts. They require zero font downloads. |
| 30 | Real-user monitoring | Visitors can separately opt in to future homepage measurements. The API accepts only the metric and rating plus consent. Scrape the protected counters on each replica before using the distribution for launch decisions. |
| 31 | Slow devices and networks | The Chromium fixture exercises a cold 390-pixel mobile viewport at 4× CPU slowdown, 150 ms latency and 1.6 Mbps down. It measures first content, largest content and load, checks navigation and tests consent. Physical phone and real regional traffic measurements remain open. |

## Measured locally

On the final cold mobile run, first content appeared at 860 ms, the observed largest contentful paint was 1,864 ms and the load event completed at 2,319 ms. All 31 browser journey checks passed across 48 audited states, with zero automated accessibility violations. A separate local gateway test reached both synthetic replicas through both HTTPS hosts. The final API build, performance regression and launch suite passed. Browser evidence is in `runtime/launch-evidence/website-experience-5aaabaa10bd2/report.json`. A single lab run cannot establish real-user percentiles.

## Reproduction and deployment

- Run the API build, `npm --prefix apps/api run test:performance` and `npm --prefix apps/api run test:launch`. Run `node scripts/verify-website-experience.mjs` with local Chromium, Playwright and axe. The browser fixture writes measurements and pass/fail results under `runtime/launch-evidence/website-experience-*/report.json`.
- Run `python deploy/scripts/test-edge-privacy.py` with Docker and the pinned gateway image already available. It uses disposable TLS certificates, two synthetic HTTP replicas and loopback requests.
- Configure a private OTLP HTTP trace receiver through `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` if tracing is desired. The receiver test uses loopback. The deployed collector should use HTTPS. The protected field metric is `drapixai_home_web_vitals_total`, with rating buckets for LCP, INP and CLS. These counters give proportions in rating bands, not exact percentiles or timings.
- At deployment, verify cold and warm asset requests from the target markets, validate index rollout against realistic tenant sizes, and measure one- and two-replica throughput with synthetic merchants. Keep GPU concurrency and worker count independent of website replica count.
