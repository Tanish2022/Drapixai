# Separate CPU security assessment — phase 1, 1 November 2026

Eight outbound-request security groups passed in a new native TLS fixture.
No new application vulnerability was reproduced in this focused pass. The
assessment did not load an LLM, use a GPU, start CatVTON or access real customer,
database, storage, mail or provider services. Application implementation was
reviewed but not modified; the changes are a reusable assessment script, CI
registration and this evidence record.

## Tested boundary

`scripts/verify-outbound-tls.mjs` loads the actual TypeScript remote-fetch and
network-address modules through the existing isolated module loader. A real
Node HTTPS server/client verifies TLS identity and HTTP framing. DNS answers are
synthetic. The dial adapter first records/asserts the helper's validated public
IP, then translates the TCP destination to the owned loopback fixture. Thus no
public address is contacted. This tests application pin selection and real TLS
behavior, not actual provider DNS, deployment routing or public egress policy.

| Group | Verified positive / negative controls |
| --- | --- |
| Trusted identity and bytes | Correct certificate/SNI/Host work; exact binary content, normal POST and empty 204 response survive. |
| Certificate rejection | Untrusted self-signed certificate and trusted certificate for the wrong hostname fail before the synthetic server processes application data. |
| DNS pinning | The first validated address is supplied to transport; no second application DNS lookup permits a simulated rebinding answer. |
| SSRF denials | Private/link-local/mapped addresses, mixed DNS answers, localhost aliases, numeric/hex loopback forms, credentials and prohibited protocols reject before any socket opens. |
| Redirect refusal | GET and POST 302 responses fail; the redirect destination is neither resolved nor contacted. |
| Byte bounds | Declared and chunked excess fail for GET/POST; exact-limit bodies succeed. |
| Framing and deadlines | Premature responses fail. Actual TLS GET/POST stalled headers and continuously progressing bodies cannot extend the total deadline. |
| Late DNS | A lookup finishing after the deadline cannot start a late TLS connection. |

Final local receipt:
`runtime/launch-evidence/outbound-tls-db8642d26137/report.json`.
Temporary synthetic key/certificate files and owned sockets were removed. The
overall index is `runtime/launch-evidence/separate-cpu-assessment-20261101/report.json`.

Run from the repository with its installed Node dependencies:

```text
node scripts/verify-outbound-tls.mjs
```

Windows uses the existing Python/cryptography installation to create the
synthetic certificate. Linux uses OpenSSL. The new CI step is prepared; GitHub
CI and the Linux branch have not been executed in this pass. An optional Linux
container check could not start because Docker Desktop's engine was stopped;
this does not affect the completed native Windows TLS tests, which need no
Docker daemon. The previous broad local regression evidence remains separate;
these eight groups do not repeat or replace a full application assessment.

Coverage contributes to proposed S08 (outbound/SSRF) and only the transport
portion of S09 in the [assessment coverage matrix](security-assessment/task15/coverage-matrix.md).
It does not establish live tenant isolation, real database behavior, effective
edge headers, deployment TLS, independent review or ASVS conformance. New work
should address remaining coverage, rather than relabel old fixture passes as
live or independent evidence.

## Does Strix need a GPU?

Strix's scanner/controller and Docker sandbox do not intrinsically require a
GPU. Its model is a separate dependency:

| Model arrangement | GPU on our assessment machine | Practical requirement |
| --- | --- | --- |
| Approved remote model | Not required | Provider/data-processing and spending decisions; the model runs on provider infrastructure. None was authorized or called here. |
| Fully local CPU model | Not inherently required | Enough system RAM for weights, context and runtime, plus acceptable measured latency and reliable tools. CPU inference can be much slower; it still needs qualification. |
| Fully local GPU model | Used for acceleration | Adequate VRAM/context and a separate assessment window to preserve Standard resources. A GPU alone does not establish security reasoning quality. |

Ollama documents [CPU-resident inference](https://docs.ollama.com/faq), while
Strix supports [local model endpoints](https://docs.strix.ai/llm-providers/local).
The inspected laptop has an i7-12650H (10 cores/16 threads), 15.7 GiB RAM and
4.6 GiB free at inspection. The current local Strix configuration is still
**unqualified**: its actual 38,079-token initial prompt was truncated on the 16K
model setup. Switching computation from GPU to CPU does not fix that context
configuration or provide more RAM. A CPU-only large-context model has not been
benchmarked here, so this record makes no claim that it will perform adequately
on the laptop.

The [prior Strix calibration](strix-local-calibration-2026-11-01.md) remains
incomplete. Continue CPU-verifiable application work now; qualify a suitable
model/context on the delivered workstation or an explicitly approved remote
provider before treating Strix output as assessment evidence. The 22 launch
gates and Standard CatVTON pipeline remain unchanged.
