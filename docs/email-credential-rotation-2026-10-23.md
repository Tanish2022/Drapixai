# Mail credential rotation — 23 October 2026

Status: replacement created and privately installed; SMTP authentication passed.
Application cutover and historical-key retirement remain open.

## Completed MFA change

The owner-approved organization-wide Zoho TFA switch was enabled through the
Admin Console confirmation for the entire organization. A fresh reload showed
the switch checked. Existing individual factors were not reset. The confirmation
states users must set up/satisfy TFA at their next login. Actual fresh sign-in and
recovery exercises remain open; no challenge/recovery code was read.

Proof: `runtime/launch-evidence/zoho-organization-mfa-enforced-20261023.png`.
This is a provider configuration change, not closure of all account-security gates.

## Bounded local consumer inventory

Read four known environment files with dotenv parsing. Compare credential values
only in memory; do not emit the values, prefixes or hashes.

| File | Finding |
| --- | --- |
| Main project `.env` | No SMTP host or checked mail-credential variable |
| Main project `apps/api/.env` | No SMTP host or checked mail-credential variable |
| Main project `apps/web/.env.local` | No SMTP host or checked mail-credential variable |
| `C:/Users/tanis/OneDrive/Desktop/Drapixai_Prelaunch/.env` | Resend-shaped `SMTP_PASS` and configured From; no SMTP host. Candidate historical credential storage, not proof of an active sender or a match to a specific dashboard key. |

No environment file was rewritten. The existing encrypted staging credential is
separate. Unknown external servers, jobs, Neon Auth/custom SMTP, CI secret stores
and other copies have not been excluded. Repository source also defines a
separate `OUTREACH_SMTP_PASS` path and managed/mounted SMTP secret loading;
finding those code paths does not prove any live consumer is configured.

Evidence: `runtime/launch-evidence/email-credential-consumer-inventory-20261023.json`.

## Repository consumer check

Authenticated GitHub settings for `Tanish2022/Drapixai` showed **This repository
has no secrets** on the Actions secrets page. The deployment Environments page
showed **There are no environments for this repository**. These observations
exclude those two repository stores at the time checked; they do not exclude
credentials in other repositories, developer workspaces, external hosts,
third-party secret managers, or incorrectly stored plaintext variables/files.
No GitHub setting or secret was changed.

Follow-up on 24 October: the Neon production branch's Auth settings show its
email provider is **Shared**, sender **auth@mail.myneon.app**. No custom DrapixAI
SMTP dependency was found in that displayed configuration. No Auth setting was
changed or user data queried. See [CPU staging preparation](private-cpu-staging-next-2026-10-24.md).

## Replacement created and scope verified

Resend currently lists the existing staging and historical keys. The historical
`drapixai-production-smtp` has sending access for all domains and remains active.
The staging key remains restricted to `mail.drapixai.com`.

The owner confirmed completing private creation/save/installation. A subsequent
metadata-only dashboard review verified:

- Name: `drapixai-transactional-mail-20261023`
- Permission: **Sending access**
- Domain: **mail.drapixai.com**
- Provider record UUID: `a28242c6-ba11-41f8-b30b-bdfaccec623c`
- Sending uses: **0** at review; authentication alone is not a sent message.

The agent did not read the generated value or reveal screen. The owner supplied
the local credential privately; its correspondence to the named dashboard key
is based on that handoff, not a disclosed-value comparison.
Proof of verified scope:
`runtime/launch-evidence/resend-replacement-mail-key-verified-20261023.png`.

## Private installation and authentication verified

`deploy/scripts/production-smtp-credential.ps1` reuses the existing tested Windows
DPAPI/ACL store through a new **email-production** purpose. The separate file is
`%LOCALAPPDATA%/DrapixAI/secrets/production-email/smtp.credential.xml`, outside
OneDrive. Current-user/SYSTEM access, owner checks, reparse/synced-path rejection
and refusal to overwrite apply. Existing staging/database files stay separate.

```powershell
& 'C:\Users\tanis\OneDrive\Desktop\Drapixai\deploy\scripts\production-smtp-credential.ps1' -Action Install
```

Only paste the new key into its hidden prompt. The wrapper pipes it in memory to
the existing fixed `smtp.resend.com:465` certificate-verified authentication
probe. It sends zero messages, never connects the app or database, and does not
revoke the old key or change real environment files. The verifier's source file
retains its staging name but the credentials and storage profiles are distinct.

The six synthetic store groups passed, including production/staging separation,
restricted ACLs, no plaintext persistence and refusal to overwrite. PowerShell
syntax passed. After the owner's private installation, the agent ran the real
`-Action Verify` probe successfully: `passed: true`, `smtp.resend.com:465`,
certificate-verified TLS, `authenticated: true`, `messagesSent: 0`,
`applicationConnected: false`. This supersedes the earlier not-installed Status.
It proves credential authentication, not sender delivery or application cutover.

This Windows encrypted file is not a Linux production secret manager and is not
portable to the new workstation. Preserve the key in the owner's password
manager for later approved managed-secret/mounted-file provisioning.

## Cutover and retirement still required

1. Finish identifying old-key consumers, including external services. Create
   separate domain-limited outreach credentials only if those workflows need them;
   do not broaden this transactional key to cover unknown consumers.
2. Bind the appropriate isolated application environment to its own credential;
   verify authorized account/delivery/failure flows. Any new external test email
   needs explicit recipient/purpose authorization.
3. Confirm no required consumer depends on the old credential, then revoke it
   through a controlled cutover. Reconcile errors before retrying sends.
4. Remove retired secret assignments from active local configurations without
   deleting unrelated env data; handle OneDrive/history/backup exposure through
   revocation and the coordinated cleanup plan. Do not assume deleting one copy
   erases the historical secret everywhere.

Old-key retirement, production deployment and end-to-end mail acceptance remain
open. No Standard CatVTON configuration or GPU operation was changed.
