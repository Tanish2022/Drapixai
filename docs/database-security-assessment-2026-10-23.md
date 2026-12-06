# Database security assessment — 23 October 2026

Scope: the owned schema-only Neon staging branch `br-wispy-night-a10st2um`, its
dedicated `drapixai_staging` database, and repository database transport checks.
Production data, credentials and permissions were not changed or certified.
No assessment can establish that a database is “hacker-proof.”

## Implemented and verified

| Control | Evidence and limit |
| --- | --- |
| Separate migration and application identities | Real migration-owner connection verified; independent 256-bit generated runtime password saved through Windows-user DPAPI outside OneDrive with owner/SYSTEM ACLs. It was not printed or written into app env files. |
| Restricted runtime role | Real pooled login passed. No superuser, CREATEDB, CREATEROLE, inheritance, replication, BYPASSRLS, memberships or owned objects. Application database CREATE/TEMP and schema CREATE denied. |
| Normal app operations | Synthetic create/read/update/delete, audit append, actual versioned terms helpers, per-account acceptance checks, API-key assent enforcement and revocation passed inside a rolled-back transaction. This is not a deployed HTTP or Google signup test. |
| Protected evidence | All 21 tested forbidden operations denied, including audit/terms changes, trigger disabling, table drops/TRUNCATE, migration-ledger access and privilege escalation. |
| Database boundary | PUBLIC CONNECT removed from the two named company-owned staging databases. The runtime role has access only to the designated application database among those two. Its valid credential was denied a real direct connection/query attempt against legacy `neondb`; an incorrect password was separately rejected. |
| Future objects | Automatic runtime/PUBLIC access to future tables and sequences removed. Default PUBLIC execute on future owner-created functions removed in this database. Grants require release review. |
| TLS | Actual staging connections use native Prisma `sslmode=require&sslaccept=strict`; earlier native TLS probe verified the certificate/TLS 1.3 and rejected a wrong hostname. |
| Migration integrity | All 12 migrations applied; source checksums matched database history; Prisma found no schema drift. |

PostgreSQL PUBLIC denotes privileges inherited by database roles; it does not
mean anonymous internet visitors could previously read the tables without login.
Provider-owned `postgres` and `template1` retain CONNECT. No permission change to
those managed databases was made. This is not universal database isolation.

## Verified configuration defect fixed in the repository

The old production startup check and shell validator accepted only the libpq
string `sslmode=verify-full`. The installed native Prisma connector needs its
documented `sslmode=require` and `sslaccept=strict` settings. The old check did
not enforce that certificate-verification setting.

Changed `apps/api/src/lib/database-transport.ts`, production validation in
`apps/api/src/server.ts`, `deploy/scripts/validate-env.sh`, both production and
sandbox env examples, and launch-regression expectations. Unsafe/missing TLS
settings, duplicate query parameters, socket overrides and invalid protocols
now fail closed. Existing real env files were not overwritten; production
configuration must be updated deliberately at deployment.

Tests: API TypeScript; 13 negative transport-policy cases; 23 staging URL
rejections; three real operator-entry rejections; actual shell-validator block
with two positive and 12 negative cases; full launch regression including
95/95 security-boundary and 21/21 password cases. Localhost fixture tests first
failed under restricted sandbox networking, then passed with normal loopback
permission. The CI workflow now includes the new deployment-policy test; hosted
CI has not been run for this dirty working tree.

The scoped runtime-code search found no `$queryRawUnsafe`/`$executeRawUnsafe` in
routes, services or libraries. Existing ORM and parameterized raw queries remain.
Operator DDL uses fixed targets and validated generated literals; this limited
search is not a complete SQL-injection or application security audit.

## Open risks and release work

1. **Direct network reachability:** the project is on Free with no configured IP
   restrictions. Neon currently lists IP Allow on Scale. To block untrusted
   networks, choose supported allowlisting/private networking with stable server
   egress addresses, or an appropriately firewalled database deployment. No plan
   upgrade, billable service or project-wide network setting was changed.
2. **Credential theft:** a stolen valid runtime credential could read or modify
   its permitted application tables. Limited privileges cannot prevent that.
   Console MFA does not provide MFA for PostgreSQL password connections. Keep
   credentials backend-only; complete historical consumer discovery/rotation,
   revocation drills and production secret management.
3. **Tenant isolation:** runtime DML spans application tables; this change does
   not introduce row-level security. Server authorization and tenant filters
   still need deployed cross-tenant API tests and independent review. Do not
   assume these SQL-role tests prove tenant separation.
4. **Application connection:** the running staging app has not yet been bound to
   this credential. Final deployment must use runtime rather than owner access,
   enforce strict TLS and keep connection URLs out of browsers/logs.
5. **Operations and production:** restore tests, monitoring/alerts, current
   production inventory, release deployment and independent penetration-test
   remediation/retest remain open. Synthetic transaction rollback is not a
   disaster-recovery test. Sequence gaps can remain after rollback.
6. **At-rest assurance:** Neon documents AES-256 encryption at rest. This is
   provider documentation, not independent inspection of underlying KMS/storage.

References checked on 23 October 2026:

- [Neon database access and limited SQL roles](https://neon.com/docs/manage/database-access)
- [Neon IP Allow availability](https://neon.com/docs/introduction/ip-allow)
- [Neon security and encryption overview](https://neon.com/docs/security/security-overview)
- [Prisma native PostgreSQL connection settings](https://docs.prisma.io/docs/orm/v6/overview/databases/postgresql)

Exact sanitized provider results are retained under ignored
`runtime/launch-evidence/neon-staging-*.json`. No GPU inference settings,
Standard CatVTON profile, real invoices, customers or outbound messages were
changed by this work. Task 4 and the public-launch gates remain open.
