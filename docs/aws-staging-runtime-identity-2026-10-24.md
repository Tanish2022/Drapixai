# Staging storage runtime identity — 24 October 2026

Status: owner-approved Windows identity setup and authentication check completed.
The dedicated CA/client certificates, scoped policy, role, anchor and profile
exist. AWS issued a temporary session and STS confirmed the expected staging
role/account. Application storage, Linux deployment and authorization/retention
drills remain open. No S3 request was made by the authentication probe.

Subsequent [25 October storage verification](aws-staging-storage-verification-2026-10-25.md)
passed staging metadata/prefix checks and root/outside-prefix denials. The
recorded production bucket returned NoSuchBucket, so production isolation is
still unaccepted. The owner-approved bounded live staging erasure drill has
since passed: six synthetic data versions and one test marker cleaned up,
with retries and final absence verified.
The follow-up also found a successful earlier production-bucket deletion in
CloudTrail; the owner has confirmed intentionally deleting that bucket.
Historical blanket preservation claims are corrected in the follow-up.
The identity verification itself did not alter buckets.
The [replacement production bucket](production-storage-replacement-2026-10-25.md)
now supplies live metadata/listing denial evidence for the staging role;
production object/write/delete and runtime-role verification remain open.

## Approved execution and verified result

The owner approved the reviewed scope, then approved an adjusted console
sequence after automatic review blocked profile creation: AWS's console cannot
create a disabled profile. The only permitted anchor stayed disabled while the
profile was created and immediately disabled. Saved settings were checked before
enabling the profile and anchor. No trust condition or permission was broadened.

| Item | Verified result |
| --- | --- |
| Trust anchor | `arn:aws:rolesanywhere:ap-south-1:323965931786:trust-anchor/d74aba83-7e91-41d9-9727-652b968273aa`; `drapixai-cpu-staging-windows`; external public CA bundle matches local public certificate; enabled after checks. |
| Policy | `arn:aws:iam::323965931786:policy/DrapixAICpuStagingStorage`; full saved JSON matches the reviewed policy. The console's summary warning is not the authorization evidence; the full document was read back. |
| Role | `arn:aws:iam::323965931786:role/drapixai-cpu-staging-storage`; one attached policy, same policy as permissions boundary. Full saved trust JSON matches the rendered exact-anchor/account/subject/issuer constraints after object-key normalization. |
| Profile | `arn:aws:rolesanywhere:ap-south-1:323965931786:profile/a15e5850-4082-4e70-ada6-c4d770c85cdc`; only the staging role, 900 seconds, custom session name not accepted, `Environment=cpu-staging`. Enabled after saved checks. |
| Certificate mappings | Only `x509Subject/CN` and `x509Issuer/CN`. First save did not retain issuer mapping; readback caught this before enabling. Issuer was added separately and both mappings were verified. |
| Local keys | Installer created two RSA-3072 CNG keys, verified non-exportability and the two-certificate chain. No global Trusted Root modification or private-key export. |
| Expiry | Client: 23 November 2026 03:52 IST (`2026-11-22T22:22:28Z`); CA: 22 January 2027 03:52 IST (`2027-01-21T22:22:28Z`). Renewal and its ownership remain an operational task; no reminder was scheduled. |
| Authentication | At `2026-10-23T22:32:14.433Z` (24 October IST), explicit SDK credential_process obtained temporary credentials; STS returned account `323965931786` and the exact assumed staging role. Requested 900 seconds; 899 remained when checked. |
| Credential custody | Helper checksum and AWS Authenticode signature reverified. Only public selectors/config written into ignored runtime directory; temporary credentials went directly into SDK memory, never printed or saved. No default AWS profile/environment/app configuration changed. |
| Provider side effect | AWS also created its `AWSServiceRoleForRolesAnywhere` service-linked role during anchor setup; it was observed in the role list. No IAM user key was created. |
| Scope held | Zero S3 calls, uploads or deletions; existing bucket/user and production resources preserved. No paid Private CA. No Standard CatVTON changes. |

The live probe is `deploy/scripts/staging-storage-auth-check.mjs`. `--prepare`
creates only a public subject/issuer/serial selector, isolated named profile and
empty credentials file, refusing overwrite. `--authenticate` verifies its exact
config/helper digest, ignores ambient AWS variables, uses only `fromProcess`,
checks temporary credential expiry, and makes TLS-validated regional STS
GetCallerIdentity. It sanitizes failures and writes only non-secret evidence.
It never calls S3 or starts a credential server. Run under this Windows user;
the config does not establish access from Linux Docker or another workstation.

Ignored execution evidence under `runtime/launch-evidence/`:

