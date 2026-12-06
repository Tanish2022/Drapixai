# Local security model setup — 31 October 2026

This configuration is separate from Standard CatVTON. It does not change the
application's inference pipeline, model rights decision, quality settings or
concurrency limits.

The inspected laptop has 15.7 GiB system RAM and an RTX 4060 Laptop GPU with
8 GiB VRAM. The chosen starter model is `qwen3:8b`, quantized Q4_K_M, served by
the portable Windows Ollama runtime. This is for bounded local experiments and
small review inputs; it is **not qualified for a complete Strix assessment**.
Strix's [local-model documentation](https://docs.strix.ai/llm-providers/local)
warns that smaller models struggle with its agent workflow. Ollama recommends
[larger context windows for agent tasks](https://docs.ollama.com/context-length)
than this laptop configuration provides. Do not silently truncate a repository
or Strix system prompt and label the resulting run complete.

## Runtime configuration

- Ollama version: `0.40.13`, official standalone Windows archive, release SHA-256
  `7afa38624fa62ee5d8293422d0ab084c1bb4603134c7f4dafce11a033b57cc19`.
  Installed executable SHA-256:
  `c1cca2937421d78877d5961746d25e33acd62e194d881f90fb63dca7f3e10f41`;
  Windows Authenticode status was valid at installation.
- Storage: `%LOCALAPPDATA%\DrapixAI\security-models`, outside OneDrive. Installation
  does not change system PATH, drivers, project dependencies or login startup.
- Listener: `http://127.0.0.1:11439`, owned-process identity checked using PID,
  executable path and start time. No public listener, tunnel or firewall opening
  was created. The local API has no authentication and is trusted only as a
  local-user service; do not expose or proxy it to a network.
- Cloud features disabled with `OLLAMA_NO_CLOUD=1`, confirmed in runtime startup
  logs. The child receives a restricted OS environment without app/provider
  credentials. Model downloads still require Internet access. This configuration
  does not constitute host-level air-gap or an enforced outbound firewall.
- Context: 16,384 tokens; one request/model at a time; two queued requests;
  flash attention and Q8_0 KV cache; idle unload after two minutes. These are
  security-review LLM settings, not virtual try-on settings.
- Public model tag is resolved during the explicit pull and its digest is saved
  in `model-manifest.json`. Verification refuses a changed tag/digest. Re-pulling
  can update the tag; review/retest that change rather than treating a mutable
  model name as an immutable release.

## Commands (PowerShell 7.4+)

Run from the DrapixAI repository:

```powershell
& .\deploy\scripts\local-security-model.ps1 -Action Start
& .\deploy\scripts\local-security-model.ps1 -Action Status
& .\deploy\scripts\local-security-model.ps1 -Action Verify
& .\deploy\scripts\local-security-model.ps1 -Action Configure
```

`Configure` sets only the current shell's Strix provider variables. The model
name is `openai/qwen3:8b` with base URL `http://127.0.0.1:11439/v1` and explicit
chat-completions mode. Here `openai/` selects the compatible protocol; requests
go to the local endpoint. The required API-key value is a non-secret placeholder
ignored by Ollama. Deduplication inherits the same local main route; separate
dedupe overrides are cleared because Strix 1.5.3 otherwise duplicates API-key
arguments during preflight. This compatibility correction was verified during
the subsequent local calibration on 1 November. Strix telemetry is disabled.
This command does not install/start Strix or authorize
an active scan. Use a dedicated shell, since these settings replace that shell's
existing LLM provider settings.

To stop the owned runtime and unload its model:

```powershell
& .\deploy\scripts\local-security-model.ps1 -Action Stop
```

`Pull` is a separate explicit action for downloading/updating the public model;
neither Start nor Configure downloads a model or silently changes its digest.
No scheduled task, service or automatic restart was installed.

## Verification and next use

The Verify action sends synthetic nonce prompts only. It requires a native
structured tool call, a tool-result round trip and an OpenAI-compatible
structured tool call; it does not execute the model's proposed tool. Its report
is `%LOCALAPPDATA%\DrapixAI\security-models\verification.json`. A passing result
establishes this narrow protocol check, not vulnerability-detection accuracy or
successful execution of the pinned Strix version. The test unloads the model
afterward; the lightweight listener remains available.

Before a Strix run, review the exact tool version and prompt/context fit, use an
isolated sanitized copy or synthetic staging, enforce approved target/egress
boundaries and retain the existing [assessment procedure](strix-security-testing.md).
A small local model does not replace independent review, live boundary tests or
target-GPU acceptance. Use the delivered workstation or an approved stronger
provider if the agent's prompts cannot fit without truncation.

References: [Ollama Windows standalone runtime](https://docs.ollama.com/windows),
[local/cloud configuration](https://docs.ollama.com/faq),
[structured tool calling](https://docs.ollama.com/capabilities/tool-calling),
[Qwen3 8B model](https://ollama.com/library/qwen3:8b).
