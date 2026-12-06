# Shopify reliability — next-work Task 1

30 October 2026. **Local implementation and verification; deployment acceptance remains open.** This is Task 1 in the next-work list, and extends merchant-integration Task 13 in the original 18-task tracker. It does not replace the original account-security Task 1.

## Findings and changes

| Verified failure mode | Affected paths | Remediation |
| --- | --- | --- |
| A sync could finish after uninstall, disconnect or redaction and repopulate catalog data; an interrupted sync could leave partial updates. | `services/shopify.ts`, lifecycle routes, webhook handler, catalog matching | Complete provider snapshot outside SQL; bounded pagination/deadline; short atomic snapshot transaction; installation epoch and owner lease checked before commit. Lifecycle changes and token/link commits share the same transaction lock. |
| Fire-and-forget product webhook sync could disappear on process exit; an event during a running sync could be missed. | Shopify service, webhook handler, server scheduler | Persist requested/completed versions, due time, attempts and expiring owner lease. Webhooks acknowledge after recording work without awaiting a provider fetch. Scheduled reconciliation recovers interrupted leases and coalesces requests. A committed account link stays successful when its first sync needs retry. |
| A large merchant backlog could dominate preparation; resync/retry could reset budgets or bypass admission limits. | Preparation service and catalog matching | Per-tenant admission lock and bounded pending queue; durable `capacity_wait` products; oldest-served tenant selection under a dispatcher lock. Automatic refill does not retry permanent failures. Explicit retries obey the same cap. Catalog writes are parameterized and batched within the transaction. |
| In-flight preprocessing could publish a stale product or leave untracked storage/cache after uninstall, expiry or partial failure. | New preparation job/cleanup services and redaction | Persist job identity, source fingerprint, planned storage locations and external-write state before side effects. Unique job garment/cache identity, guarded publication, version-aware compensation and durable cleanup retries. Metadata changes invalidate late results too. Recovery compares the observed external-write flag and updates job/product state atomically. |

Files are under `apps/api/src/` unless stated otherwise. New modules are `services/shopify-catalog-state.ts`, `shopify-image-source.ts`, `shopify-preparation-jobs.ts` and `shopify-preparation-cleanup.ts`. `services/catalog-preparation.ts` remains the public facade. OAuth, embedded onboarding, token refresh, uninstall and disconnect use the lifecycle fence.

## Runtime behavior

- Default pending admission is 100 products per tenant, configurable through `DRAPIXAI_SHOPIFY_PREPARE_MAX_PENDING_PER_TENANT` (valid range 1–1000). Variants are cataloged without duplicate preparation. This setting is independent of GPU inference concurrency.
- Preparation remains **one global operation at a time**, selected fairly across tenants. Batch length controls sequential work. No Standard CatVTON model, inference parameters, quality threshold or worker concurrency was changed.
- Preparation jobs have a five-minute lease. Sync has a three-minute lease and bounded two-minute provider-fetch window, 100-page/10,000 combined item limits. Repeated/missing pagination cursors reject the snapshot. Failed transactions leave the previous catalog intact.
- Existing 15-minute sync scheduling processes durable pending work; backoff becoming due does not promise immediate execution. One-minute cleanup/recovery runs while Shopify is enabled, including when new intake or automatic preparation is off. New generation still honors the intake switch.
- Automatic preparation requires configured S3 storage; it no longer silently falls back to local disk after an uncertain storage failure. Existing legacy local asset cleanup remains guarded to the garment directory.
- Results require merchant review. A match confidence value is not an image-quality score or an automatic approval.

## Migration and rollout

New additive migration: `apps/api/prisma/migrations/20261030090000_shopify_catalog_reliability/migration.sql`. Source contains **14 migrations**. The last live Neon evidence covers 12; neither the token migration (13) nor this migration (14) has been applied live by this task.