- `aws-staging-runtime-identity-execution-20261024.json`
- `aws-storage-authentication-20261024.json`
- `aws-storage-runtime-policy-readback-20261024.json`
- `aws-storage-runtime-trust-readback-20261024.json`
- `aws-storage-role-permissions-readback-20261024.txt`
- `aws-storage-profile-enabled-readback-20261024.txt`
- `aws-storage-anchor-enabled-readback-20261024.txt`
- `aws-storage-profile-enabled-20261024.png`
- `storage-identity-public-20261024/` contains only public PEMs/metadata/config.

Caller identity is not proof of effective S3 permissions. Positive prefix
access, production denial, TLS negative tests, version-aware erasure, restore,
revocation/expiry, container integration and tenant isolation are still untested
against this identity. Upload/deletion drills require separate disposable-object
approval. Existing broad `drapix` user access remains a separate unresolved risk.

## Credential defect fixed locally

`apps/api/src/lib/storage.ts` explicitly constructed two-part credentials from
environment variables and omitted `AWS_SESSION_TOKEN`. A real AWS SDK signed
request, intercepted before transport with synthetic credentials, reproduced
the missing security-token header. That breaks temporary environment credentials.
The client now carries the session token when present. The default SDK provider
chain remains intact when explicit keys are absent. No dependency was added.

`apps/api/src/scripts/storage-credential-tests.ts` verifies actual SDK signing:
temporary environment credentials retain their signed token; existing synthetic
two-part credentials still sign; and an isolated local credential_process is
resolved through the SDK default chain. Storage summaries do not expose the
synthetic secrets. No AWS request is made. The command is wired into release CI.

Validation:

- API TypeScript passed.
- All three offline credential-signing groups passed.
- Existing storage-erasure regression: 29 loopback S3 XML checks passed.
- Full local launch suite passed with loopback permitted: 95/95 security-boundary
  and 21/21 password checks, plus the disposable HTTP fixture guard.
- Three identity-plan checks passed: exact-anchor scope/rejection cases,
  permission-document scope and disabled single-role profile constraints.
- Certificate installer PowerShell parsed; Plan/Status passed during preparation.
  Subsequent approved Install and live helper authentication passed as above.

An initial fake access-key identifier resembled a real AWS access-key pattern
and was caught by the secret scanner; it was replaced with an unmistakable
synthetic identifier. A later restricted-sandbox suite failed five socket
fixtures. The unchanged HTTP/Redis fixtures passed with loopback permitted.
Neither issue was resolved by weakening a scanner, timeout or security control.
Hosted CI, release images and effective S3 authorization tests remain open.

## Reviewed access specification

Target account: `323965931786`, region `ap-south-1`. Target bucket only:
`drapixai-cpu-staging-323965931786-ap-south-1`.

| Resource | Reviewed configuration |
| --- | --- |
| Customer-managed policy | `DrapixAICpuStagingStorage`, from `deploy/staging/storage-runtime-policy.proposed.json` |
| IAM role | `drapixai-cpu-staging-storage`; attach that policy for permissions and use the same policy as its permissions boundary to cap later grants. Role MaxSessionDuration 3600 seconds; profile caps issued sessions to 900. |
| Roles Anywhere trust anchor | `drapixai-cpu-staging-windows`, external public CA bundle generated specifically for this task. Keep disabled during role/profile setup; if the console creates it enabled, immediately disable it before adding any matching role. No AWS Private CA. |
| Role trust | Only rolesanywhere.amazonaws.com, exact newly-created anchor ARN in this account/region, exact SourceAccount, subject CN and issuer CN. No wildcard anchor. |
| Roles Anywhere profile | `drapixai-cpu-staging-storage`, only this role, 900-second sessions, custom role-session-name disabled; explicitly map subject and issuer CNs used by trust conditions. See owner-approved disabled-anchor creation sequence above. |
| Windows CA | RSA 3072/SHA-256; CN `DrapixAI-CpuStaging-CA-20261024`; 90-day validity; path length 0. |
| Windows leaf certificate | RSA 3072/SHA-256; CN `DrapixAI-CpuStaging-Windows-20261024`; 30-day validity; client authentication/digital signature. |
| Private key custody | Non-exportable Windows CNG keys in this user's CurrentUser/My store. No PFX/private PEM, source-controlled key or global Trusted Root installation. This is software-backed protection, not verified hardware/TPM isolation. |
| Public artifacts | CA/leaf public PEM, non-secret metadata/selector/config under ignored `runtime/launch-evidence/storage-identity-public-20261024/`. Only public CA registered with AWS. |
| Helper | Official AWS signing helper 1.8.5 downloaded; published SHA-256 and Windows Authenticode signature verified; version command returned 1.8.5. Recheck integrity before credential use. |

