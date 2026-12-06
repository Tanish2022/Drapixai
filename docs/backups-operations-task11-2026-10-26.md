# Task 11 — backups and operations, 26 October 2026

Status: **local hardening and drills passed; deployed operational acceptance
remains open**. No real database was restored, production credential revoked,
application release rolled back, SMTP credential installed or notification sent.

## Fixes

### Independently expected backup checksum

The restore tool checked the archive catalog and target database but did not
compare the archive against an independently recorded expected digest. The new
regression reproduced a successful restore without that expected digest inside
an owned disposable database. No customer backup was involved.

`restore-postgres-backup.sh` now requires `DRAPIXAI_EXPECTED_BACKUP_SHA256` and
rejects missing/wrong values before connecting to the target. It then preserves
the existing database-name, environment, approval, destructive confirmation,
archive-catalog and single-transaction controls. A deliberately altered archive
that still passes `pg_restore --list` is now rejected by checksum. The expected
digest must come from trusted approved evidence, not the candidate file itself;
keep the backup immutable/read-only during the operation. A hash alone does
not authenticate an untrusted backup or establish the correct provider account.

### Private bounded metrics and mounted-route counting

The former metric path normalizer retained arbitrary nonnumeric identifiers
and created a new counter entry per path. A synthetic identifier regression
reproduced that exposure. This was not an inspection of historical telemetry or
a demonstrated production denial-of-service incident.

Metrics now use Express's registered route template, static known mount names
and an unmatched-path bucket. HTTP method/status values are bounded; at most
1,024 detailed HTTP series are retained. Overflow is counted separately and
does not suppress global authentication or rate-limit counters. Existing
endpoint handlers and permissions are unchanged.

The real loopback fixture also caught that `req.path` at response completion
can be relative to a mounted router. The server now uses the original path only
to classify static mounts/authentication counters, discards its query string,
and exports the registered template. Lower/uppercase mounted authentication
requests count correctly; private resource identifiers do not become labels.

### Pending migration history decision

