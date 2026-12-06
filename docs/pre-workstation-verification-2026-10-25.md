# Tasks 1–8: pre-workstation verification — 25 October 2026

Status: **local checks passed; Tasks 1–8 and public launch are not fully closed**.
The owner authorized completing work possible before delivery, then advancing
Task 8. Private CPU staging remains planned on the ordered Threadripper/RTX PRO
6000 workstation. The temporary local services below were disposable test
fixtures, not a staging deployment.

## What changed

Fresh owner-authorized npm audits found two high-severity affected API packages
and one critical-severity affected web package. Five advisory entries were
reported across those three packages. The narrowly scoped updates are:

| Package | Before | After | Finding and scope |
| --- | --- | --- | --- |
| API `body-parser` | 2.3.0 | 2.4.0 | [GHSA-27r3-jxmh-p828](https://github.com/expressjs/body-parser/security/advisories/GHSA-27r3-jxmh-p828): decompression-stream teardown can crash a parser host. The application uses Express JSON parsing with inflation enabled. |
| API `multer` | 2.4.0 | 2.5.0 | [GHSA-q7qp-rjg7-q26m](https://github.com/expressjs/multer/security/advisories/GHSA-q7qp-rjg7-q26m): a pending asynchronous file filter can resume after teardown. Current public/SDK filters are synchronous; exploitation of the application through this advisory was not demonstrated. |
| Web `next` | 16.3.8 | 16.4.3 | [SVG optimization](https://github.com/vercel/next.js/security/advisories/GHSA-2464-fhr4-w9xw), [Server Actions denial of service](https://github.com/vercel/next.js/security/advisories/GHSA-p3m5-59mp-jv5r), and [typed-array cache RCE](https://github.com/vercel/next.js/security/advisories/GHSA-673q-mjm6-r5xr). These are package-version findings, not proof of exploitable application RCE. Existing Sharp 0.35.5 already meets the image advisory's workaround. |

The API lockfile also advances the body-parser-local `content-type` from 2.0.0
to 2.1.0. Web changes are limited to Next and its matching `@next/env`/platform
SWC packages. Installed versions match the lockfiles. Downloads used the
official npm registry with lifecycle scripts disabled; no `audit fix --force`
or broad dependency upgrade was used. Prior unrelated changes were preserved.

`apps/api/scripts/request-parser-security-tests.cjs` adds real-parser regressions
using bounded synthetic requests and memory storage on a loopback-only server:
valid gzip/deflate/Brotli JSON, malformed and trailing compressed input,
unchanged valid multipart bytes, and a genuinely pending asynchronous filter
released after upload teardown. The latter must not start storage or crash the
host. Five groups passed. These are local parser checks, not external attacks.
They are required by both the CI workflow and repository gate manifest.

## Verification completed

| Check | Actual result / limit |
| --- | --- |
| npm production and full dependency audits, API and web | Four successful fresh responses; each reports zero known vulnerabilities, including low/moderate. This is not an AI/Python or container scan. |
| API compilation and Next 16.4.3 production build | Passed. Local synthetic configuration overrides the six existing web `.env.local` keys. No real credential was used to build or contact a service. |
| Launch suite | Passed, including 95/95 security boundary cases, 21/21 password cases and HTTP fixture guard controls. |
| Real request parsers / uploads / authorization / public API | All passed. The new parser fixture never bootstraps the application or writes uploads to disk. |
| Immutable terms SQL and actual Prisma helpers | 16 SQL checks and seven ORM checks passed in newly created disposable PostgreSQL containers. |
| Production-mode authentication HTTP | Nine checks passed with disposable PostgreSQL/Redis: affirmative/versioned assent, signup/login, password change, one-use recovery, prior-session revocation, cross-account boundaries, protected Google-sync behavior and rate limits. Google identity-provider login itself was not exercised. |
| Integrated browser/BFF/API/database | Ten combined checks passed. Five browser checks include unchecked affirmative consent, pending-session redirect, simulated-503 retry without false acceptance, keyboard submission at 320px and account-scoped HTTP-only sessions. No browser page errors; owned Next process stopped. |
| Production CSP | Five routes passed nonce rotation, script/style binding, caller-header override rejection and no-store checks. |
| Website privacy and merchant onboarding | Existing functional regressions passed. This run did not perform a whole-site accessibility, image-rights or legal audit; no fresh axe scan is claimed. |
| Email / database guards | Nine templates, 14 email-delivery groups, three real email-recipient parser regressions, Neon target guards and database TLS policy tests passed. SMTP tests used a synthetic loopback server; no new mail was sent. |
| Secret scans | Gitleaks 8.30.1 found no leaks in 229 Git commits and a separate selected current-source snapshot, including nonignored untracked source. The existing tracked-file detector also passed. Operator secret files, arbitrary local files and release images are outside the source snapshot's scope. |
| Standard profile | All 24 expected settings and source/Compose guards passed. Profile SHA-256 remains `b732cd2b227a34a9bdfb65ff08cbacb3abd87846be589ba1a58e98199a012762`. No AI source, AI requirement pin, model, image-processing parameter or audit exception changed in this work. |
| Review-only checkpoint patch candidate | Six offline tests completed successfully with one platform-specific skip. This does not promote the candidate, prove Linux file-type coverage in this run or establish GPU parity. |

Initial restricted executions could not use registry DNS, loopback networking or
Next's build subprocess connection. Permitted reruns passed without weakening
application controls. Temporary runner path mistakes were corrected. Replaced
result/log pairs are retained under `attempts/`; an unavailable provider or
blocked fixture was never interpreted as a security pass. Docker Desktop was
started for the fixtures; existing containers/volumes were not reset. Fixture
reports record cleanup, with no cleanup failures. No deployed application,
provider cutover, live account modification, customer data access or GPU inference
occurred.

The Next build warns that React 18 is deprecated for a future Next major
release. Current builds/type-checks pass; no unrelated React major upgrade was
introduced.

## Evidence and provenance

Ignored evidence directory:
`runtime/launch-evidence/pre-workstation-20261025/`.
Its `receipt.json` retains 35 successful final check invocations, hashes of
logs, installed/locked versions, both tested web build IDs, secret-scan policy
hash, and linked fixture artifact hashes. Those invocation counts overlap:
the launch suite includes password and boundary checks also run separately.
They are not 35 independent launch gates.

Receipt SHA-256:
`ef473ef5794c78bd60bf1ca726b992860bc9e16b70f74fdb4d32b6a428a38e4d`.
`source-before.json` and `source-after.json` bind selected source, lockfiles,
workflow and gate definitions by file hash. The checkout is dirty at base commit
`bfa3dc96eef9d392638e5331249d8026aed1d1cf`; these are **working-tree preparation
records**, not certification of that clean commit, an immutable release image
or a new hosted CI run. The original 22 release-evidence definitions remain.

Additional fresh artifacts:

- `account-terms-330ceb5fd28cff76.json` — SQL.
- `account-terms-7031385b2fd240e3.json` — ORM.
- `account-terms-1046b3c030fb20d3.json` — HTTP.
- `account-terms-47a05c894d9ea433.json` — HTTP plus browser.
- `account-terms-integrated-browser-53991cce7a26bcb1/report.json` — browser results,
  screenshots, source hashes and build ID.

## Remaining work, by task

| Task | Why it remains open / next evidence |
| --- | --- |
| 1 — Secrets/account security | Map unknown historical-key consumers; execute coordinated cutover/revocation and privately verify recovery/challenges. MFA setup alone does not prove these. |
| 2 — Inboxes/support | Agree response ownership/hours, escalation and sensitive-request handling; complete remaining provider/client/recovery checks. This requires operator decisions, not a GPU. |
| 3 — Application email | Bind replacement credentials to the deployed application, run real signup/recovery delivery, configure/verify bounce monitoring and complete approved key retirement. Prior delivery evidence remains valid only for its stated tests. |
| 4 — Neon | Bind the real staging application, verify its two-tenant behavior and operational restoration, resolve network restrictions and coordinate production credential rotation. Local fixture results do not close live Neon operations. |
| 5 — Authentication/assent | Local recovery, revocation and browser assent checks are refreshed. Actual Google identity/account-linking, operator lifecycle, expiry and final deployed-artifact verification remain. |
| 6 — Website | Current builds, privacy/onboarding and scoped browser/CSP checks pass. Whole-site accessibility/content review, actual contact operation and qualified policy/rights approval remain. |
| 7 — Private CPU staging | Deploy on the ordered workstation's CPU after arrival, with private access, platform-appropriate identity, service secrets and inference intake disabled. Windows CNG credentials are not an Ubuntu/container deployment solution. Prior live S3 lifecycle and new-production-bucket denials are separate successful subtasks. |
| 8 — Dependencies/release | Web/API remediation and local checks above are complete. The AI Accelerate finding, qualified runtime review, AI integration/scan and Standard GPU parity remain open. Produce a clean reviewed source commit, build/scan exact API/web/AI images and bind new hosted/deployed evidence before release. |

The existing Accelerate candidate is still review-only. The current
[published advisory](https://osv.dev/vulnerability/PYSEC-2026-3804) continues to
list the pinned 1.11.0 as affected. This run did not perform a fresh full Python
dependency audit or approve an exception. See the existing
[runtime review handoff](runtime-review-handoff-2026-10-18.md) for the separate
frozen candidate evidence. Qualified independent review and actual Standard
direct/SDK quality, visual realism, concurrency and isolation evidence cannot be
substituted with these CPU checks.
