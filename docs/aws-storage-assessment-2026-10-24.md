# AWS storage assessment — 24 October 2026

Follow-up: the owner subsequently approved a separate empty staging bucket and
TLS policy. Creation and saved-setting verification are now complete; see
[the provisioning record](aws-staging-storage-provisioning-2026-10-24.md).
The findings and preparation statements below retain the initial read-only,
pre-approval assessment. **25 October correction:** CloudTrail records a later
successful deletion of the existing bucket at 24 October 03:20:28 IST. The
blanket preservation claim is disputed; the operator is not attributed. See
[the audit follow-up](aws-staging-storage-verification-2026-10-25.md).

Scope: authenticated, read-only AWS console review of the owner-supplied bucket,
account S3 public-access settings and existing IAM identity/role metadata.
The owner explicitly requested preserving the existing bucket because its
current consumers are unknown. No object names/content were inspected, objects
uploaded/deleted, credentials revealed/created or provider settings changed.

## Verified target and observations

Account: `323965931786`, display name Tanish. This proves the signed-in account
and bucket association, not legal ownership by the LLP.

Bucket: `drapixai-prod-assets-323965931786-ap-south-1-an`, Mumbai `ap-south-1`.
Created 29 March 2026. The all-region general-purpose bucket list displayed one
bucket. Its production-like name and owner uncertainty prevent treating it as
isolated staging or authorizing mutation/deletion tests there.

| Control | Observed setting | Implication |
| --- | --- | --- |
| Bucket Block Public Access | All four flags on | Public ACL/policy exposure is blocked by this bucket setting; not proof that every authenticated principal is appropriately restricted. |
| Account Block Public Access | All four flags off | Missing account-wide guard against public settings on other/future buckets. This does not make the reviewed bucket public. |
| Object ownership / ACLs | Bucket owner enforced; ACLs disabled | Policy-based access; no public/authenticated-group ACL grants displayed. |
| Bucket policy | No policy to display | No bucket-level TLS-only deny or VPC-endpoint restriction was verified. Identity/organization policies could impose additional controls and were not fully evaluated. |
| CORS | No configurations to display | No cross-origin browser allowance configured. CORS is not an authorization boundary. |
| Default encryption | SSE-S3; SSE-C blocked | New writes have default S3-managed encryption. Individual historical objects were not inspected; disabled KMS Bucket Key is not a defect for SSE-S3. |
| Versioning / MFA delete | Both disabled | Does not satisfy the repository's version-aware restoration/erasure prerequisites. No setting was enabled on this uncertain production bucket. |
| Lifecycle / replication | No lifecycle rules; no replication rules | Provider expiry/replication not configured here. This alone does not prove application erasure is absent or that no external backups exist. |
| Object Lock | Disabled | No bucket-level WORM requirement observed. Do not enable it for temporary personal images without a justified retention requirement; locked versions can prevent deletion. |
| Server access logging | Disabled; no CloudWatch log deliveries configured | Storage audit coverage needs review. CloudTrail data-event configuration remains unverified; the S3 tab only links to CloudTrail. |
| Other properties | Website hosting, EventBridge, transfer acceleration disabled; zero event notifications | No change requested or made. |
| Root protections | IAM dashboard: root MFA enabled; no active root access keys | Provider configuration evidence only; recovery/fresh challenge not tested. |
| Existing IAM user | `drapix`: AWS-managed AmazonS3FullAccess attached directly, no permissions boundary | Broad S3 permissions; unsuitable as the staging application identity. Active credentials, consumers and effective permissions under SCPs/other denies were not established. Preserve access until coordinated migration. |
| Existing IAM roles | Three service-linked roles: ResourceExplorer, Support, TrustedAdvisor | No dedicated application/staging workload role found in this list. No role/trust policy was created. |

## Remediation order

1. Preserve the owner-supplied bucket and existing `drapix` access while tracing
   previous deployments. Do not connect CPU staging to that bucket.
2. Review account-wide Block Public Access tightening separately; it affects
   every bucket/access point and requires scope/consumer review before applying.
3. Create a separate empty private staging bucket only after owner approval.
   A prepared, unsubmitted form uses
   `drapixai-cpu-staging-323965931786-ap-south-1` in Mumbai, general purpose/global
   namespace, bucket-owner-enforced ownership, all public-access blocks on,
   versioning enabled, SSE-S3 default encryption, Object Lock disabled, and tag
   `Environment=cpu-staging`. No production bucket settings are copied.
4. The proposed initial hardening includes
   `deploy/staging/cpu-storage-transport-policy.proposed.json`: deny-only,
   restricted to the new staging bucket/objects, denies non-TLS client requests
   and TLS below 1.2, with AWS service-principal exceptions for redacted network
   context. JSON/target/scope checks passed; AWS validation and enforcement are
   not tested yet. It grants no read/write access and has not been applied.
   Before any application connection/upload, configure a dedicated
   least-privilege staging workload identity.
   Test denial of production bucket access and bucket-policy/versioning
   administration. Do not reuse the broad `drapix` identity or create static
   access keys as a shortcut. The on-premises workload-identity/bootstrap method
   and network boundary still need selection and verification.
5. Establish purpose-specific retention and orphan/multipart cleanup. Run
   version-aware erasure/restore drills only on explicitly disposable synthetic
   objects in the new staging bucket. Lifecycle is not proof of immediate erasure.
6. Verify monitoring, independent backup scope, application/database reference
   cleanup and versioning/permission invariants before accepting storage gates.

The proposed bucket incurs normal AWS usage-based charges for storage, requests,
versions and transfer. No recurring fixed-price upgrade, KMS key, paid monitoring
addon or test upload is included in the creation proposal. No cost ceiling or
future test traffic has been approved by preparing the form.

## Evidence and limits

Ignored evidence: `runtime/launch-evidence/aws-storage-assessment-20261024.json`
and screenshots `aws-bucket-permissions-20261024.png`,
`aws-bucket-properties-20261024.png`, `aws-bucket-management-20261024.png`,
`aws-account-public-access-off-20261024.png`, `aws-iam-dashboard-20261024.png`,
`aws-drapix-user-permissions-20261024.png`,
`aws-staging-bucket-prepared-20261024.png`.

No HTTP/anonymous access probe, penetration test, data restore/erasure drill,
application credential test, IAM simulation, CloudTrail/backup audit or live
staging deployment occurred. Bucket security, environment isolation and privacy
retention gates remain open. Standard CatVTON and GPU settings are unchanged.

Primary references checked on this date:

- [AWS S3 security practices](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html)
- [AWS bucket policy examples, including transport conditions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/example-bucket-policies.html)
- [Versioning, deletion markers and charges](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html)
- [Object Lock and deletion restrictions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html)
- [AmazonS3FullAccess policy](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AmazonS3FullAccess.html)
- [AWS TLS condition keys and service-principal exceptions](https://docs.aws.amazon.com/AmazonS3/latest/userguide/amazon-s3-policy-keys.html)
- [S3 usage pricing](https://aws.amazon.com/s3/pricing/)
