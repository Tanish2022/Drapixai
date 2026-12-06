# Task 1: account security and coordinated credential replacement

Status: in progress, not launch acceptance. Observation date: 21 October 2026.

Follow-up, 23 October: the owner privately created/installed a replacement
transactional Resend key. Dashboard metadata verifies Sending access restricted
to `mail.drapixai.com`; the installed credential passed certificate-verified SMTP
authentication with zero messages. Mandatory company-wide Zoho MFA is now on.
GitHub Actions settings show no repository secrets and no deployment
environments. Application cutover, historical-key retirement and recovery
exercises remain open. See the [dated mail rotation record](email-credential-rotation-2026-10-23.md).
The paragraphs below retain the original 21 October observations.

The owner confirmed today that they control GoDaddy, GitHub, Neon and Resend,
initially with unknown MFA status. The settings checks and owner enrollments
below now confirm MFA enabled in all four. Recovery access, company continuity
and fresh MFA sign-in tests still need verification. No application API key or
database credential has been replaced or revoked; the owner completed account
MFA enrollment directly on provider pages. Standard CatVTON configuration and
model code were not changed.

## Account register

| Provider | Evidence available | Required before closure |
| --- | --- | --- |
| GoDaddy | Signed-in Products lists `drapixai.com`; Security shows 2-Step Verification Enabled with primary phone; owner completed SMS step-up to open Security | Legal registrant/company control, owner recovery arrangements, fresh sign-in challenge and delegated access review |
| GitHub | Authenticated connector identifies `Tanish2022`; `Tanish2022/Drapixai` is public and this identity has admin/push permission. Initially MFA was disabled; after owner enrollment, the security page verified SMS MFA configured and recovery codes marked Viewed | Prefer adding authenticator/security-key protection; verify private recovery storage and fresh MFA challenge; document company continuity; review repository collaborators, deploy keys, applications and workflow credentials |
| Neon | Owner signed in; Owned projects lists one `Drapixai` project in AWS Singapore with one branch; after owner enrollment, account settings show Two-factor authentication and a Remove control | Fresh challenge/recovery and linked-login checks; identify branch/roles/live consumers and inventory keys without revealing values |
| Resend | Owner signed in and completed enrollment; Authentication page now shows MFA Enabled. One sending key and three verified sending subdomains inventoried without reading tokens | Verify recovery/fresh sign-in, team role and exact key domain scope; map consumers before coordinated replacement |

The GitHub connector does not return MFA status. The available browser initially
reached sign-in; after the owner signed in, `github.com/settings/security` showed
the matching personal account and explicitly stated MFA was not enabled. The
owner completed enrollment and the settings page was read again: SMS/Text
message is configured and preferred; an authenticator app is not configured.
Recovery codes are marked Viewed, which is not proof of their secure storage.
GitHub's page labels SMS less secure and recommends an authenticator instead.
No authentication factor was added or disabled by the agent. A fresh sign-in
challenge remains unverified. Password, Google sign-in and one verified email
were configured; this observation does not verify control of all recovery or
linked identity paths. GoDaddy was inspected after owner sign-in and SMS step-up:
its Security page shows 2-Step Verification Enabled; the signed-in Products page
lists `drapixai.com`. A verified email and primary phone were shown on Profile.
Legal registrant details, private recovery storage and delegated access remain
unverified. The account also displayed a payment-profile warning that may affect
renewals. The owner was informed; no payment/billing/DNS settings were changed.
The owner also signed in to Neon. Its Owned projects list confirms one Drapixai
project in AWS Singapore with one branch. No database rows or database credential
values were accessed. Account Settings rendered a pending MFA enrollment key in
automated output; the value is deliberately omitted from all evidence/documents.
The owner was told to cancel and restart enrollment with a fresh private key,
complete verification and leave setup before status is inspected. Treat the
observed pending key as unsuitable for the final factor. The owner subsequently
reported completion. A status-only check of headings/buttons verified
Two-factor authentication with a Remove control; the new seed/QR/OTP was not
read. The fresh sign-in challenge remains open. The owner then signed into
Resend, whose Authentication page initially showed Enable MFA. After owner
enrollment, a status-only check verified Enabled with an MFA actions control.
No new seed, QR or OTP was read by the agent.

Resend API-key metadata lists one key, `drapixai-production-smtp`, with Sending
access, Created 7mo ago and Last used No activity. Its token was excluded from
the read. That activity label is not sufficient to prove no consumer uses it.
The owner was asked whether external consumers use it before any cutover and
answered **not sure**. Preserve it until the replacement/consumer checks below
are complete; do not interpret that answer as evidence of no consumers.
Resend's domain list shows `marketing.drapixai.com`, `sales.drapixai.com` and
`mail.drapixai.com` as Verified. This confirms the provider's sending-domain
status, not working receiving inboxes, verified reply handling or test delivery.

Verify the actual console login method for Neon: protection of a Google/GitHub
identity must be assessed together with any alternative login/recovery path.
Neon Auth features for an application's users are not evidence of protection of
the company's Neon console account.

