# Strix local installation and calibration — 1 November 2026

**Strix installs and starts locally on this Windows laptop, but the current
Qwen3 8B / 16K configuration cannot complete a reliable Strix assessment.** The
actual initial agent prompt contained 38,079 tokens. Ollama logged input
truncation to 8,194 tokens. The calibration was stopped and remains incomplete;
zero findings from an incomplete run do not mean a secure application.

No DrapixAI application source was mounted or assessed by Strix. Only a new,
fictional Python/SQLite fixture was supplied. Production, customer data,
provider accounts and the Standard CatVTON pipeline were not exercised.

## Installation and checks

| Item | Result |
| --- | --- |
| Windows standalone CLI | Installed Strix 1.5.3; `--version` and `--help` pass. Official archive SHA-256: `a40b3e5359c2c131a868f0d632aa25cd2068c35d6faef5dec04f53ce864d733d`. |
| Isolated Python installation | Strix 1.5.3 installed in a dedicated Python 3.12 environment outside OneDrive. `pip check` passes. The install report retains resolved dependency versions and artifact hashes; application dependencies were not changed. |
| Reviewed runtime | Installed Docker adapter text matches the reviewed release source after line-ending normalization. Release source commit: `7cc9fa9faa0179fc7e35111102fe3d20a9028393`. |
| Sandbox | Official amd64 image pinned to `ghcr.io/usestrix/strix-sandbox@sha256:e5e5d9927f15ca95ad49804ef7d22439771cd27378f400da6edd47556799baff`. |
| Local model | Native and compatible tool-call tests passed previously; Strix's own main-model preflight also reaches the local endpoint successfully. No hosted model account/key was used. |
| Fixture controls | Two independent standard-library tests pass: ordinary lookup and SQL-injection positive/parameterized negative controls. The deliberate defect belongs to the fixture, not DrapixAI. |
| Scope controls | Four offline adapter cases pass: valid restricted configuration, wrong-image rejection, unapproved host-mount rejection and public-port rejection. Actual container inspection confirms the scanner's internal network, only the fixture bind, dropped capabilities and resource bounds. |
| External route probe | An owned container on the internal network cannot route to a documentation-only IPv4 address (`ENETUNREACH`). This is a narrow route check, not proof against every container/host escape. |
| End-to-end calibration | Incomplete: initial Strix prompt exceeds configured model context and is truncated. No credible application findings or launch approval result. |

The executable is under
`%LOCALAPPDATA%\DrapixAI\security-tools\strix-1.5.3\`;
the isolated Python environment is
`%LOCALAPPDATA%\DrapixAI\security-tools\strix-1.5.3-venv\`.
No system PATH entry, scheduled scan, automatic startup or live deployment was
created. Docker Desktop was started to run the authorized local tests.

## Compatibility corrections and boundaries

The initial empty config needed an `env` object. A separate deduplication key/base
also caused Strix 1.5.3 to pass duplicated `api_key` arguments to its model SDK.
The [local model helper](../deploy/scripts/local-security-model.ps1) now clears
dedupe overrides so deduplication inherits the same local main route. This
corrects provider configuration; it does not solve the context limit.

The stock sandbox entrypoint uses sudo to alter system trust and proxy files.
For this source-only experiment, a process-local adapter starts its existing
Caido binary without those privileged setup actions. Added NET_ADMIN/NET_RAW
capabilities are removed, all capabilities are dropped and no-new-privileges is
enforced. This custom calibration is not an untouched default Strix deployment
or a replacement for qualifying the eventual Linux assessment runner.

Docker Desktop cannot expose the control port directly from the scanner's
internal-only network. A separate small, unprivileged relay forwards one fixed
TCP destination: that scanner's Caido port. It publishes only on 127.0.0.1, has
no source mounts or Docker socket and cannot select an arbitrary destination.
The relay joins bridge plus the internal network; the scanner joins only the
internal network. Thus not every support container is network-internal. No
firewall rule or production networking setting was changed.

The host controller retains Docker access, as Strix requires. Its child receives
a restricted OS environment, a non-secret local API-key placeholder and a
loopback-only model route. The sandbox does not receive app/provider credentials
or a Docker socket. These are same-host experimental controls, not a formal
air-gap or protection from a compromised host administrator.

The controller bounds the scan to five minutes and 24 model requests, with ten
turns per agent, a 1.5 GiB scanner memory limit, two CPUs and 256 processes. Raw
reports/logs remain ignored under `runtime/launch-evidence/strix-local-20261031/`.
They may include generated attack details and synthetic identifiers; they are
not general public artifacts. All created test containers/networks are removed
after each completed attempt. The model is unloaded after testing.

## What remains

The local model's three basic protocol checks do not establish Strix workflow
compatibility or security reasoning quality. A model/runtime must preserve the
complete prompt plus output/history budget, and demonstrate reliable tool use
and reproduction of known positive and negative controls. Do not shorten safety
instructions, hide truncation or relabel a partial scan as passed.

The [Strix local-model guide](https://docs.strix.ai/llm-providers/local) cautions
that smaller models struggle with its agent workflow. Ollama's
[context guidance](https://docs.ollama.com/context-length) recommends at least
64K context for agent/coding tasks. A stronger model and adequate memory need
qualification on a dedicated assessment runner or a separate workstation test
window, preserving Standard try-on resources and settings. An external model
still requires the previously pending data-processing and spending decision.

Actual DrapixAI analysis, live staging tests, independent authorized penetration
testing and release acceptance remain open. The existing
[staging procedure](strix-security-testing.md) and 22 launch gates were not
relaxed. The four earlier engineering findings retain their separate
[remediation evidence](project-gap-remediation-2026-10-31.md).
