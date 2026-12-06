# Staging S3 provisioning — 24 October 2026

Status: approved bucket configuration completed and verified through AWS console
readback. Application storage, retention and runtime-isolation gates remain open.

**25 October correction:** the later [CloudTrail review](aws-staging-storage-verification-2026-10-25.md)
found a successful deletion of the earlier production bucket at 03:20:28 IST on
24 October, before staging creation at 03:24:15. The preservation statement
below is disputed by that audit event; it must not be relied on as evidence.
The owner subsequently confirmed intentional deletion. The new staging bucket
remains present. The separately approved [25 October staging lifecycle drill](aws-staging-storage-verification-2026-10-25.md)
passed encrypted version upload/read/erasure, retry and exact-key cleanup;
the broader staging/privacy gates remain open.

The owner explicitly approved creating this empty bucket and applying the
reviewed deny-only HTTPS/TLS policy. Approval excluded uploads, new IAM
credentials, paid add-ons and changes to the existing bucket/user.

| Item | Verified result |
| --- | --- |
| Account | `323965931786` |
| Bucket | `drapixai-cpu-staging-323965931786-ap-south-1` |
| Region / namespace | Mumbai `ap-south-1`; general purpose, global namespace |
| Creation | AWS success message; creation timestamp shown as 24 October 2026 03:24:15 IST |
| Contents at creation | Zero objects; no upload, download or deletion performed |
| Public access | All four bucket Block Public Access flags on |
| Ownership | Bucket owner enforced; ACLs disabled |
| Default encryption | SSE-S3; SSE-C blocked. Console's Bucket Key flag is enabled, but no KMS key was created or SSE-KMS selected. |
| Versioning | Enabled; MFA delete disabled |
| Object Lock | Disabled |
| Tag | `Environment=cpu-staging` |
| Transport policy | Saved successfully; two Deny statements scoped only to this bucket and its objects. Non-AWS-service client requests require HTTPS and TLS >=1.2. AWS service principals are excluded from these network-context Deny conditions. No Allow statement is added. |

Policy source, retained at its reviewed filename:
`deploy/staging/cpu-storage-transport-policy.proposed.json`.
SHA-256: `1f013d61b557516af83e1842ef50a604ebde8593e50bdb3b03f1db231deebf8d`.

The saved policy was read from the console's DOM-backed read-only textbox,
parsed, and compared with the approved file. AWS reordered condition keys and
serialized the TLS threshold as the string `"1.2"`; after only numeric-threshold
normalization and object-key sorting, the complete structures match. Resources,
conditions, actions, principals, effects and both statements match. AWS accepted
the save; this is not an IAM simulation or a signed HTTP/TLS negative test.

Evidence under ignored `runtime/launch-evidence/`:

- `aws-staging-storage-provisioning-20261024.json`
- `aws-staging-policy-readback-20261024.json`
- `aws-staging-properties-readback-20261024.txt`
- `aws-staging-bucket-created-empty-20261024.png`
- `aws-staging-policy-saved-20261024.png`
- `aws-staging-properties-verified-20261024.png`

## Remaining work and boundaries

The existing `drapixai-prod-assets-323965931786-ap-south-1-an` bucket, `drapix`
user, account-wide public-access settings and Standard CatVTON configuration
were not changed. No application configuration was bound to the new bucket.

A separate bucket is not proof of IAM isolation. The existing user's broad
AmazonS3FullAccess grant includes S3 resources generally; other effective denies
were not evaluated. Do not use that identity for staging. Prepare a dedicated
least-privilege runtime role and its trust/bootstrap mechanism, review the exact
access, then obtain the required approval before creating that security-sensitive
access. No new IAM credential/role creation is authorized by this bucket approval.

The subsequent [runtime identity record](aws-staging-runtime-identity-2026-10-24.md)
documents separately approved and completed policy/role/anchor/profile setup,
non-exportable Windows certificates and a successful temporary-session/STS
identity check. Saved policies/trust/profile were checked before enabling.
No S3 call was made by that probe; effective object authorization, retention and
Linux deployment remain open. The bucket approval itself did not authorize IAM.

Before any application upload, verify the runtime credential path, production
access denial, prefix permissions, TLS denial, version-aware erasure, restore,
retention/orphan cleanup, monitoring and private deployment. Lifecycle/backup/
CloudTrail completeness is not established. Upload and deletion drills need
explicit disposable-object scope. No stored customer data was read.

The initial read-only findings remain in
[the AWS assessment](aws-storage-assessment-2026-10-24.md). Public launch and the
broader P0 storage/privacy/operations gates have not been accepted.