The unconfigured `contact@drapixai.com` inbox must not become the sole recovery
destination. Retain a verified, independently accessible owner recovery method
while business inbox setup is unfinished. Recovery codes, authenticator seeds,
passwords and private keys belong in restricted storage, never this document.

## Verified local findings

The signed-in GitHub repository access review found zero collaborators and no
deploy keys. Its Installed GitHub Apps list showed Runpod Inc.; configuration
shows read access to code/metadata for all current and future repositories.
This is a broad pre-existing scope, not evidence of unauthorized activity.
Confirm intended consumers/repositories with the owner before narrowing it;
changing an account-wide integration could affect unrelated projects. No access
or installation was changed. Other account applications/tokens and workflow
secret metadata still require review.

Evidence: ignored `runtime/launch-evidence/task1-local-secret-audit-20261021.json`.
The audit reads values only into memory and saves setting names and booleans;
it does not save values, secret fingerprints or connection URLs.

- Existing `deploy/staging/private/drapixai-api.json` is ignored by Git.
- Its checked secret settings do not exactly match those in the four inspected
  main-workspace configurations or the known prelaunch `.env`. This does not prove separation from production,
  which has not yet been identified.
- **Do not deploy this older set:** the API URL reuses the database bootstrap
  password and does not use the separate `drapixai_staging_api` role. The
  `api_database_password` file is absent.
- Its admin seed fails the corrected canonical Base32 format check. No real
  authenticator enrollment or TOTP verification was attempted with that seed.
- The three expected API client TLS files are absent. Their presence is needed
  for the full deployment; valid certificates and live mTLS require later tests.
- Provider credential validity, Windows ACL isolation and OneDrive protection
  have not been established. Git ignore does not protect cloud-sync copies.

Preserve the older set until its consumers and data volumes are identified. Do
not use `--force` to replace it or reset a retained database password. Future
deployed secret storage must use the approved private host/secret-manager path;
do not treat a Git-ignored OneDrive workspace as the production secret store.

The current generator's two synthetic regression tests passed with normal
Windows permissions and in an unprivileged, networkless pinned Linux container:
private atomic replacement preserves a linked unrelated
target; runtime/bootstrap database identities differ; new seeds have canonical
Base32 format; rerunning without force preserves the entire existing set.
The sandbox run first failed on denied hardlink/replace operations; the tests
were not weakened. A simple tracked-file signature scan passed on 559 paths.
That scan covers its configured patterns, not every possible secret or Git
history. A subsequent full local Git-history Gitleaks scan also passed with zero
findings under the repository policy; the scanner-policy positive and disabled-
rule negative controls passed. Its redacted result is
`runtime/launch-evidence/task1-git-history-20261021.redacted.json`. This covers
locally available Git history, not untracked secret stores or unreachable remote
history. The earlier redacted historical inventory remains a rotation lead,
not proof that all candidates are real or still active.

The first exact-image container attempt stopped before its fixtures because
Docker's Linux daemon was unavailable. Failed report:
`runtime/launch-evidence/edge-runtime-c5a934d649e1.json` in the attached review
worktree. After starting the installed Docker Desktop, a fresh run passed all
seven fixture groups against API/web images built at clean review commit
`13d00b7a676315ab47d603bf2c46dfa85d147dd6`. Passing report:
`runtime/launch-evidence/edge-runtime-2d35723e3e41.json` in that worktree. Its
embedded secret-installation report passes 13 controls, including restrictive
ownership, preserved bytes, generated TOTP parity and interrupted-install retry.
This is synthetic CPU evidence, not actual provider rotation or live staging.