The migration wrapper previously exited on any nonzero pre-status. Prisma
uses exit code 1 for pending migrations as well as errors; this is described in
the [official CLI reference](https://www.prisma.io/docs/orm/v7/reference/prisma-cli-reference#migrate-status)
and was reproduced with the actual installed CLI and an empty owned database.

The wrapper now requires an exact clean release commit and independently checks
the actual public-schema migration ledger and local SQL hashes before and after
the diagnostic status command. Failed/in-progress, unknown, duplicated,
checksum-changed or non-prefix history is rejected. Existing unbaselined data
is rejected; an empty database may initialize. A nonzero diagnostic can proceed
only for stable verified pending history; other status codes/errors remain
blocking. Source/history changes between snapshots stop the migration. After
deployment, ledger verification must show zero pending migrations and the final
status must succeed. No blanket `|| true`, reset or `migrate resolve` bypass was
added.

This is a migration-ledger/checksum guard, not a full schema-drift detector.
It currently supports this project's public schema. Host/provider identity,
backup authenticity, reviewed migration effects and recovery compatibility
still require separate operational verification.

## Actual results

All **16 final check commands passed**; counts overlap with the launch suite.

| Drill | Verified scope |
| --- | --- |
| Backup/restore | Seven groups: custom-format two-tenant backup; wrong target/approval/confirmation/environment and missing/wrong digest refusal without mutation; catalog-valid altered backup refusal; invalid catalog refusal; injected late failure rolls back schema/data/audit/sequence changes; successful restore preserves audit UPDATE/DELETE/TRUNCATE protections; own container/volume cleanup. PostgreSQL image is digest-pinned and actual image ID is recorded. |
| Restore timing | The tiny synthetic successful restore phase took **606 ms**. This excludes provisioning and other checks and is not a production RTO, RPO or capacity result. |
| Migration guard, actual PostgreSQL/Prisma | Five groups passed, including pending status exit 1, actual application of all release migrations, verified post-state, unbaselined-data refusal and transactional failed/checksum/unknown-history controls. Only fixture ledger mutations were rolled back; source migrations were not changed. |
| Migration shell wrapper | Eight scenarios passed using offline tool adapters: pending and already-ready paths; rejection of bad/changed history, bad status, unexplained status 1, dirty source and wrong release. This tests the real shell control flow, not a complete host migration with real backup tools. |
| Emergency intake HTTP | Actual middleware/metrics helpers in an owned Express fixture rejected paused generation with 503/Retry-After/paused header while health, usage and metadata reads remained available. Synthetic resume/pause agreed with metrics; no model or real inference was invoked. |
| Metrics privacy/cardinality | Thousands of unknown paths aggregate; registered parameter templates exclude identifiers; 1,024-series cap and overflow accounting work; security totals survive overflow; mounted authentication counts work. |
| Credential/session revocation | Existing storefront-token tests passed with synthetic cryptography/key-state adapters. Nine real production-mode HTTP auth checks passed with owned PostgreSQL/Redis, including password-change/recovery revocation and logout. These do not revoke real company keys or prove secret-manager rotation. |
| Alert recipient example | YAML and recipient/TLS contract checks passed. No `amtool`/Alertmanager runtime, SMTP handshake, notification delivery or human acknowledgement was tested. |
| Build and regressions | API compilation, intake policy, launch suite (including 95 boundary and 21 password cases), shell LF/syntax, Standard contract and changed-source Gitleaks passed. No new whole-history, dependency, container-image or hosted-CI result is claimed. |

The restore fixture uses synthetic audit rows to test round-trip data and
immutability; it does not establish restored audit HMAC-chain validity. Actual
recovery must verify that chain using the retained verification keys. All owned
drill containers were removed; no application volumes were reset.

Early before-fix failures remain as `metrics-before.log` and
`restore-before.log`. An intermediate HTTP fixture exposed the mounted-path
counting issue and was corrected before final verification. An offline wrapper
attempt needed Git Bash fixture-PATH conversion; it did not touch a database.
These attempts are not passing evidence.

## Alert recipients and operator decisions

The owner selected **admin@drapixai.com and support@drapixai.com** for critical
alerts. The inactive prepared example is
`deploy/monitoring/alertmanager.email.yml.example`; the existing webhook example
was preserved. It requires authenticated SMTP with TLS/certificate validation
and a separately managed password file. Message bodies contain only alert name
and state, excluding arbitrary annotations, request bodies and customer labels.
It follows the [Alertmanager configuration reference](https://prometheus.io/docs/alerting/latest/configuration/).
It still requires the chosen runtime's config/template validation, a dedicated
approved sending credential and an authorized controlled delivery test.

| Operational decision | Current state |
| --- | --- |
| Critical email copies | Both admin and support selected; configuration prepared, inactive |
| Human monitoring owner / coverage | Names and response coverage not confirmed; mailboxes alone are not 24/7 paging |
| Backup operator / second-person approver / escalation | Unassigned or not verified |
| Production RPO / RTO / backup retention | Owner approval and production-sized measurements required; no SLA invented |
| Recovery identity / off-host encrypted storage | Must be provisioned and independently tested; no existing AWS grant broadened |

The runbook now uses the correct private `/internal/metrics` path. It also
explains that a one-command intake override is not durable configuration:
persist the paused state in the approved deployment source and verify it across
restart and rollback before reopening traffic. Do not automatically restore an
older enabled value during an incident.

## Evidence and remaining acceptance

Ignored report: `runtime/launch-evidence/task11-20261026/report.json`.
SHA-256:
`ddf00b6a9978ec58ab4f1939c1c22ad72a2dc7f23562d3c3d3471a53c79df7c6`.
It binds 492 source/config inputs, Task 10's baseline, log/verifier hashes and
the actual nested restore/auth/migration reports. The checkout is dirty at
`bfa3dc96eef9d392638e5331249d8026aed1d1cf`; this is local working-tree evidence,
not an exact deployed release certification. All 22 original release-evidence
gates remain present.

No AI source, model pin, worker, pipeline or Standard setting changed from the
Task 10 record. Profile SHA-256 remains
`b732cd2b227a34a9bdfb65ff08cbacb3abd87846be589ba1a58e98199a012762`.

Task 11 still needs encrypted off-host backup availability; actual provider and
production-version recovery; migration/role/grant/audit/reference verification;
production-sized RPO/RTO; compatible immutable-image application rollback with
intake still paused; live revocation/offboarding; private monitoring deployment,
complete availability/quality signal coverage, alert firing/resolution/delivery
and operator acknowledgement; and workstation/GPU outage/queue/quality drills.
The release-start script was syntax-checked, not executed against real services.
No public-launch approval follows from these local results.
