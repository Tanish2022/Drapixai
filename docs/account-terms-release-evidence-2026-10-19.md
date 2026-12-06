# Account terms release-candidate evidence — 19 October 2026

This record advances repository security and exact-release preparation. It does
not certify deployment, model rights, a penetration test, GPU performance or
public-launch approval. The full 15-package goal and original 22 gates stay open.

## Isolated source and publishing

The managed checkout is
`C:/Users/tanis/.codex/worktrees/account-terms-release/Drapixai`, on
`codex/account-terms-launch-evidence`, based on public-launch commit
`bfa3dc96eef9d392638e5331249d8026aed1d1cf`. Its scope includes owner-confirmed
business details, account terms and associated verification. Separate lower-body
work in the main checkout was not copied, committed or pushed.

The owner had authorized safe GitHub pushes. The review branch was pushed to
the existing repository; no merge, deployment, live migration, paid resource,
outreach or reviewer appointment occurred. Draft PR creation through the GitHub
connector returned HTTP 403 (`Resource not accessible by integration`); no PR
was created and no reviewer was contacted.

## Verified hosted candidate

Commit `4d129c77c27652a8564bc1b74c091fac4088db8e` has terminal results in
[run 39276664234](https://github.com/Tanish2022/Drapixai/actions/runs/39276664234):

| Job | Result and scope |
| --- | --- |
| Application | Passed, including launch regressions, SQL/Prisma/HTTP terms drills, billing, immutable audit, role separation, restore, versioned storage retention, privacy build context, production builds, onboarding and dependency audits |
| Container scan | Passed native runtime and compiled database/session fixtures, production HTTP checks, and both raw image scan gates |
| Secret scan | Passed |
| Checkpoint candidate | Passed isolated CPU candidate checks; not production integration or GPU parity |
| AI contracts | Failed at the blocking audit: Accelerate 1.11.0, `PYSEC-2026-3804`; no new ignore was added |

The overall run failed. Do not describe it as green or waive the AI finding.

The downloaded edge-evidence artifact is **12198505042**, SHA-256
`a247a508b69f62c684abbd55e103eb6d149788e4d57e5fc89c26712e8bc454bf`.
Its archive, source/verifier/migration hashes, nested HTTP report, output hash,
VEX hash, raw scan hashes, image revision labels and matching scanned/tested image
IDs were checked against the exact committed source. Five native groups and
nine production HTTP groups passed. The local and hosted compiled HTTP fixture
hashes match. Local and hosted image IDs are separately retained, not claimed
to be byte-identical images.

The raw reports show zero HIGH/CRITICAL findings under the existing scan policy
for API image `sha256:c92b3d85fb7ec62c2195010d065ff75cdb249df05fc8cbe9e3a9c0c54e071cbf`
and web image `sha256:2a77983b1991ed20307ee97dfe6b6ff621b657c0eecffe76bf0bd5b29776dd76`.
This is not a claim of complete security, comprehensive component coverage or
independent runtime approval.

Local records:

- `runtime/launch-evidence/account-terms-hosted-evidence-4d129c7-verified.json`
- `runtime/launch-evidence/edge-security-evidence-4d129c7.zip`
- Review checkout: `runtime/launch-evidence/edge-runtime-c1e459b60809.json`

## Follow-up least-privilege hardening

The role-hardening commit is `5acffca9e242bda56695caab21dee44f60468085`.
It additionally restricts `TermsDocument` and `AccountTermsAcceptance` to runtime
SELECT/INSERT. The provisioner refuses databases missing either table. SQL
verification exercises append/read, rejects UPDATE/DELETE/TRUNCATE, trigger
disabling and table removal, and proves all synthetic rows roll back.

Actual Prisma helpers passed seven checks under a non-owner fixture role with
those permissions; production-mode HTTP routes passed nine checks. The real
browser/BFF/API/database journey also passed ten combined checks under that
restricted role. Existing immutable triggers remain in place.

The committed role drill passed on a clean checkout:
`runtime/launch-evidence/database-role-417cef1b4225/report.json` in the review
checkout. Additional main-checkout preparatory records are
`account-terms-cef7d0dfa3a9426c.json`, `account-terms-5e5e85681a8b9d17.json`
and `account-terms-4858c81b1b7421c2.json` under `runtime/launch-evidence/`.

All three review commits passed a redacted Gitleaks 8.30.1 scan with zero findings.
The original 22 release definitions and exact Standard profile Git bytes remain
unchanged: profile SHA-256
`b732cd2b227a34a9bdfb65ff08cbacb3abd87846be589ba1a58e98199a012762`.

[Run 39278168474](https://github.com/Tanish2022/Drapixai/actions/runs/39278168474)
was queued for this follow-up at the last recorded observation. Keep the two
commits' evidence separate: the completed `4d129c7` run does not prove the
`5acffca` CI result. Inspect this same run before retrying anything.

## Writable-path follow-up

Review commit `40168e41127f0978c9fec2505195a03d4b47b0e6` corrects a separately
reproduced deployment failure: mode-0700 upload/cache tmpfs mounts were owned by
UID 1000 while the actual images run as UID 65532. Both production and staging
templates now use UID/GID 65532. Eight real-container positive/negative controls
and the 16 staging topology tests passed. The exact newly built images also
passed the complete six-group native regression, including nine production HTTP
checks. See [the bounded scope and reproduction](container-writable-paths-2026-10-19.md).

The clean-checkout native report is
`runtime/launch-evidence/edge-runtime-4519997bf68d.json` in the review checkout.
It embeds the writable-path report bytes/hash and matching image IDs. All four
review commits passed Gitleaks with zero findings. No inference-source or
Standard-profile change is present in this branch.

[Run 39279859258](https://github.com/Tanish2022/Drapixai/actions/runs/39279859258)
was observed queued for this commit. The preceding role-hardening run
39278168474 was subsequently observed in progress. A connector timeout and one
HTTP 502 were observation failures, not evidence that either workflow stopped.
Re-poll these same run IDs; do not infer a test result from those errors.

An adjacent [secret-file ownership gap](staging-secret-file-installation-gap-2026-10-19.md)
was also reproduced with synthetic files and the real production-mode loader.
Its installation/preflight remediation and MFA generation were subsequently
implemented in the next review commit, described below. Actual host/provider
installation and operator enrollment remain open.

## Secret installation verification — 21 October

Review head `13d00b7a676315ab47d603bf2c46dfa85d147dd6` adds the bounded Linux
metadata installer, private atomic generator writes, canonical Base32 MFA seeds
and actual-image regressions. Both Windows and unprivileged pinned Linux
generator tests passed. After starting Docker, the clean-checkout exact API/web
images passed all seven native groups, including the 13-control synthetic secret
installation drill. The earlier daemon-unavailable failure is retained.

Passing report in the review worktree:
`runtime/launch-evidence/edge-runtime-2d35723e3e41.json`.
The main-checkout copy is
`runtime/launch-evidence/task1-edge-runtime-13d00b7-20261021.json`, SHA-256
`02904a1393c72b82e6462a6410d27727e331c1cb42be32e4aad4346bc75e35fe`.
Its image revisions and clean source commit match `13d00b7`; API image ID is
`sha256:b9debf6e22984e33c23f27b6c5a0019d0e7088759f5e383d14dc1f8114eb06e0`
and web image ID is
`sha256:99ec8aa81603ff4ba020d0327c5984861fa79d587e4630816c35238fbe4875ab`.
No AI source or Standard profile changed. These are compatibility fixtures,
not live credential/provider/TLS or whole-staging acceptance.

The clean commit was pushed to the existing review branch without merge or
deployment. [Run 39506497618](https://github.com/Tanish2022/Drapixai/actions/runs/39506497618)
was in progress on its first observation. Keep this handle and verify its
terminal result and exact artifacts before claiming hosted acceptance.

Its later observation found hosted native verification failed before probes:
the runner's Compose validated a missing ignored production env file despite
`--no-env-resolution`. Local Compose 5.5.1 had not reproduced that validation.
The scans themselves reported zero HIGH/CRITICAL findings under their policy,
but the container job failed and is not accepted. The AI audit also failed on
Accelerate `PYSEC-2026-3804` plus eight Pillow 12.3.0 advisories reporting 13.0.0
as a fix. These new audit findings remain open; no AI pin or audit ignore was
changed during Task 1.

Fixture-only follow-up `16a4537b6bf41db062d9e44448d5bf8fa87782d1` resolves
byte-identical template copies in an isolated directory containing four empty
synthetic env files, filters inherited Compose controls and retains the original
eight actual-image positive/negative probes. It reads no deployment env files.
All eight passed locally and in a minimal copied checkout with no `deploy/env`
directory before or after the run; owned model directories were cleaned up.
Evidence: `runtime/launch-evidence/edge-writable-paths-c4b69b08ccaf51b7.json`
and `runtime/launch-evidence/task1-clean-compose-ftaZI3/runtime/launch-evidence/edge-writable-paths-910cbe49e1df6f92.json`
in the main checkout. Gitleaks passed for this commit, which was pushed only to
the existing review branch. Hosted acceptance is still required for the updated
verifier and its newly built images.
The updated run is [39507297338](https://github.com/Tanish2022/Drapixai/actions/runs/39507297338):
first observation showed secret-scan and AI checkpoint candidate success,
application/container jobs running and AI dependency audit failure. Do not
describe the overall workflow as passing.

The container job subsequently completed successfully. Its edge artifact
`12303902580` was downloaded and verified at SHA-256
`338dbecc63e0796c214f8b6b884d4c28924af3c50c92454f5c0c52c31d3cba6c`.
The exact committed verifier/migration/template/source hashes, nested report
hashes, matching tested/scanned image IDs, raw report hashes and VEX document
were checked. Seven native groups, nine production HTTP groups, eight writable-
path controls and thirteen secret-installation controls passed. Generated TOTP
parity passed; local and hosted compiled HTTP fixture hashes match.

Verified hosted image IDs:

- API: `sha256:392b6d5d1e8e160f3ae2d29c354bbe2ab61290a215d515576757327e669d85e1`
- Web: `sha256:d421c70cc1dcc9b1b22d3644b42b9410202a4c016d3c3b4053cc1837aa717721`

Both raw scans contain zero HIGH/CRITICAL findings under the existing policy;
this is not a claim of complete security. All original 22 release requirements
and the exact Standard profile remain unchanged. Local proof:
`runtime/launch-evidence/account-terms-hosted-evidence-16a4537-verified.json`.
The terminal run result is **failure**: application, container-scan, secret-scan
and ai-checkpoint-candidate all succeeded; ai-contracts failed at Audit secure
AI candidate pins. Application steps include successful production builds,
production/development dependency audits, terms/ORM/database, restore/rollback,
retention, authorization and Compose/build-context checks. Overall release
acceptance remains open because of the AI audit and outstanding live/external
gates. Terminal snapshot:
`runtime/launch-evidence/account-terms-hosted-ci-16a4537-1792535741376.json`.

## Remaining release work

Verify the follow-up CI and its exact artifacts, then continue the unclosed
deployment/customer-journey gates. Actual Google/operator HTTPS staging, model
rights and contractual-record retention/erasure approval, independent testing,
hardware acceptance, four-request Standard GPU evidence and pilot/founder
approval remain required. No Standard model, inference parameter, score floor
or capacity limit was changed.
