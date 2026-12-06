# Pilot activation evidence and stage decisions

**UNSIGNED / NOT AUTHORIZATION.** Copy a blank record per approved pilot into
restricted storage. Pending, missing, expired or out-of-scope evidence means
**HOLD**, not implied approval. Only authorized humans can approve their scope.
This document is a process checklist, not an implemented runtime access guard.

Stages: research lead → contact authorized → discovery agreed → qualified →
agreement/permissions complete → readiness reviewed → private active → paused,
withdrawn or exit reviewed. Track declined/suppressed separately. No stage is
inferred from an email delivery, local fixture pass or verbal interest.

## Required before private inference

| Check | Required evidence | Approver / status |
| --- | --- | --- |
| Participant and purpose | Named merchant authority, approved private audience, eligible products and exact scope | Business sponsor — pending |
| Rights and agreements | Commercial model/supporting-model permissions for this use, garment/person permissions, agreement/DPA and notices | Qualified legal/privacy reviewer — pending |
| Named responsibilities | Technical/support/retention/incident leads, independent security and visual reviewers; staffed coverage/backup contact | Sponsor + responsible people — pending |
| Exact deployed release | Clean approved commit, API/web/AI image digests, model/Standard profile hash and deployment/config evidence | Technical reviewer — pending |
| Host and isolation | Delivered workstation acceptance, private HTTPS/operator access, MFA, least privilege, distinct tenant/storage/queue/secrets, no public DB/Redis/GPU/admin | Technical + security reviewers — pending |
| Application and independent security | Working positive controls and tenant denials, auth/session/token/upload/abuse controls, scoped independent GPU/edge review/remediation/retest; no unresolved high/critical issue | Independent security reviewer — pending |
| Data handling | Effective consent, access, logs, all-version object/spool/reference cleanup/retries and withdrawal tests; approved schedules/recipients/backup handling | Privacy + technical reviewers — pending |
| Quality and limits | Actual Standard outputs, direct/SDK parity, rights-cleared quality cases, named visual review, latency/memory/failure/isolation proof for the approved operating cap | Technical + visual reviewers — pending |
| Store-specific behavior | Real approved install/domain/product mapping, private theme/page, browser/keyboard/mobile journey, uninstall/rollback and safe failure | Merchant authority + technical reviewer — pending |
| Caps and no-charge behavior | Explicit result/attempt/rate/concurrency/cost caps, real enforcement and no-charge/stop-at-cap proof; no automatic conversion/overage | Sponsor + technical reviewer — pending |
| Operations | Delivered alerts, tested intake pause and resume, key revocation, rollback/restore, worker/dependency failures and documented monitoring | Technical/support leads — pending |
| Measurement and stop rules | Approved denominators, thresholds, review methods, dates, permitted evidence, ownership and stop/offboard plan | Sponsor + reviewers — pending |

Resolve each item for the **actual bounded pilot scope** before activation. The
full public launch is not a prerequisite for a properly approved private pilot,
and the pilot's own exit gate cannot be a circular entry requirement. Any
irrelevant control needs a qualified, documented applicability decision; a test
that remains required cannot be waived by calling the trial “small” or “free.”
Keep the [original gates](../../../deploy/launch-gates.json) and
[four-request criteria](../../p0-execution-plan.md) intact for public launch.

## Operating limits — fill before approval

| Field | Value |
| --- | --- |
| Pilot/workspace/store/domain IDs and release/config evidence references | Pending |
| Approved product IDs and asset/participant manifest references | Pending |
| Private access list and allowed participant countries/audiences | Pending |
| Start and end in UTC; readable local timezone | Pending |
| Staffed test/support windows, escalation, coverage and backup operator | Pending |
| Successful-result allowance and counting rule | Pending |
| Total attempts, retry policy, request rate, queue and concurrency caps | Pending |
| Cost ceiling and daily operator review | Pending |
| Retention schedule/cleanup evidence and withdrawal contact | Pending |
| Written participant offer/benefits and no-charge entitlement proof | Pending |

Reject new work at the agreed cap; do not silently issue charges, switch a paid
plan, bypass rate limits or lower quality. If pilot entitlements/caps cannot be
enforced and observed in the deployed application, hold activation until that
implementation is reviewed and tested. A manually completed document does not
implement these controls. The agreed evaluation window starts only when usable;
record outages, extensions and scope changes with the merchant.

The initial proposal is one active merchant and a conservative **measured and
approved** concurrency cap. It is not approval to run four jobs. The existing
Standard profile remains unchanged. The separate three-tenant gate and user-
required four-request certification (including 100 groups/400 requests, each
output >=0.95, no warnings, visual review and isolation) remain open. Use no
more capacity than actually certified for the pilot. Never call four accepted
requests a validated four-item GPU batch.

## Extra approval before any live storefront audience

Private test completion alone does not authorize live shoppers. Record the
specific merchant domain/theme/page and platform/distribution authority,
qualified legal/privacy/guardian/transparency review, effective consent and
accessible notices, production isolation and security scope, certified capacity,
operational staffing, rollout/rollback and explicitly authorized audience/window.
Record the merchant and sponsor decisions separately. No live storefront
activation is authorized or performed by Task 17.

## Approval record

Each responsible person records identity/role, precise scope, date/time,
commit/image/config evidence, remaining applicable risks and decision: HOLD,
REJECT or APPROVE LIMITED PRIVATE SCOPE. Unresolved critical/high security
findings or missing image/model permissions force HOLD. Medium risks require an
authorized owner, rationale and due date; acceptance is not evidence that an
untested control passed. A changed artifact, rights scope, audience, limit or
material configuration requires impact review and renewed approval before use.
