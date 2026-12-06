# Task 15 — Independent security assessment preparation

28 October 2026. **Preparation ready; engagement and independent verification
pending.** No independent tester is appointed in the available evidence, and
the workstation/staging deployment is still pending. No scans, external attacks,
new credentials, provider mutations, outreach or purchases were performed.

Prepared:

- [Engagement scope and rules](security-assessment/task15/engagement-plan.md):
  unsigned authorization worksheet, exact-target prerequisites, test identities,
  permitted activities, exclusions, stop conditions and evidence handling.
- [Coverage matrix and evidence index](security-assessment/task15/coverage-matrix.md):
  CPU versus GPU/provider work and references to existing local verification.
- [Finding and retest tracker](security-assessment/task15/remediation-tracker.md):
  evidence-based severity, reproduction, ownership, remediation and independent
  closure. No invented vulnerabilities or passing findings are entered.

The assessment baseline is OWASP [Top 10:2025](https://owasp.org/projects/top-ten),
[API Security Top 10:2023](https://api-security.owasp.org/editions/2023/en/0x04-release-notes/)
and [ASVS 5.0.0](https://github.com/OWASP/ASVS/releases/tag/v5.0.0).
ASVS Level 2 is a proposed verification target, not a certification claim. The
assessor must agree the exact version, applicable requirement IDs and exclusions.

## Required before execution

1. Founder appoints a qualified independent application/API assessor, with NDA,
   data-handling terms, scope, fees and authority agreed through the company.
   None of those agreements has been entered into here.
2. Deploy the exact reviewed CPU staging artifact on the delivered workstation,
   complete pending migration/runtime privileges, private operator access,
   synthetic accounts/data, recovery and monitored stop/alert procedures.
3. The owner and assessor sign an exact-host/path, time-bounded authorization.
   Proposed hostnames or ownership of a cloud account are not authorization to
   test provider infrastructure. Keep production/customer/provider targets out.
4. Execute scoped CPU checks, remediate and independently retest. Complete
   remaining GPU/provider coverage on the eventual exact release; CPU-only
   evidence cannot close the complete penetration-test launch gate.

The existing repository live harness remains the starting point for bounded
CPU checks. It intentionally reports PARTIAL_CPU and exits 2 while inference is
paused. Do not enable inference, weaken a gate or interpret that outcome as
independent success. Strix/ZAP/local tests are supplements, not independence.

Tool limitation identified during preparation: the legacy
deploy/scripts/pentest-staging.sh checks a staging substring and authorization
reference but does not itself prove an exact approved origin, time window or
egress boundary. It was not run or changed. Do not use that wrapper for this
engagement until its scope/redirect/egress behavior is separately reviewed and
aligned with the signed rules. This is a tooling-control gap, not a demonstrated
exploit of the application. Existing Strix tooling has its own separate approval
and data-processing requirements; this packet does not activate it.

## Launch closure

30 October follow-up: the legacy wrapper was replaced with governed bounded
HTTPS capture and network-disabled passive ZAP analysis. See the
[Task 2 tooling record](security-tooling-task2-2026-10-30.md) for scope, local
tests and remaining live prerequisites. The preceding 28 October limitation is
historical; no independent assessment or live test is implied by the fix.

The original authorized-pentest gate remains pending. The independent report
must identify the assessor, authorization, exact deployed commit/image digests,
targets/window/methodology, coverage and exclusions, findings and independent
retest evidence. No unresolved critical/high findings may remain. Medium risks
need a named owner, justified authorized acceptance and remediation deadline;
acceptance does not turn an untested control into a pass.

Keep raw reports in encrypted restricted company storage. Only suitable redacted
artifacts/hashes belong in the ignored release-evidence directory. Do not invoke
the evidence recorder with PASS for this preparation packet. Legal/rights,
quality, operational and pilot gates remain separate. Standard CatVTON, AI code
and all original 22 release-evidence definitions were left unchanged.