The permission document permits bucket location/versioning reads, prefix-limited
listing/version listing, and object read/write/delete (including permanent
version deletion) only under `garments/`, `tryon-review/` and
`staging-verification/`. PutObject requires the AES256 server-side-encryption
header used by the application. Ordinary tenant isolation remains the API's
responsibility; a shared application role does not isolate tenants by itself.

The policy explicitly denies S3 access outside the staging bucket. It omits IAM,
bucket creation/deletion, policy changes, ACL changes, versioning suspension,
Object Lock bypass, broad bucket listing, legacy `session/` and `outputs/`, and
all production bucket access. Legacy async rendering stays disabled. The role
cannot run the administrative bucket initializer, whose permissions are separate.

Review files:

- `deploy/staging/storage-runtime-policy.proposed.json`
- `deploy/staging/storage-runtime-trust.template.json`
- `deploy/staging/storage-runtime-profile.proposed.json`
- `deploy/scripts/render-staging-storage-trust.mjs`
- `deploy/scripts/staging-storage-certificate.ps1`

The trust template contains an explicit unresolved anchor UUID and is not
deployable unchanged. The renderer accepts only one exact UUID ARN in the
approved account/region, rejecting missing/wildcard/foreign inputs without
emitting a policy. The real created anchor/name/public-certificate binding must
also be checked in AWS; a syntactically valid UUID alone proves no ownership.
Local policy checks are not an AWS IAM simulator or proof of effective access.

## Installation and scope boundaries

The approved installation generated the dedicated local certificate pair using the
installer's explicit confirmation switch, validated CNG export policy and the
issued chain, then registered only the public CA in AWS. The named policy,
role and profile were created with trust rendered from the actual anchor ARN,
and readback was verified before activation. Stop on conflicting
existing names, invalid certificates or unexpected grants; never overwrite an
unreviewed identity. The initially disabled profile/anchor are enabled only
after those checks within the approved scope.

```powershell
& 'C:\Users\tanis\OneDrive\Desktop\Drapixai\deploy\scripts\staging-storage-certificate.ps1' -Action Plan
```

Install is a state-changing action requiring owner approval; Plan
generates no keys. Approved Install passed. On partial failure the installer
preserves existing keys and refuses blind replacement; inspect before repairing.

Configure a narrowly selected credential_process (subject, issuer and serial),
using the verified helper and fixed role/anchor/profile ARNs. Credential JSON
must go straight to the SDK, never chat, logs, command arguments or a plaintext
repo env file. Do not run the helper's unauthenticated credential server or open
a credential port. Existing env secrets may take precedence over a profile:
clear competing credential variables for the isolated process and prove the
actual assumed identity before touching storage.

Windows CNG can support native Windows operator/API checks. A Linux Docker
container cannot execute the Windows helper or directly use that certificate
store. No credential bridge or key export is proposed. Full container/workstation
deployment needs an approved Linux-compatible key/helper bootstrap and separate
configuration. This step is not deployment certification.

Approval for identity setup/authentication does not authorize test uploads or
deletions. Obtain disposable-object/usage scope before drills. Preserve the
existing production bucket, `drapix` user and account-wide settings. No paid
Private CA, EC2 host, addon or new IAM user access key is proposed.

Disable the new profile/anchor to stop new sessions; existing issued sessions can
remain valid until expiry (profile maximum 15 minutes). Establish renewal before
the 30-day leaf expiry and test revocation/expiration/production denial. No
scheduled automation or external message has been created. Existing broad-user
access, account public-block gaps and application retention remain separate risks.

Standard CatVTON pins, inference configuration and GPU code are unchanged.

Preserved historical preparation evidence:
`runtime/launch-evidence/aws-staging-runtime-identity-preparation-20261024.json`,
`storage-identity-launch-regression-permitted-20261024.log`, and
`aws-storage-trust-anchor-prepared-20261024.png`. These record the earlier
unsubmitted/pre-approval state; execution evidence above records the new state.

## Primary references

- [AWS off-AWS authentication setup](https://docs.aws.amazon.com/rolesanywhere/latest/userguide/getting-started.html)
- [AWS helper and secure-store support](https://docs.aws.amazon.com/rolesanywhere/latest/userguide/credential-helper.html)
- [Trust conditions and certificate mappings](https://docs.aws.amazon.com/rolesanywhere/latest/userguide/attribute-mapping-and-trust-policy.html)
- [Session duration and expiration](https://docs.aws.amazon.com/rolesanywhere/latest/userguide/authentication-create-session.html)
- [Microsoft certificate/key options](https://learn.microsoft.com/en-us/powershell/module/pki/new-selfsignedcertificate?view=windowsserver2025-ps)
