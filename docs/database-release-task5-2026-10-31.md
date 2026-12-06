# Follow-on Task 5 — database release preparation

31 October 2026. Local release tests and fresh read-only Neon planning passed.
**No live migration, grants, restore, role/password change or application cutover
was performed.** The three migrations remain pending. This task number belongs
to the follow-on list, separate from original Task 5 authentication/assent.

## Fresh staging observation

The existing private Windows credential wrapper ran **Plan** against the pinned
schema-only staging branch `br-wispy-night-a10st2um`, database `drapixai_staging`,
owner `neondb_owner`. The canonical verifier matched the twelve applied migration
checksums and found precisely these three pending entries:

| Pending migration | Release behavior to review |
| --- | --- |
| `20261027130000_shopify_expiring_tokens` | Adds refresh/expiry metadata and token-refresh lease table. Existing installations retain null expiry/refresh values; no invented authorization. Fresh merchant authorization remains required. |
| `20261030090000_shopify_catalog_reliability` | Adds durable catalog versions/leases and preparation ledger. Active installations get a reconciliation request. Existing Shopify products marked processing become reconciliation-required; non-Shopify processing is unaffected. Old external work must drain before rollout. |
| `20261031090000_email_delivery_events` | Adds minimized event metadata, persistent recipient blocks, constraints and a monotonic suppression trigger. Callback feature remains off until separate host/provider/secret acceptance. |

The runtime role exists. PUBLIC CONNECT is false for the two company staging
databases, `drapixai_staging` and `neondb`; managed `postgres`/`template1` remain
unchanged. PUBLIC is a PostgreSQL privilege group, not proof of anonymous access.
This plan read migration/catalog metadata only, not customer records. It does
not re-prove runtime DML, tenancy, network isolation, backups or every grant.

Read-only live receipt:
`runtime/launch-evidence/neon-staging-plan-20261031T003642505.json`.

## Verified release defects fixed locally

| Defect | Reproduction / fix | Deployment limit |
| --- | --- | --- |
| Windows Plan rejected a legitimate pending release. | Its old exact-count verifier required all source migrations already applied. Planning now invokes the existing canonical checksum/prefix inspector through a bounded child with a restricted environment and no URL argument. Fresh live Plan returns 12 applied / 3 pending. | Does not apply anything or make a pending release ready. |
| Direct Windows Migrate bypassed the canonical release/backup preflight. | Removed that deploy path; both PowerShell and TypeScript refuse the legacy action before a DB client/operation is started. Required workflow is the reviewed exact-release/backup procedure. | The canonical shell credential-argument defect below must be fixed before real execution. |
| Broad reprovisioning could erase complaint suppression and grant unreviewed objects access. | Exact old grant primitives reproduced runtime deletion of a synthetic complaint block and automatic writes to a future table. Both policies now allowlist 26 ordinary application tables and 18 required sequences. Email events get SELECT/INSERT/DELETE; suppression gets SELECT/INSERT/UPDATE. Protected audit/terms keep SELECT/INSERT only. Future object defaults deny access; repeat provisioning does not grant unknown table/sequence access. | SQL changes are unapplied on Neon. A restricted shared runtime DB role is not per-tenant RLS; application tenant checks remain required. |
| Proposed email grants had weaker preparation guards. | Require the expected database, owner role, existing runtime role and finished email migration ledger entry; reset old runtime/PUBLIC table grants before granting the narrow set. Wrong-database execution rejects atomically. | Endpoint/branch pinning and full checksum/ledger review still belong in the operator workflow, not a database-name assumption alone. |

Changed files: `apps/api/src/lib/neon-migration-history.ts`,
`apps/api/src/scripts/manage-neon-staging-database.ts`,
`deploy/scripts/staging-neon-credential.ps1`, both staging provisioning policies,
the SQL verifier, proposed email grants, local tests and CI. Existing migration
SQL and Prisma schema were preserved. No dependencies were added.

## Test evidence

- `scripts/verify-database-release-preparation.mjs`: fourteen groups on a new,
  labelled PostgreSQL container with synthetic rows and no host volumes. Actual
  Prisma deploy first applies the twelve-entry prefix, then the three pending
  migrations. Native Prisma schema diff reports no datamodel drift. User data,
  legacy token requirements and catalog reconciliation fences are checked.
- The same drill creates a custom archive before upgrade, records its checksum,
  and restores it into a separate disposable database. The seeded rows and
  original twelve-entry ledger match. This is not an encrypted off-host backup
  or measured company RPO/RTO.
