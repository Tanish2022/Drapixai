# Replacement production storage — 25 October 2026

The owner requested a new bucket to replace the intentionally deleted one.
Created and verified an empty, distinct production storage foundation:

`drapixai-prod-assets-v2-323965931786-ap-south-1-an`

This creates no application connection, production runtime credentials, restored
data or public launch. The staging bucket and its policy were not changed.

| Setting | Verified result |
| --- | --- |
| Account / Region | `323965931786`, Mumbai `ap-south-1` |
| Namespace | Account Regional namespace; selected in the console. Prefix `drapixai-prod-assets-v2`, AWS suffix `-323965931786-ap-south-1-an`. |
| ARN | `arn:aws:s3:::drapixai-prod-assets-v2-323965931786-ap-south-1-an` |
| Created | Console success; 25 October 2026 03:15:37 IST |
| Contents | Zero objects at creation; no upload, download or deletion performed in this bucket. |
| Public access | All four bucket Block Public Access settings on. |
| Ownership | Bucket owner enforced; ACLs disabled. |
| Encryption | Default SSE-S3; SSE-C blocked. No KMS key created. Console Bucket Key flag is enabled but applies when KMS encryption is used; this bucket uses SSE-S3. |
| Versioning | Enabled; MFA delete disabled. |
| Object Lock | Disabled; no immutable retention commitment imposed. |
| Tag | `Environment=production` |
| Transport policy | Two Deny statements: non-service client requests require HTTPS and TLS >=1.2. Exact bucket/object ARNs; AWS service-principal exception; no Allow statement. |
| Other defaults observed | ABAC, server access logging, transfer acceleration, requester pays and static website hosting disabled. No event notifications configured. CloudTrail object data-event coverage remains unverified. |

The deny-only policy is saved at
`deploy/production/storage-transport-policy.proposed.json`.
SHA-256: `8d4096321a07a150d6b0b2f68f11dcf4b1b8a23a9508125e9bb529f3744ac90e`.
Both complete saved statements match the local policy after object-key sorting
and normalizing AWS's serialized TLS threshold string `"1.2"` to numeric `1.2`.
AWS accepted the save. This does not constitute a signed insecure-transport
negative test or proof of network/VPC isolation.

## Real staging-role denial checks

`deploy/scripts/verify-production-storage-boundary.mjs` reused the verified
Windows certificate authentication path, ignored ambient AWS credentials,
and confirmed the expected assumed staging role/account through STS. Temporary
session had 899 seconds remaining. Against this independently console-verified
existing production bucket, all three operations returned `403 AccessDenied`:

- GetBucketLocation
- GetBucketVersioning
- ListObjectsV2 with MaxKeys 0

This supplies actual live metadata/listing denial evidence for the replacement
target. It supersedes the absence of an existing target for those checks; the
former bucket's `NoSuchBucket` never becomes a pass. Production object read,
write/delete negative testing, a production runtime role and reverse isolation
remain unverified. No IAM grant or access key was added. No object content was
read by this verifier; credentials were not printed or persisted.

## Deployment handover and remaining gates

Use the exact full bucket name above for a future reviewed production cutover.
Current live/local app environment files and `api.production.example` were not
changed; the latter's bucket name is still an example. No data from the deleted
bucket was restored. The new name avoids automatically reconnecting old configs.

Before customer uploads, configure and verify the dedicated production runtime
role and custody, review the existing `drapix` user's broad S3 grant, bind the
application deliberately, and verify object permissions, retention scheduling,
database-reference cleanup, recovery/alerts, and audit logging. Root MFA present
and no active root access keys were verified earlier today, but production
operational and independent security acceptance remain open.

Normal AWS storage/request usage billing applies; no paid Private CA, KMS key,
replication destination, logging destination or other paid add-on was created.
No Standard CatVTON configuration, dependency or GPU code was changed.

Evidence under ignored `runtime/launch-evidence/`:

- `aws-production-v2-created-20261025.png` and `.txt`
- `aws-production-v2-permissions-readback-20261025.txt`
- `aws-production-v2-properties-readback-20261025.txt`
- `aws-production-v2-policy-readback-20261025.json`
- `aws-production-v2-staging-denial-20261025.json`
- `aws-production-v2-provisioning-20261025.json`

[AWS namespace documentation](https://docs.aws.amazon.com/AmazonS3/latest/userguide/gpbucketnamespaces.html)
describes the account/Region suffix and reserved `-an` naming.