The clean, tested secret-installation/MFA generator commit was pushed only to
the existing `codex/account-terms-launch-evidence` review branch. It was not
merged or deployed. Hosted [Launch readiness run 39506497618](https://github.com/Tanish2022/Drapixai/actions/runs/39506497618)
was in progress at the first observation. Later, its container job failed on
missing ignored env-file validation and the AI dependency audit also failed;
the hosted native result is not a pass. A tested fixture-only correction
`16a4537b6bf41db062d9e44448d5bf8fa87782d1` was pushed to the same review branch;
it resolves identical Compose templates with isolated empty env files and
passed eight probes in a minimal checkout without deployment env files. See
`account-terms-release-evidence-2026-10-19.md` for exact evidence. Hosted
acceptance remains open. No Standard AI source or release profile differs from
the review branch's baseline.

The corrected hosted container job has now passed and its exact artifact was
verified: seven native groups, nine HTTP groups, eight tmpfs controls, thirteen
secret-installation controls, matching source hashes/image IDs and two raw scans
with zero HIGH/CRITICAL findings under the existing policy. This verifies the
fixture correction and secret tooling. The terminal workflow result is failure:
application, container-scan, secret-scan and AI checkpoint candidate succeeded;
AI contracts failed at the dependency audit. The overall workflow is unaccepted.
See the linked release-evidence note for artifact/image hashes and limits.

## Change record and rotation order

The fresh local consumer inventory found local/container database URLs in the
main root/API and prelaunch configurations. No SMTP host/password or Resend API
key is configured in the four inspected main-workspace configurations. The
prelaunch `.env` contains a Resend-shaped SMTP password, without an explicit SMTP
host in that file. No Docker container was running at the read-only inventory
check. These findings do not inventory another host, provider-managed secret or
an external mail tool. No live provider credential has been tested or revoked.

Neon's current branch Roles view identifies `neondb_owner` owning `neondb`.
No separate restricted application identity was observed in that view. The
provider settings alone do not prove effective SQL grants, verified TLS or that
the current application connects there. Task 4 must establish the restricted
runtime role and isolated staging data before those database credentials can be
installed and accepted.

Next cutover dependencies: identify the actual deployment consumers; provision
isolated staging resources and provider test credentials; install/test replacements
there; then revoke each confirmed historical live credential and test rejection.
The generator's full bundle requires actual test-mode billing inputs, so Task 12
provider preparation and Task 4/7 environment setup affect final Task 1 closure.
Do not fabricate provider keys or replace the old staging set to bypass those
dependencies. Account MFA confirmation is complete; Task 1 as a whole is not.

For each credential, record only provider key/role ID (not value), environment,
consumer, scope, operator, replacement installation time, successful probe,
old-key revocation time and negative retest. Keep detailed evidence restricted.
Use a separate record for each boundary; do not rotate everything at once.

1. Verify owner login and recovery, inspect MFA and complete a fresh challenge.
   Review sessions and delegated access. The owner enters new authentication
   credentials and completes enrollment directly in the provider UI.
2. Identify live consumers and the authoritative provider resources. Historical
   text alone cannot identify the correct active Neon project or Resend team.
3. Create the least-privilege replacement in that provider or approved secret
   manager. Where supported, retain overlap while installing the new version.
   If password reset immediately invalidates the old value, plan a maintenance
   cutover or provision a separate restricted role first; do not assume overlap.
4. Install the replacement only in its identified environment. Verify the new
   credential's intended operation and access denials; then revoke the old one.
   Verify rejection using a bounded test that cannot trigger lockout or delivery.
5. Record the result and monitor that consumer before proceeding to the next.

| Boundary | Replacement and verification | Additional constraints |
| --- | --- | --- |
| Neon database | Separate staging branch/data and restricted API role; certificate-verified TLS connection, identity query and rolled-back synthetic transaction; verify restricted permissions | Keep migration/bootstrap credential separate. Inventory all pools/jobs before cutover. Do not inspect customer rows just to prove connectivity |
| Resend/SMTP | Separate staging sending credential with minimal domain permissions; controlled recipient verification and delivery/failure evidence under Task 3 | Identify the sender/domain and approved recipient before sending; don't send to customers during rotation |
| GitHub | Review human MFA, active tokens, SSH/deploy keys and app installations; replace only a confirmed DrapixAI consumer; verify required repository operation | Do not rotate Codex authentication or unrelated machine SSH keys just because local files exist |
| GoDaddy | Verify domain control, MFA, sessions and delegates; rotate an API key only if a consumer actually uses one | Do not alter DNS/nameservers as a credential test |
| Google OAuth | Confirm which downloaded client configuration belongs to DrapixAI; replace provider client secret and verify callback/account linking | Unverified downloaded OAuth files are not automatically this project's credentials |
| Internal application secrets | Generate a new isolated set at a new private destination after required provider test credentials are available; verify matched API/web/AI consumers and restrictive file metadata | Do not copy local secrets into staging. Generator SMTP/AWS placeholders are not real provider credentials. Preserve the older installed set |
| Signing/encryption/audit keys | Follow `security-operations-runbook.md` overlap, ciphertext migration and retained verification-key procedures | Blind replacement can invalidate tokens or make retained ciphertext/audit evidence unreadable |

Before any public-production action, follow the existing operations runbook's
named operator/change record/second-person approval requirements. This local
preparation is not a production rotation or an exception to those requirements.

## Closure evidence

Task 1 remains open until all four providers have verified owner/recovery and MFA
evidence, every confirmed historical live credential has a recorded replacement
and revocation outcome, independently generated staging credentials are installed
and tested against their real consumers, and remaining candidates are classified
without exposing values. Record any intentionally deferred GPU service credential
verification explicitly; it cannot be called complete without the actual service.

Provider guidance checked during preparation:
[GoDaddy identity verification and 2-step verification](https://www.godaddy.com/help/add-a-hardware-security-key-for-2-step-verification-31900?v=1),
[GitHub recovery methods](https://docs.github.com/en/authentication/securing-your-account-with-two-factor-authentication-2fa/configuring-two-factor-authentication-recovery-methods),
[Resend MFA](https://www.resend.com/changelog/multi-factor-authentication).
Guidance is not evidence that the owner's accounts have those settings enabled.
