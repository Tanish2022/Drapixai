# Engagement scope and rules — unsigned worksheet

Prepared 28 October 2026. **NOT AN AUTHORIZATION TO TEST.** Required fields below
must be completed/reviewed by the company and assessor before live activity.
No signatures, dates of execution, granted access or approved targets are implied.

## Engagement identity and authorization

| Required field | Current status |
| --- | --- |
| Company | DRAPIXAI SOFTWARE SOLUTIONS LLP |
| Authorized company signatory | To be named by founder |
| Independent assessor / organization / qualifications | Unappointed |
| NDA, contract, approved data handling and fee terms | Pending company agreement |
| Authorization/change reference | Unassigned |
| Exact release commit and immutable web/API/AI image digests | Pending clean release/deployment; current dirty checkout is not the signed release |
| Exact canonical HTTPS origins, route prefixes and target ownership | Pending deployed staging and written scope; examples/proposed DNS are not targets |
| Start/end in UTC, assessor source IPs, approved tool/image versions | Pending; agree a short initial window and technical egress allowlist |
| Incident/stop contact and alternate, monitored channel | Named people pending; admin/support were selected for alert routing, not proof of staffed coverage |
| Aggregate request/concurrency ceiling, per-probe bounds | Must be agreed/enforced at runner and edge before activity; no load test by default |
| Rollback/restore, token revocation, synthetic-data cleanup | Demonstrate on staging before execution |

## Proposed scope, only after authorization

Company-owned staging web/BFF/API, SDK integration on a synthetic merchant host,
application-mediated database/storage boundaries and the staging deployment's
operator-access/network configuration. Review source/config and redacted build/
scan artifacts without exporting secrets or real shopper/customer data.

Explicitly enumerate permitted auth/account/terms, catalog/upload, public API,
storefront-token, Shopify embedded/proxy/webhook and test-billing endpoints.
Routes to webhooks must use synthetic signed payloads on the company staging
endpoint; production events must not be replayed. Check provider sandbox/dev
flows only under separately recorded relevant provider rules and owner grant.

CPU intake stays disabled. Empty/negative intake checks must prove expected
paused behavior. There is no permission to enqueue inference, download models,
alter quality settings, write into real garment/customer prefixes or enable a
public GPU listener.

## Test identities and data plan

| Identity / asset | Preparation and intended boundary |
| --- | --- |
| Merchant A and B | Separate synthetic accounts/workspaces, accepted current terms, distinct domains/products/garments and bounded quota. Verify own-resource success before bidirectional denial. |
| Merchant A secondary session | Test revocation/logout/password-reset and cross-session behavior with short-lived credentials. No real password/OTP in reports. |
| Operator / ordinary user | Separate roles; operator MFA privately provisioned. Compare authorized administrative behavior with denied user access. Do not bypass live MFA or expose enrollment/recovery material. |
| Manual/dashboard/server API keys | Distinct permitted kinds/scopes; issue test-only keys through approved setup and revoke at exit. An app user identity is not cloud/database administrator access. |
| Storefront A/B tokens | Product/domain/tenant-bound valid, expired and revoked cases; identifiers and receipts only in redacted report. |
| Shopify test owner/staff + two shop contexts | Synthetic/local adapters first. Real Dev store owner grant and an additional authorized test-shop context are still required for provider-side cross-shop evidence. One store alone does not prove two-store isolation. |
| Billing | Chosen-provider sandbox only when available. Razorpay onboarding remains deferred; synthetic Stripe adapters are not Razorpay acceptance. No live charges/refunds. |
| Photos/garments/uploads | Rights-cleared synthetic fixtures, no actual shoppers/minors, no arbitrary remote image sources or executable payloads. Use inert bounded malformed-format fixtures for parser checks. |
| Storage | Test-only prefixes/objects; no real content. Permanent/versioned erasure needs a separately approved exact-key drill and recovery-aware cleanup. |

No live accounts or persistent credentials were created for this worksheet.
Provision credentials privately after scope approval, keep them outside Git and
the prompt/transcript, limit permissions/lifetime, and revoke them after testing.

## Exclusions and prohibited actions

- Production, merchant/customer storefronts/data, unrelated domains/IPs and any
  cloud/email/database/DNS/GitHub/Shopify/payment provider control plane. Company
  account ownership does not grant permission to attack those services.
- Denial-of-service, unbounded fuzzing, brute force, queue flooding, resource
  exhaustion, mass email/reset notifications or GPU load. Capacity testing has
  its own bounds and separate authorization.
- Social engineering, phishing, employee targeting, persistence/backdoors,
  unreviewed exploit software, filesystem destruction or data exfiltration.
- Permanent deletion, permission broadening, public exposure, disabling logging/
  MFA/TLS/safety controls, production credential rotation or financial actions.
- Following redirects or SSRF probes into third-party/private services. SSRF
  checks require a company-owned canary/controlled adapter and exact scoped
  egress rules; do not contact metadata endpoints or sweep internal networks.
- Sending source, tokens, vulnerabilities or reports to external LLM/scanning/
  tracing services without specific approved data-processing terms and scope.

## Run bounds and stop conditions

Approved authorization must name the numeric aggregate requests/second,
concurrency, total requests, timeout and run deadline. The existing deterministic
harness has its own stricter caps; a manual engagement is not authorized to
override them. No runnable target or permissive default is supplied by this plan.

Monitor health, authentication/rate signals, queues, storage, database and alert
delivery during the window. Stop immediately on unexpected production routing,
real customer data, target/redirect drift, privilege escape, unbounded requests,
provider impacts, unexpected writes, elevated failures or availability/resource
degradation. Preserve minimal evidence, revoke assessor credentials/egress and
notify the named incident owner via the agreed private channel. Do not keep
exploiting to increase impact. Resume only under renewed reviewed authorization.

## Evidence and completion

Capture expected versus actual outcomes, successful own-resource controls,
request correlation IDs, UTC times, exact release/artifact hashes and permitted
synthetic identifiers. Denial is not a pass if the application was unavailable
or the credential/control was invalid. Distinguish FAIL, PASS, NOT TESTED,
BLOCKED and NOT APPLICABLE with rationale. CPU-only checks remain partial.

Use encrypted restricted storage for raw evidence, tightly control tester access
and retention, redact credentials/person images/provider URLs and confidential
source from shared reports. Close with credential revocation, approved synthetic
cleanup, monitoring readback and a signed scope/coverage/retest report. Do not
mark the original launch gate PASS from this worksheet or a scanner summary.
