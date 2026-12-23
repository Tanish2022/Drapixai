# Original Neon staging retirement disposition

**Draft for review · 22 December 2026 · Retirement blocked**

The proposed disposition is to preserve the original database as restricted evidence and use the separate Oracle staging database for continued testing. The observations below come from the operator handoff and the [incident investigation](../launch-remaining.md#staging-audit-incident-463). This memo grants no deployment, archive deletion or access revocation authority.

## Why the original history remains unresolved

In `drapixai_staging`, audit ID 463 records the 16 December Phase 3 signup test logout. The test process generated an ephemeral signing key in memory and exited without persisting it. The event matches the test account and the earlier backup. A read-only check verified 795 of 796 signatures with zero broken links. The missing key prevents authentication of row 463. The row remains unaltered. Preserve it and all adjacent history without exemptions or re-signing.

The legacy writer on `antpc` was `drapixai-oracle-merchant-api-1`, image `drapixai-private/oci-staging-api:summary-v3`, PID 2596. It stopped on 22 December 2026 at 16:03 IST. The subsequent 30 minutes 45 seconds showed zero inserts, updates or deletes. The last observed audit ID was 926 at 15:45:01 IST. This is an identifier, not a count of verified signatures. Keep the writer stopped and obtain fresh evidence of quiescence before final disposition.

## Evidence inventory

| Item | Recorded observation |
| --- | --- |
| Windows DPAPI archive | `retirement-2762f32988a34a2d.dump.dpapi` |
| Local encrypted archive SHA-256 | `5185880fe50546aeb721b41fe760b027ec7f7bcc9bde36040a584fd1d852e000` |
| Local isolated PostgreSQL restore | Passed across 40 tables and 18 sequences |
| Mumbai archive destination | `s3://drapixai-audit-archive-323965931786-ap-south-1/` |
| Bucket configuration at provisioning | Object Lock Governance, 365 days, Block Public Access 4/4, versioning on |
| SSE-KMS identifier | `arn:aws:kms:ap-south-1:323965931786:key/039d5643-a1ae-4aa9-8345-a168bf27f00b` |
| Promoted staging lineage | `drapixai_oci_93f05573` via Bastion, 242/242 signatures verified, 8/8 MFA relationships matched |

## Verified off-site recovery

The operator supplied the following version-specific upload and independent restore results. The S3 dump uses SSE-KMS with the exact key above. Versioning is enabled and Object Lock Governance retention is 365 days, through **2027-12-23 03:11:50 IST**.

| S3 object | Version ID | Verification |
| --- | --- | --- |
| `retirement-2762f32988a34a2d.dump` | `0QoLMSAxgN1yr4gqnAvvh0Nd4A42rdcw` | 211,470 bytes. Raw SHA-256 `3174f63dcab3efe7d511f275cb922433f71f6acb9b2a2bf009aea77195f3cb2d` |
| `retirement-2762f32988a34a2d.dump.dpapi.json` | `6KYPuIz.6GrCZ3NfU8loPNPCgyBrEizg` | Companion manifest |

AWS KMS recovery required no Windows DPAPI access. The retrieved dump matched the raw dump bit for bit by SHA-256. The separate local checksum above covers the DPAPI-encrypted file. The network-isolated PostgreSQL restore recovered 40 tables, 18 sequences and 887 audit rows. The latest audit ID was 926 and the fingerprint of row 463 was identical. The operator removed the temporary files and container after the drill.

The fingerprint confirms preservation. The missing historical signing key still prevents authentication of row 463. Recheck the isolated lineage independently with the candidate runtime before cutover.

## Required closure record

| Requirement | Status | Evidence or remaining action |
| --- | --- | --- |
| Off-site S3 upload SHA-256 | **VERIFIED** | See the pinned dump and manifest versions and raw digest above. |
| Off-site S3 restore drill | **PASSED** | Independent KMS recovery and isolated restore matched the inventory and row 463 fingerprint. |
| Legacy access revocation | **PENDING** | Record the authorized scope, Neon revocation timestamp in UTC, executor and denied-access check. Both databases currently share a branch. Protect the isolated service and any shared roles before revoking legacy access. Defer branch-wide revocation until the isolated service is independent. |
| Founder sign-off | **PENDING** | Name, date, decision and reference to reviewed evidence |
| Technical Lead sign-off | **PENDING** | Name, date, independent verification and approved access change |

Keep `audit-chain-staging` blocking. Review Governance bypass permissions, obtain both sign-offs and require a separately reviewed gate decision before accepting a successor lineage. No historical release approval transfers. Preserve existing records even after revocation.
