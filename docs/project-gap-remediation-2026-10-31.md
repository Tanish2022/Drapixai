# Project gap remediation — 31 October 2026

The four verified findings in the [original audit](project-gap-audit-2026-10-31.md)
are **remediated and verified locally**. This record supersedes their original
open status; the original reproductions remain historical evidence. No live
migrations, provider changes, customer messages, charges or GPU inference were
performed. This is engineering verification, not an independent penetration test
or public-launch approval.

| Finding | Implemented correction | Verification / remaining qualification |
| --- | --- | --- |
| GA-01 — unbounded AI transport | `apps/api/src/lib/ai-client.ts` bounds the entire HTTP/mTLS response by deadline and streamed bytes, rejects redirects/origin changes, closes aborted/incomplete responses and preserves certificate verification. SDK/public routes propagate disconnects; readiness uses the same mTLS helper. Errors distinguish safe refusal from an unknown work outcome. | Fourteen actual loopback HTTP/mTLS groups pass, including verified client certificates, drip/absent-header deadlines, oversized/truncated bodies and caller cancellation. API production build passes. Target-GPU response size/runtime and hosted mTLS still require acceptance. |
| GA-02 — expiring active-work admission | `tryon-concurrency.ts` renews finite, bounded pre-dispatch reservations, then holds dispatched slots without automatic expiry. Guard binds a configured epoch to the actual Redis process identity. AI boundary receipts identify terminal versus not-dispatched versus uncertain work and bind to the request token. Unknown outcomes retain capacity and quota. Exact no-result quota release rejects foreign/replayed/settled tickets. | Eleven real-Redis groups, including an actual restart; eleven dispatch cases; four CPU Python tests with twelve actual-route subcases; twenty-three actual billing SQL/HTTP groups pass. Hosted restart/queue reconciliation and GPU concurrency remain open. Limits remain three global/one tenant by default; four-request capability is not established. |
| GA-03 — database password in argv | Migration and restore wrappers use `deploy/scripts/private-libpq.sh`: a private 0700 directory/0600 escaped passfile, credential-free connection fields, strict target/TLS parsing and a minimal native-child environment. Native clients receive neither the URI nor password environment variables. | Eight offline wrapper cases and ten native PostgreSQL dump/restore groups pass, including complex escaped passwords, rejected overrides, cleanup and atomic rollback. Host libpq/CA/permissions and clean-release acceptance remain required before an approved live change. |
| GA-04 — non-secret source-scan alerts | Reformatted social-image filenames and provider/project metadata; no scanner allowlist was broadened. Added a prospective source-text inventory/scan to CI, preserving relative paths and failing on unreadable inputs. | Full prospective scan and history scan have zero findings; scanner negative controls still detect synthetic credentials. Actual credential stores, media, build output and dependencies are outside the prospective source-text scan. GitHub CI has not run for a new commit. |

An adjacent credential-handling defect was also corrected: four deployment
Compose files and `deploy/runpod/start-redis.sh` now use
`deploy/scripts/private-redis.sh`. Redis server credentials enter a private
configuration file; health authentication uses stdin. Native Redis processes
inherit no application credentials. Production Redis no longer loads the full
application environment. Health requires both successful AUTH and PING, so an
accidentally unauthenticated Redis cannot pass merely by returning PONG. Four
native Redis groups pass, including wrong-secret and authentication-disabled
negative controls, private-file cleanup and argv/environment inspection.

## Evidence and preservation

The final index is
`runtime/launch-evidence/gap-remediation-20261031/report.json`; it records exact
source hashes and individual fixture receipts. Earlier failed fixture receipts
are retained. Owned database/Redis containers were removed after tests. The
existing launch regression suite passes, including 95 security-boundary and
21 password-policy checks. Metrics privacy/intake regression also passes.

`pipeline-preservation.json` verifies 74 protected files byte-for-byte against
the task baseline, including model/profile/worker/pipeline/SDK/current terms and
gate definitions. Two intentional Python boundary changes in
`drapixai_ai/api/ai_server.py` and `drapixai_ai/services/tryon_service.py` add
lifecycle receipt state and typed exceptions. Their complete ASTs match the
originals after removing only those additions. No model, inference settings,
queue/job timeouts, image processing or quality scoring changed. There is no
new GPU realism, parity or 0.95 quality evidence from this CPU-only work.

