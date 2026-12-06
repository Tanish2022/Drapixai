# Task 4: Neon staging database

Status: in progress. Observations and changes on 23 October 2026.

## Verified resources and changes

| Resource | Observation |
| --- | --- |
| Project | Drapixai; fixed project/branch references are recorded in [the staging target configuration](../apps/api/src/lib/neon-staging.ts) |
| Region / plan | AWS Singapore, Free; no paid upgrade or billing change |
| Existing default | `production`, `br-icy-wave-a1t7t3i7`; retained as default |
| New staging branch | `drapixai-cpu-staging`, `br-wispy-night-a10st2um`, schema-only independent root |
| Expiration | Never; this is the retained staging environment, with deliberate cleanup required |
| Staging endpoint | `ep-lingering-field-a16n4dyo.ap-southeast-1.aws.neon.tech` |
| Dedicated application database | `drapixai_staging`, newly created on staging, owned by `neondb_owner` |
| Copied schema database | `neondb` retained on staging; eight old public application tables and nine `neon_auth` tables |
| Network restrictions | Console showed no project IP restrictions; a public TLS endpoint is not private-network isolation |

No production row was queried or changed. Schema-only creation was selected
explicitly, avoiding copying production data. Read-only staging queries verified
zero rows in all eight copied application tables and the three checked login
tables (`neon_auth.user`, `account`, `session`). No customer records were shown,
exported, seeded or copied to the application database. Other copied schema
tables were inventoried by name, not inspected for sensitive values.

The copied schema is older than the repository's Prisma schema. The new
`drapixai_staging` database is for deploying the repository migrations cleanly,
without modifying the legacy-shaped `neondb` schema or production. All 12
repository migrations have now been applied to `drapixai_staging`. The database
contains 28 public tables including Prisma's migration ledger. Recorded migration
checksums match the source files, and native Prisma 5.22 reports no schema drift.
The restricted runtime role is now provisioned with a separately generated,
Windows-encrypted credential. Application startup still has not been connected.

The branch uses the existing service plan and default 0.25-to-2-CU compute range.
No paid services, Better Auth deployment, Data API, Functions, Object Storage or
additional identity integration was enabled. Preserve existing app authentication
and S3 architecture. Schema-only branches cannot reset from a parent; do not use
a restore/reset that imports production data into this environment.

## Connection inventory

Minimized inspection of root `.env`, API `.env`, web `.env.local` and the known
prelaunch `.env` found local/container PostgreSQL URLs in root/API/prelaunch, and
no database URL in the web file. None of these inspected files points to Neon.
This is not an inventory of other hosts, dashboards, secret stores or consumers.
No existing env file was rewritten. The Neon CLI is available at version 8.10.0,
but its profile was unauthenticated and no process API key was available.
The existing authenticated Console session was used; no CLI login, MCP key,
Claimable project, `neon init`, env pull or account-wide API credential was created.

## TLS and local safeguards

The fixed staging endpoint passed a native Postgres SSL negotiation and TLS 1.3
handshake with certificate verification enabled. A second handshake with an
intentionally wrong certificate hostname failed with the expected mismatch code.
Neither probe sent credentials, an authentication packet or SQL. This does not
verify Prisma authentication, runtime grants or encryption at rest.

The separate migration-connection verifier pins the exact staging host, database
and admin role. It refuses production/other endpoints, pooled admin URLs, wrong
database/role/port, absent credentials, weak TLS, unexpected connection options,
duplicate parameters and alternative schemas. It normalizes Prisma's native
connection policy to `sslmode=require&sslaccept=strict` with bounded client
timeouts, and deliberately does not claim verified channel binding.
The runtime target is separately pinned to the pooled host and restricted role.

The Windows private installer reuses the tested SMTP credential-store helpers,
with separate `cpu-staging-database` storage and distinct migration/runtime
filenames and credential identities. Values use Windows-user DPAPI encryption,
current-user/SYSTEM ACLs, no OneDrive path, no reparse path and no overwrite.
The existing SMTP encrypted file and production settings are preserved.
The owner must enter the direct staging connection URL into a hidden prompt:

```powershell
& 'C:\Users\tanis\OneDrive\Desktop\Drapixai\deploy\scripts\staging-neon-credential.ps1' -Action InstallMigration
```

The command saves the migration URL privately and runs read-only identity/schema
verification through Prisma. It does not apply migrations, provision a login,
grant permissions, start the application or modify current env files. Connection
URLs, passwords and raw database exceptions must not enter chat or repo evidence.

Local checks passed: API TypeScript; staging URL policy positives plus 23 negative
cases; three real operator entry-point rejection checks; five previously run
Windows encrypted-store checks including distinct migration/runtime files. The
existing email-store defaults remain unchanged. After the owner reported private
setup complete, a fresh read-only Prisma query verified `drapixai_staging` as
`neondb_owner`, initially with zero public tables. The actual migration execution
then passed. The real pooled runtime credential, application DML, terms/key
helpers and 21 forbidden-operation checks subsequently passed. Wrong-password
and direct legacy-database connection rejections passed, with synthetic rows
rolled back. See the final policy evidence and security assessment below.

## Applied runtime policy and approval history

Automatic approval review rejected the first runtime-provisioning attempt before
execution: it would create a persistent login and revoke PUBLIC connectivity
across other databases on the staging branch without approval for that exact
scope. No runtime credential, role or grant was created by that attempt.

