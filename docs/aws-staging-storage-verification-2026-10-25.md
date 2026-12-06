# Staging storage verification — 25 October 2026

Status: owner-approved **staging-only lifecycle drill passed**. Six synthetic
text data versions were uploaded, read/verified and permanently erased across
three exact keys; one test-created marker was removed after proving that the
application eraser preserves it. Final inventories contain no versions/markers
for those keys. No existing/customer data, policies, application code or
Standard CatVTON configuration changed. Live production isolation remains open.

Later follow-up: the owner requested a [replacement production bucket](production-storage-replacement-2026-10-25.md).
It now exists, and live staging-role GetBucketLocation, GetBucketVersioning and
zero-result listing requests against it all returned `403 AccessDenied`.
Production metadata/listing denial now has an existing tested target. Broader
object, write/delete and production-runtime isolation checks remain open. The
historical missing-target results below refer to the intentionally deleted bucket.

## Executed drill and result

The owner explicitly approved the reviewed upload/read/permanent-erasure scope
on 25 October. Before mutation, three HEAD requests for the exact empty test
keys returned `404 NotFound`, confirming compatibility with the application's
absence check under this role. No permission change or 403-as-absence fallback
was introduced.

Execution used the exact reviewed plan digest plus the explicit acknowledgment
of the intentionally deleted production target. It authenticated as the expected
role/account, with 899 seconds left in its temporary session, and repeated
metadata, prefix, and root/outside-prefix denial checks before writing.

| Live check | Result |
| --- | --- |
| Encrypted uploads | Two generated text versions per key, six total; request and response used AES256, each body <=1 KiB. |
| Historical access | The first test version under each prefix was retrieved and its exact text verified. |
| Ordinary delete | One review-key marker was created; historical data remained for explicit erasure. |
| Actual application eraser | `eraseStoredObjectVersions` removed exactly two data versions for each key. No substituted deletion routine. |
| Repeat erasure | Returned zero deletions for all three keys. |
| Erased version access | GET of each of the six known version IDs failed with `404 NoSuchVersion`. |
| Marker behavior | The application preserved the review delete marker; the drill then deleted only that self-created marker ID. |
| Final inventory | Each exact test key had no remaining data versions or delete markers. |
| Production limitation | Former bucket still returned `404 NoSuchBucket`; `productionIsolationVerified=false` and the incomplete check remain in the passing staging-lifecycle result. |

The guarded client processed 64 requests. Additional fixed preflight/identity
requests are outside that counter. Credentials were never printed or persisted.
All three synthetic keys were drained before erasure. This is evidence of
completed S3 data lifecycle behavior, not scheduled retention or full application
privacy acceptance.

Execution evidence under ignored `runtime/launch-evidence/`:

- `aws-storage-head-preflight-20261025.json`
- `aws-storage-drill-20261025.json`
- `aws-staging-storage-verification-execution-20261025.json`

## Follow-up after owner console sign-in

The signed-in console for account `323965931786` displayed exactly one general
purpose bucket across all AWS Regions, with no name filter: the new staging
bucket. The recorded production bucket was absent.

CloudTrail event `69b76a36-c91c-47fb-9587-fa2af6ef0cca` records a successful
`DeleteBucket` for the exact former production bucket at **24 October 2026
03:20:28 IST** (`2026-10-23T21:50:28Z`), in `ap-south-1`, HTTP 204, no error.
The recorded principal is the account root identity, with a browser-like user
agent. This does not attribute the action to a particular person or tool.
The session record's `mfaAuthenticated` field is `false`; that field does not
establish the account's current MFA configuration. A separate current IAM
dashboard check reports **Root user has MFA** and **Root user has no active
access keys**; no security setting was changed. The owner directly confirmed
on 25 October: **“Yes, I intentionally deleted it.”** This resolves intent
without attributing the event from CloudTrail alone. No bucket restoration/recreation or credential
change was performed.

This contradicts the earlier blanket statement that the existing bucket was
preserved. Treat that preservation claim as **disputed**, not verified. The
initial assessment described the bucket before this event; staging creation
was later at 03:24:15 IST. Existing deployment consumers, what previously
occupied the bucket, and whether any old deployment still references it remain
unverified. The owner has confirmed initiating intentional deletion.

Current inventory and sanitized deletion evidence:

- `runtime/launch-evidence/aws-bucket-inventory-20261025.txt`
- `runtime/launch-evidence/aws-bucket-inventory-20261025.png`
- `runtime/launch-evidence/aws-former-production-deletion-summary-20261025.json`
- `runtime/launch-evidence/aws-current-root-security-20261025.json`

The saved deletion summary omits access-key identifiers and source IP. The live
production-denial gate remains unverified: an absent bucket is no valid target
for that test. Do not recreate a production bucket just to make a check pass.

## AWS IAM simulation result

Principal mode loaded the existing staging role, its attached
`DrapixAICpuStagingStorage` policy and the same selected permissions boundary.
No custom policy or resource policy was added. For `s3:GetBucketVersioning` on
`arn:aws:s3:::drapixai-prod-assets-323965931786-ap-south-1-an`, region
`ap-south-1`, AWS returned **Denied — Explicitly denied by a permissions
boundary**. The explanation identifies the boundary statement at lines 3–12,
the reviewed `DenyS3OutsideTheStagingBucket` statement.

