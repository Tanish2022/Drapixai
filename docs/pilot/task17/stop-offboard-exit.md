# Stop, offboarding and pilot exit

**Prepared runbook and unsigned decision worksheet.** No real incident,
withdrawal, deletion, paid conversion or founder sign-off is evidenced here.

## Stop conditions and response

| Trigger | Immediate scope / response |
| --- | --- |
| Suspected cross-tenant access, unauthorized photo/asset use, compromised key or exposed private media | Stop the affected intake/access; assess whether shared infrastructure requires pausing all pilots. Restrict evidence, invoke the approved security/privacy incident process and notify the named internal owners. |
| Published/served output below approved quality, warning leakage, wrong product/identity or unacceptable visual defect | Block the affected product/flow, preserve minimal metadata and approved temporary evidence, investigate and require visual/technical review before resuming. |
| OOM/restarts, lost/duplicate jobs, instability, absent monitoring, exceeded budget/quota or ineffective cap | Pause new submissions at the necessary scope; reconcile queued/in-flight jobs and usage, then diagnose. Do not lower thresholds or silently switch models/plans. |
| Failed retention/deletion, unsafe logs, missing/expired permissions or a material scope/configuration change | Hold affected processing until the responsible reviewer approves the correction and evidence. Do not claim deletion while retries or versions remain. |
| Participant withdrawal, merchant stop request or end of the approved window | Disable new work and permissions as appropriate; acknowledge through the agreed channel and start the approved offboarding workflow. |

An ordinary safely rejected attempt is still counted and reviewed; it is not
automatically a whole-service incident. Repeated rejection/failure thresholds
must be agreed before activation. A serious safety/security/rights breach cannot
wait for a weekly review or be offset by favorable aggregate feedback.

Use the already reviewed [security operations](../../security-operations-runbook.md)
and [backup/operations](../../backups-operations-task11-2026-10-26.md) procedures
for bounded intake disable, access revocation, incident escalation and recovery.
Approved critical internal alert routing is admin and support; delivery/coverage
must actually be verified. This document does not send alerts or establish a
response SLA. External legal reporting/notification decisions belong to the
appointed qualified reviewers under the applicable incident plan.

## Resume only after evidence

Record affected pilot/product/release, start/stop timestamps, minimal incident
reference, job/usage reconciliation, cause, fix and exact new artifacts. Retest
the relevant positive and negative controls, quality and cleanup. Obtain the
same responsible scope approvals and merchant confirmation where needed.
Restore only the certified limits. Do not silently reuse an old approval after
a material change or claim a rollback image is safe without compatibility proof.

## Offboarding checklist

| Step | Required evidence / owner |
| --- | --- |
| Confirm request and scope proportionately | Authorized request reference, affected merchant/participant/products and agreed response route; no unnecessary ID collection |
| Stop new processing | Intake/product/widget disable readback; revoke relevant pilot access/tokens/keys and stop new scheduling/sync; preserve unrelated merchants |
| Handle in-flight work | Cancel/drain through the approved workflow, reconcile jobs/usage and verify no late write or refreshed credential restores access |
| Remove integration access | Authorized merchant reviews uninstall/theme/page change or SDK removal; verify provider/token revocation and catalog/webhook lifecycle; no unapproved whole-store changes |
| Apply approved retention/deletion | Enumerate the exact authorized scope, remove required object versions/delete markers/caches/spool, clear references and verify cleanup/retries with the deployed eraser |
| Reconcile replicas/providers/backups | Record expiry/deletion or lawful hold, restore tombstones and provider confirmation; distinguish pending backup expiry from completed deletion |
| Handle research and support records | Apply category schedules and withdrawals; remove identity mapping when permitted, keep only justified restricted business/security records with purpose/period |
| Confirm outcome | Plain-language record of what stopped, what was deleted, what remains with reason/expiry, unresolved work/owner/date and contact; never promise universal immediate erasure |
| Optional continuation | New affirmative paid-plan agreement through the approved provider and policies; no automatic pilot charge or paid subscription created by a spreadsheet edit |

These are instructions for the future authorized scoped workflow, not permission
to purge a bucket, database, mailbox or another participant's data now. Use
reviewed identity/object boundaries and reconcile failure/retry/restore paths.
Do not delete audit, consent or legally required records merely to make an
offboarding checkbox pass. Qualified reviewers decide the applicable exceptions.

## Per-merchant exit decision

The sponsor, merchant authority and relevant reviewers complete an exact-scope
record. Choose **HOLD**, **REMEDIATE AND RETEST**, **END/WITHDRAW**, or
**RECOMMEND NEXT LIMITED PHASE**. All are blank/pending in this packet.

Required before a recommendation:

- Actual approved participation, products, purposes and image/model permissions;
  signed documents/consent references and account-assent evidence.
- Exact commit, deployed API/web/AI image digests, Standard/model/config hashes,
  host/device/capacity and effective operating limits.
- Reconciled all-attempt metrics, human visual results, task completion and
  assistance, latency, failures/rejections, support effort/cost and agreed
  thresholds met. No cherry-picked subset or averaged quality pass.
- Scope-specific security/privacy/retention/isolation, consent, pause/uninstall,
  withdrawal and deletion evidence, and any independent remediation/retest.
- Complete issues with severity, owner, due date and authorized risk decisions;
  no unresolved critical/high security findings, missing rights or unexplained
  retained media. A pending required check produces HOLD.
- Whether the merchant wants to continue, withdraw or discuss a separately
  purchased plan; exact any approved early-partner benefit, without forcing
  positive feedback or public endorsement.

No testimonial/logo/case study is published by an exit recommendation. Obtain
separate permission for the exact content, incentive disclosure and context.
Keep unrestricted results aggregate/de-identified and avoid small-group details
that identify a person. Anonymization must be assessed, not assumed from IDs.

## Final public-launch decision

`controlled-pilot-approval` remains **PENDING** until actual controlled-pilot
exit evidence and the founder's exact-commit go-live record exist. The founder
does not waive the other 21 original gates or the additional four-request
requirement. Check the full [P0 plan](../../p0-execution-plan.md) and
[release policy](../../security-release-gate.md) before a public decision.

If the release changes after the pilot, document impact and repeat the affected
tests/review/pilot coverage before reusing evidence. Preserve historical reports
with their original scope; don't relabel the preparation receipt as live proof.