A subsequent read-only catalog check verified these staging databases:

| Database | Owner | Default PUBLIC CONNECT |
| --- | --- | --- |
| `drapixai_staging` | `neondb_owner` | Enabled |
| `neondb` | `neondb_owner` | Enabled |
| `postgres` | `cloud_admin` | Enabled |
| `template1` | `cloud_admin` | Enabled |

The owner explicitly approved the narrowed staging-only changes. The applied
policy is `deploy/staging/neon-runtime-grants.sql`:

- Create `drapixai_staging_api` with a random 256-bit password, stored through the
  separate Windows DPAPI runtime profile outside OneDrive before provider changes.
  A retry preserves the credential and authenticates an existing role rather than
  silently rotating its password.
- Grant CONNECT and public-schema USAGE on `drapixai_staging`; current application
  table DML and required sequence access; only SELECT/INSERT for audit and terms
  evidence; no access to `_prisma_migrations`, database/schema CREATE or TEMP,
  administrative attributes, memberships or owned objects.
- Future tables, sequences and functions require deliberate grants; they do not
  automatically receive runtime or PUBLIC access. Removing default PUBLIC
  EXECUTE for future functions is scoped to the dedicated staging database:
  PostgreSQL requires a database-wide owner default, rather than an ineffective
  per-schema revoke. Existing public-schema functions also had PUBLIC/runtime
  execute removed; pg_catalog functions and provider databases were not changed.
- Revoke PUBLIC database privileges on `drapixai_staging`, PUBLIC schema/object
  privileges there, and PUBLIC CONNECT on the fixed legacy staging `neondb` only.
  This can affect other non-owner users of those **staging** databases. Fresh
  catalog readback confirms PUBLIC CONNECT is now false for both company-owned
  staging databases and unchanged for provider databases. Production is outside
  the pinned endpoint.
- Leave provider-owned `postgres`/`template1` unchanged. Runtime connectivity to
  those system databases is a limitation to record, not a claim of universal
  database isolation. User/tenant isolation still requires actual HTTP checks.
- Apply grants atomically. Verify using the real pooled runtime credential, normal
  DML, actual terms/key helper behavior, and 21 expected permission denials in a
  rolled-back synthetic transaction. These checks **passed** against Neon.
  PostgreSQL sequence increments may leave gaps after rollback; no real client
  records, messages or payments are involved.

Owner approval was received and used for the narrowed policy. Operator
commands `Plan`, `Migrate`, `ProvisionRuntime`, `VerifyRuntime` emit sanitized
structured results; successful results are retained under ignored launch evidence.
`Plan` is read-only. `Migrate` never runs reset, db-push, seed or application startup.

## Credential separation and remaining work

1. Owner reports staging-only password reset and hidden-prompt installation done;
   read-only connection verification passed. This is not a production credential
   rotation or proof about other consumers.
2. Repository migrations are applied and checked against exact source hashes;
   Prisma schema drift check passed. No broad disposable-database test or weakened
   loopback guard was used against cloud staging.
3. Approval received for the narrowed runtime policy; production was excluded.
4. Created `drapixai_staging_api` through SQL with no admin membership, ownership,
   CREATEDB/CREATEROLE/REPLICATION/BYPASSRLS or DDL. Grant only required application
   DML, append-only audit/terms access and required sequences. Deny migration
   table access, evidence mutations and connectivity to legacy staging `neondb`.
   Provider-owned system database permissions are unchanged.
   Console-created roles inherit Neon admin membership and are unsuitable as-is.
5. Generated/installed the separate runtime credential privately. Actual allowed
   DML, 21 permission denials, terms/key helpers and rollback checks passed.
   An incorrect password was rejected. PgBouncer obscured a legacy-database
   rejection as a pool timeout; a direct-endpoint check plus an actual SELECT 1
   attempt returned the database permission denial. The verifier classifies that
   exact native Prisma permission message in memory without printing it. This
   checks database boundaries, not complete HTTP tenant isolation.
6. Bind the CPU staging app to these isolated resources, then run actual account
   verification/recovery and delivery-failure journeys under Step 3/7. Complete
   backup/restore, rotation and operational acceptance under their own gates.

Task 4 is not complete. Production consumer discovery/rotation, network
restrictions, actual staging application/HTTP tenant evidence and operational
acceptance remain open. Provider documentation states AES-256 encryption at rest;
this is provider assurance, not inspection of its storage keys. Standard CatVTON
was not changed. See [database security assessment](database-security-assessment-2026-10-23.md).

## Evidence and references

- `runtime/launch-evidence/neon-schema-only-staging-created-20261023.jpg`
- `runtime/launch-evidence/neon-staging-empty-record-check-20261023.jpg`
- `runtime/launch-evidence/neon-dedicated-staging-database-20261023.jpg`
- `runtime/launch-evidence/neon-staging-tls-20261023.json`
- [Neon schema-only branches](https://neon.com/docs/guides/branching-schema-only)
- [Neon role privileges and restricted SQL roles](https://neon.com/docs/manage/roles)
- [Neon secure connections](https://neon.com/docs/connect/connect-securely)
- [Prisma native PostgreSQL SSL parameters](https://docs.prisma.io/docs/orm/v6/overview/databases/postgresql)
