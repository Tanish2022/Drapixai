# Proposed assessment coverage and existing evidence

28 October 2026. All assessment rows below are **PENDING INDEPENDENT TEST**.
CPU means feasible on deployed CPU staging; it does not mean live staging is
available. Proposed ASVS 5.0.0 Level 2 scope requires assessor agreement and
requirement-by-requirement mapping; no ASVS conformance is asserted.

| ID | Area / meaningful positive and negative controls | Phase / dependency |
| --- | --- | --- |
| S01 | Signup/verification/recovery: own legitimate journey, invalid/expired/reused challenge, account enumeration and reset revocation. | CPU + controlled email provider; no notification flooding |
| S02 | Password and Google sessions: accepted/current terms, account linking, logout, expiry, cookie/BFF CSRF and concurrent revocation. | CPU; actual Google journey needs authorized identity setup |
| S03 | Operator MFA/RBAC: authorized role works, ordinary user denied, factor/session expiry and offboarding. | CPU; operator personally handles credentials/factors |
| S04 | BOLA/IDOR: A/B own catalog/result/settings work, bidirectional foreign reads/writes fail without side effects. | CPU synthetic tenants; output/result fixtures |
| S05 | Token/key authority: issuer/audience/algorithm/expiry, key kind/scope, revocation, storefront product/domain/tenant replay. | CPU; no stolen/live credentials |
| S06 | Input handling: parameterized SQL/ORM, contextual XSS rendering, mass assignment and bounded JSON/form parsing. | CPU, inert bounded fixtures |
| S07 | Uploads: content/type/size/pixel bounds, filenames/storage, decoder failures and no executable serving. | Intake-paused CPU covers gate refusal only; real parser path needs separately approved isolated harness/intake window |
| S08 | SSRF and outbound calls: permitted company canary works; forbidden schemes/hosts/redirects/private targets reject before network. | CPU with controlled canary/adapter; no external/internal probing |
| S09 | CORS/CSRF/CSP/TLS: legitimate origin/request works, hostile origin/nonce/cookie requests fail, effective edge headers. | CPU deployed web/API and merchant test host |
| S10 | Abuse/resource limits: valid requests first, bounded rate/quota/lease denial with recovery, per-tenant fairness. | CPU for API controls; target-GPU capacity separate |
| S11 | Shopify: fresh ID tokens, owner/staff separation, two-shop context, scope grants, lease/refresh, proxy signatures and safe account handoff. | CPU local adapters first; actual installed Dev stores needed |
| S12 | Webhooks: actual signed valid event works, raw-body alteration/stale/duplicate/conflict/retry fail or recover, crash boundaries. | CPU; provider delivery proof separate |
| S13 | Storage/retention: own test asset works, cross-tenant access fails, version erasure/retry/reference cleanup and log privacy. | CPU + approved exact-prefix/key storage drill; no real deletion |
| S14 | Database/Redis: runtime DML works, DDL/evidence mutation/admin/unauthorized tenant access fail, private listeners and encrypted transport. | CPU application/owned deployment boundaries; provider control plane excluded |
| S15 | Billing/quota: valid authorized sandbox lifecycle, signatures/replay, double-charge/refund prevention, cancellation and entitlement transitions. | CPU fixtures now; chosen-provider sandbox after onboarding |
| S16 | Build/supply chain: exact images/source/SBOM/scan and secret-history evidence; dependency exploitability and effective runtime mitigations. | CPU artifact review; actual AI image/driver/runtime review later |
| S17 | Containers/host: non-root, mounts/capabilities/secrets, private admin/service endpoints and isolation of staging/production. | Actual workstation; no host/container escape exploit without separate bounded method approval |
| S18 | Operations: backup restoration, rollback, key revocation, alerts, emergency intake stop and recovery evidence. | CPU host/provider drills with explicit scope |
| S19 | Shopper image spool/cache: idle/crash/restart/retry/volume cleanup, training/logging/telemetry paths, wrong-tenant cache reuse. | Actual GPU/worker storage and runtime required |
| S20 | Queue/AI transport: mTLS authorization, token/queue isolation, worker failure containment, direct API versus SDK behavior. | Actual GPU service and queue deployment |
| S21 | Concurrent processing: four simultaneous jobs, no cross-image/tenant leakage, memory/fairness/quality containment and bounded stop. | Target GPU; separate quality/capacity gates remain required |

## Existing preparation — not independent closure

| Evidence reference | What it supports / limit |
| --- | --- |
| docs/application-security-task9-2026-10-25.md | Bounded two-tenant live-harness guard tests and CPU partial semantics; actual deployed run still pending. |
| docs/pre-workstation-verification-2026-10-25.md | Local API/web/security/dependency evidence at its recorded snapshots; not a fresh final image/runtime scan. |
| docs/privacy-retention-task10-2026-10-26.md | Local version-aware erasure/SQL/privacy fixes; actual scheduling/GPU volumes/processor copies remain open. |
| docs/backups-operations-task11-2026-10-26.md | Disposable restore/migration/revocation/drill preparation; host recovery and delivered alerts remain open. |
| docs/billing-preparation-task12-2026-10-27.md | Synthetic-provider real HTTP/SQL/quota checks; Razorpay provider integration deferred. |
| docs/shopify-embedded-staging-2026-10-27.md | 25 local HTTP/SQL/browser-adapter groups and production web checks; real App Bridge/install/catalog/theme/provider acceptance open. |
| docs/independent-security-task15-2026-10-28.md | Scope/engagement preparation only; no scan or independent verdict. |

Raw dated receipts remain under ignored runtime/launch-evidence/. Preserve their
original hashes and limitations; create fresh exact-release/deployment evidence
instead of relabelling past fixtures as a new assessment. Review Strix and the
legacy ZAP wrapper separately before execution; neither replaces the assessor.

Assessor deliverable must map applicable OWASP Top 10:2025, API Top 10:2023 and
ASVS 5.0.0 requirements to tests/evidence/exclusions. A category-level table is
not exhaustive standard coverage and must not be presented as certification.