- Both final policies are applied repeatedly. All 26 ordinary models retain
  required CRUD; special email/evidence permissions remain restricted. Actual
  forbidden SQL fails, future tables/sequences/functions default-deny, all three
  incremental grant proposals are repeatable, and wrong database is rejected.
- Existing generic runtime-role regression passes five groups, including real
  DML/assent/audit and forbidden administration, with synthetic rows rolled back.
- Three new operator-preparation groups, existing target/TLS guard cases,
  TypeScript check and full launch-readiness regression passed. The launch suite
  includes 95 security-boundary and 21 password-security cases. Node v24.22.1
  was used explicitly. Scoped API/helper Gitleaks scans report no findings.
- CI steps are prepared; no GitHub workflow was executed here. The later full prospective
  source scan is clean after GA-04 source-wording fixes; the scanner policy and
  its credential-detection negative controls remain intact.

Receipts and exact source hashes are indexed in
`runtime/launch-evidence/database-release-task5-20261031/report.json`.
An initial combined fixture failed after crossing two synthetic bootstrap
owners; the extra fixture relation is now explicitly handed to the Neon owner
before that owner's policy. The policies were not weakened to bypass ownership.
Failed receipts remain preserved. All final owned fixtures were removed.

## Live execution hold and release order

**GA-03 is remediated locally:** canonical migration/restore wrappers now use
private 0600 passfiles and credential-free native connection arguments. Eight
offline wrapper cases and ten native PostgreSQL dump/restore groups pass,
including argv/environment inspection, rejected connection overrides, strict TLS
translation and cleanup. See the [remediation assessment](project-gap-remediation-2026-10-31.md)
for host tooling, CA, private-file and operational requirements. The historical
release-review manifest predates these changes and does not approve the new source.
The old Windows shortcut remains closed.

The live execution sequence still requires:

1. Freeze and review a clean release candidate with exact commit, artifact and
   source/migration/policy hashes. Preserve unrelated dirty work; do not reset it
   to manufacture a clean release. This checkout is not that release candidate.
2. Verify target endpoint/branch/database, direct migration identity and strict
   certificate validation. Keep migration and pooled runtime credentials separate.
   Confirm actual workload/data shape, lock budget and maintenance owner. Do not
   disable provider network protections to make the script work.
3. Pause new affected ingestion and drain/stop old background catalog/preparation
   workers. An inference intake switch does not drain background jobs. Resolve
   old external side effects before assuming the new ledger can reconcile them.
4. Create an approved encrypted backup outside this laptop, retain its verified
   digest and test restoration into an authorized isolated target. Preserve the
   secret/key versions required to decrypt restored tokens and recipient digests.
   The local synthetic archive does not satisfy this requirement.
5. Obtain approval for the exact staging DDL/data reconciliation, grants, downtime
   and recovery point. The JSON review manifest is a proposal, **not approval**.
   Production is a separate target/change and is excluded from this preparation.
6. Use the corrected, approved backup/history/exact-release workflow to apply the
   three pending migrations, then the reviewed incremental runtime grants. Keep
   unknown objects denied; do not run a broad schema push/default CRUD grant.
   Re-provisioning from scratch requires all fifteen migrations and the reviewed
   baseline policy, not the old twelve-table-era policy.
7. Verify exact ledger hashes and native schema diff, actual restricted runtime
   privileges and no unauthorized object/default access. Run separately approved
   synthetic HTTP/SQL/provider journeys in staging; no customer data or external
   email is implied by this document. Confirm privacy/retention/alert scheduling.
8. Retain backups and new suppression/side-effect records during rollback.
   Restoring the pre-change snapshot loses later writes; freeze affected writes
   and use an approved reconciliation/RPO decision. Do not drop collected blocks
   or restart old sender code without equivalent suppression. Prefer a reviewed
   forward fix where old workers cannot safely understand the new ledger.
9. Record deployed artifacts, acceptance, rollback owner and restart evidence
   before resuming affected processing. Keep AI intake disabled until the actual
   GPU/runtime/security/quality launch gates pass.

No operator/legal/runtime reviewer or independent assessor is appointed by this
work. Standard CatVTON model/worker/profile files, SDK, current accepted terms
and the 22-gate definitions remain unchanged against the task baseline. Later
AI request-boundary receipt changes are documented separately in the remediation
assessment; they do not change inference or quality scoring.

