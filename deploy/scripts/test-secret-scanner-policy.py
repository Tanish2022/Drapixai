"""Prove the configured scanner detects a synthetic credential, not just exits 0."""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import tempfile
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--gitleaks", default="gitleaks")
    args = parser.parse_args()
    scanner = shutil.which(args.gitleaks)
    if not scanner:
        raise AssertionError("GITLEAKS_NOT_FOUND")
    root = Path(__file__).resolve().parents[2]
    policy = root / ".gitleaks.toml"
    with tempfile.TemporaryDirectory(prefix="drapixai-scanner-control-") as temporary:
        work = Path(temporary)
        fixtures = work / "fixtures"
        fixtures.mkdir()
        # Deliberately synthetic and never submitted to any service. Constructed
        # here so this test source does not itself contain a credential pattern.
        canary = "ghp_" + "A0b1C2d3E4f5G6h7I8j9K0l1M2n3O4p5Q6r7"
        (fixtures / "synthetic.txt").write_text("token = " + canary + "\n", encoding="utf-8")

        def scan(config: Path, report_name: str) -> tuple[int, list]:
            report = work / report_name
            result = subprocess.run(
                [str(Path(scanner).resolve()), "dir", "--config", str(config), "--redact",
                 "--no-banner", "--no-color", "--report-format", "json",
                 "--report-path", str(report), "."],
                cwd=fixtures, capture_output=True, text=True, timeout=30, check=False,
            )
            if result.returncode not in (0, 1) or not report.is_file():
                raise AssertionError("SCANNER_EXECUTION_FAILED")
            return result.returncode, json.loads(report.read_text(encoding="utf-8"))

        disabled = work / "disabled.toml"
        disabled.write_text('title = "negative control with no detection rules"\n', encoding="utf-8")
        status, findings = scan(disabled, "disabled.json")
        assert status == 0 and not findings, "NEGATIVE_CONTROL_INVALID"
        status, findings = scan(policy, "enabled.json")
        assert status == 1 and any(item.get("RuleID") == "github-pat" for item in findings), (
            "SECRET_SCANNER_POLICY_DOES_NOT_DETECT_SYNTHETIC_TOKEN"
        )
        public_examples = (
            'repo_id = "fashn-ai/fashn-vton-1.5"\n'
            'api = "DRAPIXAI_ALLOW_LEGACY_API_KEYS=0"\n'
            'curl https://example.test -H "Authorization: Bearer SERVER_API_KEY"\n'
        )
        (fixtures / "synthetic.txt").write_text(public_examples, encoding="utf-8")
        status, findings = scan(policy, "placeholders.json")
        assert status == 0 and not findings, "EXACT_PUBLIC_PLACEHOLDERS_NOT_RECOGNIZED"
        (fixtures / "synthetic.txt").write_text(
            public_examples + 'token = "' + canary + '" # SERVER_API_KEY fashn-ai/fashn-vton-1.5\n',
            encoding="utf-8",
        )
        status, findings = scan(policy, "adjacent-token.json")
        assert status == 1 and any(item.get("RuleID") == "github-pat" for item in findings), (
            "PUBLIC_PLACEHOLDER_MUST_NOT_SUPPRESS_ADJACENT_CREDENTIAL"
        )
        # Reproduce both historical matches. Keep the synthetic input separate
        # from the policy so a broader rule cannot silently pass these controls.
        (fixtures / "synthetic.txt").write_text("", encoding="utf-8")
        label = "private-30m-v1"
        examples = {
            "apps/api/src/routes/sdk.ts": "res.setHeader('x-drapixai-media-retention', '{}');",
            "docs/launch-remaining.md": "Send `x-drapixai-preview-consent: {}`",
        }
        for path, example in examples.items():
            target = fixtures / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(example.format(label) + "\n", encoding="utf-8")
        status, findings = scan(policy, "retention.json")
        assert status == 0 and not findings, "REVIEWED_RETENTION_LABEL_REJECTED"

        for path, example in examples.items():
            (fixtures / (path + ".bak")).write_text(example.format(label) + "\n", encoding="utf-8")
            (fixtures / path).write_text(
                example.format(label + "-other") + "\n" + example.format(label) + ' token = "' + canary + '"\n',
                encoding="utf-8",
            )
        status, findings = scan(policy, "retention-controls.json")
        detected = {(Path(row["File"]).as_posix(), row["StartLine"], row["RuleID"]) for row in findings}
        assert status == 1
        for path in examples:
            assert (path + ".bak", 1, "generic-api-key") in detected, "RETENTION_EXCEPTION_ESCAPED_PATH"
            assert (path, 1, "generic-api-key") in detected, "RETENTION_EXCEPTION_ESCAPED_LITERAL"
            assert (path, 2, "github-pat") in detected, "RETENTION_EXCEPTION_HID_ADJACENT_TOKEN"
        print("PASS secret scanner policy: default detection, negative controls and exact retention scope")


if __name__ == "__main__":
    main()