## Deployment and recovery requirements

1. Freeze a reviewed clean release; this heavily modified checkout is not an
   approved release artifact. Include the new Python protocol module, native
   credential helpers, mounted Compose helper and compiled operator CLI. Keep
   intake paused on **every** API replica. A CLI environment flag alone does not
   pause other replicas.
2. Drain existing requests and verify queues and all AI workers are actually
   idle. Roll out the AI receipt implementation before enabling the API that
   requires it. Old/missing/wrong-request receipts fail closed and retain work;
   do not bypass the check during a rolling deployment.
3. Configure a distinct UUID `DRAPIXAI_TRYON_ADMISSION_EPOCH` for each environment.
   The status action of `apps/api/src/scripts/manage-tryon-admission.ts` takes
   `{"action":"status"}` on stdin and is read-only. It uses the explicitly
   configured Redis target without printing its URL. An authorized operator
   must inspect actual queues/workers, record evidence, then use
   `acknowledge-worker-idle` with the observed `expectedRunId`, a nonempty
   reference and confirmation `I_VERIFIED_ALL_AI_WORKERS_IDLE`, while intake is
   zero. Never automate that acknowledgement on startup/restart.
4. A Redis restart or restored acknowledgement cannot silently reopen intake:
   its process identity changes. Inspect/drain actual AI jobs again. Persistent
   dispatched holds survive API restarts when Redis survives. If Redis loses
   data, the new-process guard still requires the actual idle check before
   admission. Acknowledging idle does not clear existing held tokens.
5. Resolve uncertain jobs individually using the actual worker/RQ result and
   business ledger. `release-terminal-work` requires the exact token, current
   run ID, evidence reference and `I_VERIFIED_THIS_AI_JOB_TERMINAL`. This action
   releases admission only; it does not settle quota or reconstruct lost
   outputs. Review the corresponding quota/result record separately. Do not
   clear all concurrency keys or release holds because an HTTP deadline elapsed.
   Alert on the private uncertain-work metric and test the operator procedure
   on the target host. Conservative holds can reduce availability until reviewed.
6. Default transport budgets are 360 seconds and 64 MiB, with validated maximums
   of one hour and 128 MiB. The deadline exceeds the existing 300-second AI HTTP
   wait; it does not cancel or shorten a running CUDA job. Pre-dispatch reservation
   lifetime defaults to 420 seconds. Qualify the actual Standard runtime/body
   size before intake; do not lower inference quality to fit these budgets.
7. Use Linux native PostgreSQL tools 16+ and direct migration credentials. Remote
   connections require `verify-full`; a Prisma `require` plus `sslaccept=strict`
   is translated to that mode. Without an explicit CA path, libpq uses the host
   system trust store. Confirm the intended host certificate/CA on the real
   operator host. Password-file handling follows PostgreSQL's
   [private passfile guidance](https://www.postgresql.org/docs/current/libpq-pgpass.html)
   and [connection parameters](https://www.postgresql.org/docs/16/libpq-connect.html).
   Host administrators and the parent Prisma process can still access necessary
   credentials; removing argv exposure is not protection from a compromised host.
8. Keep temporary passfiles outside synced/shared directories. Normal exits and
   catchable signals clean them up; an uncatchable kill or host crash may leave
   an owner-only temporary file. Inspect and remove only verified orphaned files
   using the host recovery procedure; do not run blanket cleanup of shared paths.
   Verify backup encryption, target identity, exact release, approvals and native
   restore before executing live migrations. The older release-review manifest
   predates these fixes and must be regenerated for the actual candidate.
9. Redis helper credentials must be generated URL-safe strings of 32–256
   characters. Check mounted secret readability, helper paths, private runtime
   directory ownership/mode, signal handling, startup and authenticated health
   on the target deployment. The daemon runtime directory must be owner-only
   0700. The local tests do not establish hosted filesystem permissions or
   prevent trusted host/container administrators from inspecting Redis memory.

Live staging, secret rotation/cutover, independent retesting, operational drills,
legal/commercial model permission, controlled pilot and target-GPU quality and
isolation evidence remain launch gates. No claim of complete security is made.
