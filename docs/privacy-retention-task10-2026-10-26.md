# Task 10 — privacy and retention, 26 October 2026

Status: **local fixes and verification passed; deployed privacy acceptance
remains open**. Existing live AWS lifecycle evidence is preserved separately.
No live bucket, application database, provider permission or customer record
was changed during this task.

## Fixes

### API error-log image payloads

The API formatter recognized `person_image_base64` but missed equivalent names
such as `image_base64` and `personImageBase64`. A synthetic regression reproduced
the exposure before the fix; existing customer logs were not inspected.

`apps/api/src/lib/security.ts` now handles the common snake/camel/hyphenated
image-base64 forms, including garment/result fields and URL-safe base64.
Twelve new field/payload combinations pass, existing credential/URL/email/hash
redaction checks pass, and ordinary diagnostic error labels remain readable.
CI now explicitly runs the API log-privacy test; the existing repository gate
continues to require it. Raw request-body logging was not introduced.

### Expiry during idle AI service periods

Spool cleanup previously ran at initialization and during job activity. That
does not guarantee an expired orphan is revisited while the system is idle.
`transient_spool.py` now provides an asynchronous cleanup loop. The AI API starts
it at startup, checks every 60 seconds and cancels its task on shutdown. File
operations run outside the event loop. A failed sweep is retried on the next
cycle; its log contains only an error type, not a private filesystem message.

The configured age threshold is unchanged: 900 seconds by default. Under a
healthy running API, an expired file is eligible for the next approximately
one-minute sweep. This is not a guaranteed 15-minute deletion deadline. Service
downtime, storage errors and an unavailable API affect actual cleanup; the API
upload reaper separately runs every five minutes. Operator documentation now
states those limits. The existing public privacy notice already distinguishes
the age threshold from actual cleanup time, so no legal policy revision or
terms-document mutation was needed.

CPU tests create an orphan after the first sweep, observe its removal without
any request/job/model, preserve unexpired bytes, simulate a cleanup failure and
observe recovery, and verify cancellation. They also execute the real API
startup/shutdown handler bodies with a harmless fixture task, without importing
the model-loading API. That is lifecycle-glue coverage, not a full FastAPI/GPU
deployment test. Test filesystem threads are drained before restoring the real
spool configuration.

Only spool support, API lifecycle hooks and the corresponding AI test changed.
The evidence verifier removes exactly the new imports/declaration/hooks and
reconstructs the prior AI API module's SHA-256, including its original mixed
line endings. Other AI source, model/requirement pins, worker, preprocessing,
pipeline and inference settings match the prior evidence. Standard profile
SHA-256 remains
`b732cd2b227a34a9bdfb65ff08cbacb3abd87846be589ba1a58e98199a012762`.
Actual GPU quality/parity acceptance remains required.

## Verification results

All **14 final check commands passed**. The launch suite overlaps some other
checks; these are not fourteen independent public-launch gates.

| Evidence | Actual scope/result |
| --- | --- |
| API and AI log privacy | Synthetic credentials, URLs, image payloads and exception formatting passed; deployed log collectors/exporters were not tested. |
| AI transient spool | CRUD, path rejection, age expiry, idle removal, failure retry, cancellation and lifecycle glue passed on CPU with temporary files. Linux permissions and actual container volumes remain unverified by this run. |
| AI ingress / garment cache | Existing CPU regressions passed. No model inference or quality tuning occurred. |
| Storage erasure unit | 29 checks passed using loopback S3 XML and database test doubles, including failure/retry and replacement-reference protection. |
| Media inventory | Existing current/historical media classification and incomplete-listing controls passed. |
| Real local PostgreSQL | All migrations applied to a new disposable database. Actual retention preview, deletion, URL clearing, recent-file preservation, post-deletion retry, unsafe-path refusal, failed-deletion reference preservation and audit-chain checks passed. The existing fixture also exercises its session/CORS tests. |
| Versioned storage + PostgreSQL | Nine integration groups passed against disposable MinIO/PostgreSQL: initializer/versioning; hidden historical erasure before reference clearing; reference retry; real Object Lock refusal; disabled/suspended versioning refusal and subsequent safe erasure; concurrent-version protection; actual legacy-purge CLI preview/cleanup/retry with garment preservation; nonzero CLI/failure audit on lock denial; valid audit chain. |
| API build / launch / Standard contract | Passed; launch includes 95 boundary and 21 password checks. All 24 Standard settings and source/Compose guards pass. |
| Docker context privacy | Synthetic credential/media/weight exclusion tests passed using Docker's own matcher; no real private files were copied into that test context. |
| Changed-source secret scan | Gitleaks passed with the existing policy. This is not a new whole-history, dependency or release-image scan. |

