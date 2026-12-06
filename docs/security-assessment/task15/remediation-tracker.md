# Finding and independent retest tracker

Prepared 28 October 2026. **No independent findings or closures recorded yet.**
Local historical fixes remain in their dated reports and must be reviewed and
retested by the appointed assessor in the actual authorized environment.

## Findings table — populate only with verified evidence

| Finding ID | Severity / business impact | Affected route/component + tested commit/image | Restricted evidence reference | Owner / due date | Remediation commit + regression evidence | Independent retest date / assessor / result | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |

Do not pre-fill PASS, fictional findings, CVEs, reviewer names, acceptance or
independent results. Assign unique IDs when a real finding is accepted for triage.

## Per-finding record

- Title, test authorization/window, exact affected environment/artifacts and
  applicable OWASP/ASVS requirement IDs.
- Expected control, successful positive/own-resource control, bounded
  reproduction and actual result. Describe prerequisites, tenant/role,
  exploitability and realistic confidentiality/integrity/availability impact.
- Assessor severity with rationale, confidence and any score/vector used;
  distinguish unverified observation, verified vulnerability and coverage gap.
- Minimal redacted proof and correlation/time references. Raw requests/reports
  stay restricted; no credentials, real shopper images or sensitive content in Git.
- Fix owner, affected files/design, remediation commit and targeted regression
  checks, plus impact on authentication, retention, billing and Standard quality.
- Independent retest of the original proof and adjacent tenant/role/flow, on the
  exact fixed deployment, with assessor/date/result and residual limitations.

## Closure rules

Critical/high findings block launch until remediation and independent retest
confirm closure. Medium findings require a named owner, authorized documented
rationale and a remediation date; any unresolved residual risk must be visible
in the final assessment. Do not relabel a failed test as NOT APPLICABLE because
the control is difficult to exercise or the GPU is unavailable.

An engineering fix or a passing local regression is not independent retest.
Changes after the assessment require impact review and affected retesting; a
report for a different commit/image cannot qualify the eventual release by name.
Wider/high-risk changes require corresponding assessment coverage. No weakening
of tenant isolation, safety, Standard realism or the original launch gate is an
acceptable shortcut to closing findings.

Final handover: signed report + scope/authorization + coverage/exclusions +
finding disposition + independent retest evidence + exact artifact hashes +
credential revocation/approved cleanup confirmation. Record only a suitable
redacted artifact through the existing authorized-pentest release-evidence
workflow after a real independent conclusion; this template is not that artifact.