1. Preserve a reviewed current source snapshot/release and verify the intended private staging endpoint, backup/restore evidence and checksum-based migration history.
2. Pause intake and stop/drain **all old API/preparation/sync workers** before migration or mixed-version rollout. A lease expiring is not proof that a stopped-looking worker/provider cannot still write. Inspect pre-existing processing rows and external work before resuming.
3. After separate live authorization, apply the pending migrations using the existing guarded operator tooling. Legacy Shopify `processing` rows become `reconciliation_required`, so unknown old side effects cannot be silently retried.
4. Review the proposed narrow staging grants in `deploy/staging/neon-shopify-token-grants.proposed.sql` and `neon-shopify-preparation-grants.proposed.sql`. Both remain **unexecuted proposals**. The latter grants only DML on the new job ledger to the existing staging role, after its migration/identity checks. Existing default-deny privileges remain important.
5. Deploy matching schema/client/API artifacts with the new lifecycle fences together. Do not roll back to an old worker while new jobs remain in flight. Reconcile and drain first.
6. Start with intake paused. Verify private routes, durable sync retry, authorization, webhook replay and cleanup scheduling on the deployed artifact; then qualify actual provider/storage/GPU behavior under the approved test plan.

The 29 October Task 18 source archive is historical and does **not** contain these 30 October changes. Preserve a new reviewed source snapshot before workstation transfer; do not overwrite that earlier receipt.

## Reconciliation and privacy limitations

`ambiguous` jobs and legacy reconciliation rows deliberately block new automatic preparation globally while an unknown writer might exist. Lost storage responses and AI requests without a known validated cache key are not automatically declared erased or retried. A late known response can be recorded and compensated. `cleanup_pending` retains its metadata for periodic erasure retry; redaction returns failure until its own unfinished work is resolved, preserving retryability rather than acknowledging incomplete deletion.

If a hold persists, an authorized operator must stop the old writers, inspect the exact job/tenant and provider state, establish that no late write remains possible, erase/verify all relevant object versions and cache artifacts, then reconcile the ledger and product state in a reviewed database operation. There is no public “clear hold” endpoint. The fixture's direct synthetic reconciliation is **not** an operational sign-off. Automated ambiguous-job reconciliation and operational alert delivery remain future work; an unresolved job can pause preparation for all merchants.

The ledger intentionally has no cascading foreign keys: deleting an installation/user must not discard evidence of unfinished external writes. Shopify redaction drains and removes its ledger. Any future general account-deletion/retention workflow must include these rows, their historical jobs/assets and unresolved holds; do not directly delete them or assume a database cascade erases media. Completed historical preparations remain merchant assets until the applicable deletion/retention operation; retention policy and operator ownership still need qualified approval.

## Verification and evidence

- Real local PostgreSQL/Redis, actual Express routes/signatures and two database clients: **41 groups pass**, covering original merchant/token/embedded checks plus 16 reliability groups. Includes uninstall/reinstall/redaction races, atomic rollback, durable webhook work, outage recovery, 1,000-row quoted-input catalog/admission/retry checks, fair dispatch, duplicate-worker exclusion, source-change compensation, expired pre-write recovery, stale recovery observation and lost-response holds. Shopify, CDN, AI and S3 replies use synthetic adapters; generated PNGs contain no customer imagery. Owned fixtures were removed.
- Actual Prisma CLI/ledger on a separate owned PostgreSQL fixture: **five groups pass**, including applying all 14 migrations and rejecting altered/failed/unknown history. This is not a live Neon migration or a backup qualification.
- API production compilation and Prisma schema validation pass. Shopify foundation checks pass. Full local launch regression passes, including **95 security-boundary** and **21 password-security** cases.
- Source hashes, protected-baseline comparisons, final command receipts and a scoped secret scan are recorded in ignored `runtime/launch-evidence/shopify-reliability-20261030/`. The merchant and migration reports referenced by its final receipt retain their source hashes and fixture scopes. Earlier failed runs are preserved, not substituted for the final pass.

The security test loader was corrected to resolve the actual `.cjs` discovery-policy import introduced by earlier website work. An initial sandboxed launch-suite attempt also lacked loopback access; rerunning with owned local fixture access passed. This did not weaken the assertions.

References: Shopify's [HTTPS webhook verification guidance](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries) and PostgreSQL's [transaction/row/advisory locking documentation](https://www.postgresql.org/docs/current/explicit-locking.html).

## Remaining acceptance

Actual Shopify installation/App Bridge, token refresh, catalog/theme/proxy/SDK behavior; the live schema/runtime role; deployed retry/cleanup monitoring; real S3 and AI late-write/erasure drills; target-GPU quality, parity, load and isolation; legal/model permissions; and independent assessment remain open. No public-launch gate is closed solely by this local evidence.