This is a policy simulation for one action/resource, not a live S3 request,
general proof of all read/write/delete decisions, or recovery of the deleted
bucket. No permissions were changed. The live production-isolation gate remains
open. [AWS documents simulator limitations](https://docs.aws.amazon.com/IAM/latest/UserGuide/access_policies_testing-policies.html).

Evidence:

- `runtime/launch-evidence/aws-storage-production-simulation-20261025.txt`
- `runtime/launch-evidence/aws-storage-production-simulation-20261025.png`

## Observed read-only results

The diagnostic reverified the official helper checksum and AWS Authenticode
signature, loaded only the exact Windows certificate selector/named profile,
and obtained a 15-minute session. Regional STS confirmed account `323965931786`
and the `drapixai-cpu-staging-storage` role. Ambient AWS credentials/endpoints
were ignored; no credentials were printed or saved.

| Check | Observed result |
| --- | --- |
| Staging metadata | Bucket location `ap-south-1`; versioning `Enabled`. |
| Approved prefixes | Zero-result object listings accepted under all three prefixes. Exact newly generated drill keys had no data versions or markers. No existing object contents or names were enumerated. |
| Root listing | `403 AccessDenied`, with MaxKeys 0. |
| Outside-prefix listing | `403 AccessDenied` for `not-authorized/`, with MaxKeys 0. |
| Recorded production bucket | GetBucketVersioning returned `404 NoSuchBucket` for `drapixai-prod-assets-323965931786-ap-south-1-an`. This is **not** an isolation pass. Confirm the exact current bucket using the owner's console before retesting. |

The first run failed the expected-production-denial assertion without diagnostic
detail. A second read-only run recorded sanitized status/error labels and exposed
the 404. Neither run performed writes. Earlier AWS assessment records are
historical; the 404 does not establish that the bucket was deleted or renamed.
The browser console was initially signed out. The owner has since signed in;
the follow-up above records the resulting evidence.

A fresh read-only run after owner confirmation passed the staging checks again.
It records `stagingReadOnlyPassed=true`, `productionIsolationVerified=false`
and `NoSuchBucket` as `target-unavailable`, never as AccessDenied. Its nonzero
exit intentionally reflects the incomplete production-isolation check.

Evidence under ignored `runtime/launch-evidence/`:

- `aws-storage-read-only-initial-20261025.json`
- `aws-storage-read-only-20261025.json`
- `aws-storage-drill-plan-20261025.json`
- `aws-storage-drill-preparation-20261025.json`

## Approved disposable-object plan

Target only: `drapixai-cpu-staging-323965931786-ap-south-1`, Mumbai, expected owner
`323965931786`. Fixed run ID:
`p0-storage-20261025-1f1e4451-65aa-494e-87a6-d84e8ffdeebf`.

Exactly three keys, each ending `/<run ID>/probe.txt`, under `garments/`,
`tryon-review/`, and `staging-verification/`. Upload at most two versions per key
(six total), each <=1 KiB of generated test-only ASCII text, with explicit
AES256 encryption. No images, customer data, private code, or account records.

The executed drill read the first test version, created one delete marker
on the review key, then invoked the application's actual
`eraseStoredObjectVersions` routine. It verified six data versions were erased,
historical version GETs returned NoSuchVersion, retry was idempotent, and the
routine preserved the marker. It removed only that test-created marker and
verified the exact keys had no remaining versions/markers. Permanent erasure applies
only to these disposable test versions. Normal AWS request/storage charges
apply; no paid service or infrastructure upgrade is included.

Plan SHA-256:
`b105eb99a6c4d0e97da51fac3ba2772010fb9da6c75d8062481d9886f24da555`.

`deploy/scripts/staging-storage-drill.mjs` defaults to no execution unless an
explicit mode is supplied. `--plan` performs no network requests and refuses
overwriting a plan. `--read-only` has no mutation path. `--execute` additionally
requires the exact plan digest and validates identity and all staging read-only
checks. Unexpected production success, redirects, or other errors still stop
execution. Because the owner-confirmed deleted bucket cannot serve as a live
denial target, an additional
`--acknowledge-confirmed-deleted-production` switch and the saved owner
confirmation are required to run a **staging-only** lifecycle drill with that
specific 404. The result retains `productionIsolationVerified=false` and an
explicit incomplete check; it cannot close the production gate. The digest is an execution guard,
not a substitute for owner approval.

The eraser receives a restricted client proxy. It rejects wrong buckets/keys,
unknown data/marker version IDs, governance bypass, bulk operations, unexpected
commands, foreign inventory entries, and excess writes/requests. Every data
version authorized for deletion must have been returned by this run's own PUT.
On failure, stop and save known created IDs; no broad automatic cleanup or
permission relaxation. Review before any recovery action.

Local validation: Node syntax passed and **8/8 offline tests passed**, including
the real application eraser through the guard. Tests cover scope tampering,
pre-transport rejection, bounded encrypted fixture uploads, owned-version-only
deletion, invalid inventory, marker ownership, idempotent erasure, and rejection
of a missing target as isolation proof. These are
not live S3 erasure evidence.
The offline test command is wired into `launch-readiness.yml`; no hosted CI
run or release-artifact acceptance is claimed. Separate live results are above.

## Acceptance boundaries

Production access denial remains unresolved until an existing target is
confirmed and returns AccessDenied; the recorded bucket is confirmed deleted,
and the one-action simulation above is supplementary evidence. Live positive
object permissions, version erasure, retry and test-key cleanup passed within
the approved staging-only scope.
Database-reference cleanup, scheduled retention timing, alert/restore/revocation
drills, TLS negative checks, replica/backup erasure, deployed tenant isolation,
Linux authentication, and GPU spool tests remain separate open gates.

AWS documents that ordinary deletion in a versioned bucket creates a marker;
permanent data removal needs specific version deletion. See
[AWS version deletion](https://docs.aws.amazon.com/AmazonS3/latest/userguide/DeletingObjectVersions.html)
and [S3 condition keys](https://docs.aws.amazon.com/AmazonS3/latest/userguide/amazon-s3-policy-keys.html).
