# Company source review and CI — 3 November 2026

Security follow-up: [AI remediation record](ai-security-remediation-2026-11-03.md).
The later sanitized review head is `8f5fbd0eb5a920b6e96067aec6ca292f9d7b223a`;
the results below remain evidence for the earlier fixture-corrected commit.
The dependency fixes reduced the hosted audit from 42 to three, then two findings.
Launch remains blocked; no model/quality or serving dependency was promoted.

**Review candidate published; five of six hosted jobs pass. The AI audit blocks
release, and public launch is not approved.** The owner chose
the existing public repository with sanitized source only. Private operational
records remain in the original local workspace and are not a public PR payload.

## Source and publication boundary

- Repository: `Tanish2022/Drapixai` (verified public).
- Review branch: `codex/company-release-review-20261103`.
- Company parent: `bfa3dc96eef9d392638e5331249d8026aed1d1cf` on
  `codex/public-launch-rc1`; default `main` was separately verified at
  `8eb12071b1f0149b8c5f7701166c2673c49b7174`.
- Initial candidate: `10c416585b8877bcc9a497b5411693a013f076d1`.
- Fixture-corrected candidate: `cfbf4e4839873068dd7fd587100a3ac64264cdbc`.

Preparation used an isolated local clone, not the original index/branch. The
public inventory contains 701 files. Eighty-eight private/non-source paths were
excluded during preparation; the agent skill lock was additionally omitted.
New account/business/evidence worksheets stay local. Personal test-recipient and
actual resource presets were replaced with samples in operator helpers, examples
and their tests. The public email-test preset explicitly refuses live sending.
The working project retains its real private operator presets; no credential,
provider setting, database or mail destination was changed by publication.

Publication review included explicit file inventory, fixed personal/resource
fingerprint checks, Gitleaks with the unchanged policy, workflow-permission and
action-pin checks, architecture/control review against earlier task evidence and
actual compiler/behavioral fixtures. This is not independent security review,
legal approval, full ASVS verification or an assertion that every accumulated
line is defect-free. Migration/operator presets require the private staging
configuration and separate execution approval before use on retained resources.

The source branch includes four migration directories absent from its company
parent. Their publication does not apply them to Neon; the previously recorded
live state remains historical and must be checked before any approved migration.
Billing provider onboarding, invoicing/Sheets runtime integration, commercial
model permissions and production intake remain separate gates.

## Release tooling corrections

1. The gate runner now invokes the installed npm JS entry point with its own
   `process.execPath`. Windows `npm.cmd` could select an adjacent unsupported
   Node despite PATH changes. Two native tests cover exact runtime selection,
   literal shell-shaped arguments, paths with spaces and invalid CLI refusal.
2. CI pins its Node version in secret/container verification jobs and retains
   CPU application evidence even after a failed check. Actions remain SHA-pinned
   and repository permissions remain `contents: read`.
3. Cold Linux email-fixture startup exposed a PostgreSQL readiness race: the
   temporary entrypoint Unix-socket server could accept `pg_isready` and then
   disappear before migration SQL. Four fixture runners now require a real
   `SELECT 1` over loopback TCP. No application query or live database changed.
4. The offline ZAP fixture hard-coded UID/GID 1000, while Linux CI owned its
   private temporary bind directory under another UID. The fixture now uses the
   actual non-root host UID/GID; Windows keeps its Desktop-only adaptation.
   Network-none, read-only, capability-free execution and strict alert handling
   remain enforced. CI retains generated synthetic fixture diagnostics.

Three surplus EOF blank lines were also removed; this was the only cosmetic
source normalization beyond the existing Git-attribute line-ending behavior.

## Observed verification

The private index is
`runtime/launch-evidence/company-release-review-20261103/report.json`.
Underlying source inventories, initial failures, tool output, exact artifact
digests, logs and verification scripts remain in that directory.