The versioned integration's containers were removed by its `finally` cleanup;
the separate local database fixture was also removed. Only generated synthetic
bytes and fixture databases were purged. S3 compatibility-provider Object Lock
results do not establish AWS permissions or authorize governance bypass.

Earlier attempts remain under `attempts/`. A restricted Windows async test
stalled; only that identified test process was stopped, and a bounded permitted
rerun passed. An evidence preflight caught API line-ending differences before
its test sequence; the pre-existing API bytes were restored around the reviewed
additions before final verification. These attempts were not reported as passes.
The earlier twelve-command pass predates the idle-cleanup addition and remains
separate from the final fourteen-command evidence.

## Evidence binding

Ignored report: `runtime/launch-evidence/task10-20261026/report.json`.
SHA-256:
`5f43795ff51368dd0b39b4289687d45a42dbffc690315550bdac1b226fd542b3`.
It binds the Task 9 baseline, 486 source/config hashes, changed paths, verifier
hash, final log hashes, versioned-drill source/image/check records and cleanup.
The before-fix redaction failure is retained as `log-redaction-before.log` in the
same evidence directory and in the earlier-attempt archive.

The checkout remains dirty at base commit
`bfa3dc96eef9d392638e5331249d8026aed1d1cf`. This is working-tree/local evidence,
not a new clean-release, hosted-CI, image-scan or deployed-environment result.
The original 22 release-evidence gates remain present.

The [25 October live AWS drill](aws-staging-storage-verification-2026-10-25.md)
already proved erasure/retry/historical-version behavior for six approved
synthetic versions in the staging bucket. It was not rerun or extended here.
Its scope does not replace the database-reference and local integration evidence
above, or the remaining actual full-stack checks below.

## Remaining acceptance

- Deploy the exact reviewed artifacts to the workstation. Observe the actual
  fifteen-minute review-retention job, five-minute upload reaper and idle spool
  timer, including failed cleanup, retries, restart and downtime recovery.
  Verify backlog handling, alert delivery and responsible operators.
- Verify actual Linux/container identity, ownership, private mounts, access,
  at-rest protection, replicas/backups and restore behavior. Test normal,
  failed, interrupted and queued GPU jobs against their real spool lifecycle.
- Run the real reference/media inventory and audit verification on the approved
  synthetic staging dataset. Never interpret permission denial as absence.
  The saved staging IAM policy permits only `garments/`, `tryon-review/` and
  `staging-verification/`; it does not cover the verifier's legacy `session/`
  and `outputs/` inventory/purge scope. A separately reviewed identity/scope is
  needed before claiming that full live check; no AWS grant was broadened here.
- Inspect actual API/web/AI/proxy/observability exports for private payloads and
  verify operational log retention/redaction. Confirm the effective runtime
  retention settings and correlate consent/non-retention events to tested jobs.
- Obtain qualified privacy/legal approval for the published retention policy,
  processors, rights handling, backup exceptions and retained business/audit
  metadata. Automated tests do not establish legal compliance.

Task 10 remains open for those deployment, GPU and reviewer obligations.