| Evidence | Observed result / scope |
| --- | --- |
| Publication screening | No configured personal/resource fingerprints or Gitleaks findings in the sanitized source. Initial candidate history scan: 230 commits, zero findings. |
| Preflight | API compilation, launch 95-boundary/21-password cases, parser, billing, storage-profile and 41 CPU evidence/input cases pass. Email/Neon fixtures were first launched from the wrong compiled location; their intended source entry points subsequently pass. Initial invocation failures are retained. |
| Full local repository runner | 70 configured gates executed on the initial candidate: 67 pass, three fail because the Windows environment lacked a usable Bash or an isolated `requests` dependency. This report remains a failure. The nine concurrency evidence tests subsequently pass with the correct isolated dependency and native temporary-directory access. Linux CI separately verifies the Bash cases; no synthetic all-green local report was created. |
| Initial hosted run | [41507191525](https://github.com/Tanish2022/Drapixai/actions/runs/41507191525): secret scan, checkpoint review and edge runtime/image scans pass. Application stops at the PostgreSQL fixture race; offline ZAP fails at its fixture ownership boundary; AI dependency audit also fails. |
| Corrected hosted run | [41508894625](https://github.com/Tanish2022/Drapixai/actions/runs/41508894625), exact candidate `cfbf4e4`: **application, secret-scan, container-scan, offline-zap-tooling and ai-checkpoint-candidate pass**. `ai-contracts` passes its CPU checks but fails its dependency audit. Overall run result remains failure. |
| Hosted edge artifact | GitHub ZIP SHA-256 verified, every selected report hash checked, exact image IDs/revisions cross-bound to native results, zero high/critical findings in both API/web reports. Actual Node 22.23.4 and embedded OpenSSL 3.5.9 verified. Seven native groups include eight writable-path, thirteen secret-installation and nine actual HTTP lifecycle subgroups. |
| Local fixture corrections | Thirteen actual email HTTP/SQL groups and nine actual offline-ZAP isolation/cleanup checks pass; their owned containers are removed. |
| Hosted CPU/offline artifacts | The application and offline artifact archive digests match GitHub metadata. Fifteen retained application reports pass, 106 unique committed source-file hashes match the candidate, and actual ZAP clean/negative outputs plus cleanup and nine groups are verified. Unretained input hashes are explicitly distinguished from retained outputs. |
| Pipeline preservation | All 76 protected original working-file hashes remain unchanged. The Standard profile passes its immutable-value verifier in local and hosted CPU checks. No GPU inference, quality tuning or new four-request capacity evidence was produced. |

The edge artifact is `13172582255`; its verified archive SHA-256 is
`968991f36869287bf520a95c1f836fb61747fe7d5cb7e44541bf418298ce440e`.
Actual reports are bound to the company candidate, rather than the unrelated
standalone Task 8 snapshot commit. Two-image scans still do not satisfy the
three-image launch gate or certify the AI serving image.

## Dependency and approval holds

The hosted resolved AI-candidate audit reports **42 findings across four
packages**, with the four existing documented exceptions retained. That is the
tool's reported count, not a new independent exploit count. The reported
packages include Accelerate, Pillow, rembg and Setuptools; exact IDs and versions
are retained in the job log. The earlier direct-pin inventory was narrower and
did not resolve the full environment. No new ignore, VEX exemption, serving
requirement upgrade or unreviewed model/runtime promotion was used to make CI
green. CPU candidate preparation can continue; serving compatibility and actual
Standard GPU quality/parity still require their own evidence.

No merge or deployment was performed. Complete qualified review, actual private
staging/operations and privacy/provider acceptance, AI dependency remediation
and exact image qualification, model/commercial rights, independent assessment,
target-GPU evidence and the controlled pilot before public launch.

## PR creation limitation

Automatic approval review rejected the first detailed public PR description
because it contained internal assessment/operations metadata outside the
sanitized-source publication scope. Those details remain local. A minimal
source-review-only description passed that boundary, but the GitHub integration
returned HTTP 403 (`Resource not accessible by integration`). **No PR was
created**, and no alternate write path was used to bypass that restriction.
The branch and CI remain available for review; the integration needs the proper
pull-request permission before it can create a PR.
