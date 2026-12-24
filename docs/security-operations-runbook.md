# DrapixAI security operations runbook

This runbook applies to public production. Every action needs an incident or change ticket, named operator, second-person approval, timestamps, affected environment, release commit, and redacted evidence location. Never paste credentials or shopper images into tickets.

## Key rotation

1. Create a new secret-manager version. Do not edit a host `.env` file.
2. Test the new version in sandbox, then staging.
3. For storefront/public-token signing, set the new `DRAPIXAI_STOREFRONT_TOKEN_SECRET` and temporarily retain the old value in `DRAPIXAI_STOREFRONT_TOKEN_PREVIOUS_SECRETS`.
4. Deploy and wait at least 20 minutes, exceeding the longest 15-minute public token lifetime. Remove the previous signing secret and deploy again.
5. For webhook encryption, set a new `DRAPIXAI_WEBHOOK_ENCRYPTION_KEY` and put the old key in `DRAPIXAI_WEBHOOK_PREVIOUS_ENCRYPTION_KEYS`.
6. Deploy, then run `DRAPIXAI_KEY_ROTATION_APPROVAL=I_APPROVE_WEBHOOK_KEY_ROTATION npm --prefix apps/api run security:webhooks:rotate-key`.
7. Deliver a signed staging webhook, verify it, then remove the previous webhook key.
8. For the audit key, set the new current value and retain the old value in `DRAPIXAI_AUDIT_LOG_PREVIOUS_SECRETS`. Run `npm --prefix apps/api run security:audit:verify` before and after. Keep old audit verification keys in the restricted archive for as long as their audit records are retained.
9. Revoke server/API keys in the database before notifying a customer of a credential replacement. Verify the old key and already-issued dependent SDK/API tokens are rejected; do not treat token expiry alone as proof of parent-key revocation.
10. Rotate database, Redis, S3, SMTP, Shopify, AI service, metrics, VPN, and origin credentials independently. Verify readiness and one real Standard try-on after each dependency boundary.

Emergency rotation skips normal notice but not evidence, staging where feasible, or post-change verification.

### Merchant authenticator continuity

The merchant authenticator key is independent of the audit signing key. Verify the source and destination profiles separately under the approved change. For the original private Neon database, follow the [read-only verification procedure](launch-remaining.md#original-neon-continuity-recheck). Never use the staging-specific tool on production.

- Preserve the encrypted factor, account identifier, replay counter and remaining recovery hashes together. Compare the restored backup with the source before and after migration.
- The service reads the current `DRAPIXAI_MERCHANT_MFA_KEY` and one `DRAPIXAI_MERCHANT_MFA_PREVIOUS_KEY`. Successful authentication with the previous key does **not** re-encrypt the factor. Keep that key available until an approved rotation or re-enrollment has removed every dependency on it. Do not rotate again while a second historical key is still needed.
- A read-only check never submits a TOTP or consumes a recovery code. Test fresh sign-in and replay denial separately with an authorized disposable account. Leave existing accounts unchanged.
- If an audit signature fails, preserve the original record and identify its writer from independent deployment evidence. Check approved historical key versions in place. Never exclude a record, overwrite its signature or use matching predecessor links as a substitute for authentication. Hold cutover until the security owner has resolved the discrepancy.

## Suspected developer key exposure

1. Identify the account, environment and affected key ID. Keep the key value out of tickets and logs. Revoke that key in the merchant dashboard using a fresh second factor. A zero spending limit stops new billable work but leaves other permissions intact.
2. Verify the old key and its issued tokens no longer authorize access. Check pre-dispatch denials, released holds, confirmed deliveries, outstanding requests and actual billing entries separately. A request already dispatched may still settle. Preserve the audit trail and reconcile before adjusting any bill.
3. Review the other keys on the account. Prepaid keys share a wallet and postpaid keys share an account ceiling. Block funding through the authorized operator process if the account itself is compromised.
4. Remove the exposure before replacing the key. Set the smallest appropriate tax-inclusive limit. Prefer manual prepaid funding for a strict cash budget. Check external provider spending independently. A merchant budget does not cap infrastructure, mail or storage charges.

## Emergency try-on intake

Pause only new generation while preserving health checks, authentication,
usage reads, result metadata, audit access, and operator investigation:

```bash
DRAPIXAI_TRYON_INTAKE_ENABLED=0 docker compose --env-file deploy/env/api.production.env -f deploy/docker-compose.edge.yml up -d --no-deps --force-recreate api
```

Confirm the authenticated private `/internal/metrics` endpoint reports
`drapixai_tryon_intake_enabled 0`, then verify SDK,
public API, and demo creation return HTTP `503`, `Retry-After: 60`, and
`x-drapixai-intake-status: paused`. Existing result metadata reads must remain
available. Record the incident/change ID and alert delivery evidence.

The command above overrides one container recreation; it does not persist the
pause in deployment configuration. Record and persist the paused value in the
approved orchestrator/configuration source, and freeze other rollouts until
their effective configuration is confirmed paused. A restart or rollback must
not silently restore an older enabled value. The live drill must prove this.

Resume only after the incident owner approves and dependency readiness is green:

```bash
DRAPIXAI_TRYON_INTAKE_ENABLED=1 docker compose --env-file deploy/env/api.production.env -f deploy/docker-compose.edge.yml up -d --no-deps --force-recreate api
```

Update the durable deployment setting only with that approval. Confirm the
metric returns to `1` and run one approved Standard smoke test. Do
not increase candidate count, inference steps, or GPU concurrency during recovery.

## Breach response

1. Page the incident commander and security owner. Record the discovery time and preserve logs.
2. Disable affected API keys or tenant access. If scope is unknown, stop public intake at Cloudflare while preserving health and internal evidence access.
3. Revoke active credentials and rotate secrets using the sequence above. Remove compromised VPN devices and machine identities.
4. Snapshot logs, immutable audit rows, WAF events, database activity, object access, Redis activity, queue state, and deployed image digests. Do not modify original evidence.
5. Determine affected tenants, shopper images, fields, time window, and exfiltration likelihood.
6. Eradicate the entry point, patch, rebuild from trusted images, and restore only verified data.
7. Run tenant-isolation, replay, upload, authorization, dependency, image, and external penetration retests.
8. Run the reporting clocks below in parallel from discovery or receipt. Never wait for remediation or a final root cause. Coordinate further customer and regulator notices with counsel.
9. Publish an internal root-cause report with corrective owners and deadlines.

## India complaints and urgent orders

Apply these response targets around the clock while counsel confirms which intermediary duties apply to each feature. Public support hours do not stop an escalation clock. The [IT Rules as amended in 2026](https://www.meity.gov.in/static/uploads/2026/03/0b576f2071694b52e4cd6bb1b6dfab1e.pdf) and [MeitY FAQ](https://www.meity.gov.in/static/uploads/2026/02/49d4c4b42fc2d3dce00e0fdcf7ed1389.pdf) govern the classifications below.

1. On receipt by any channel, record the earliest receipt in UTC and IST, case ID, affected service, minimal locator, owner and deadlines. Immediately page Tanish Patel (Designated Partner & Grievance Officer) and the on-call technical lead. Escalate an unacknowledged page to the backup responder within 10 minutes. Maintain monitored cover outside business hours and test the rota before launch.
2. Acknowledge complaints within 24 hours and urgent complaints immediately. Acknowledge official notices on receipt. Apply the shortest relevant deadline and run concurrent safety and cyber reporting duties independently.

| Trigger | Deadline from receipt | Required action |
| --- | --- | --- |
| Individual or representative reports prima facie intimate exposure, nudity, sexual content, non-consensual intimate imagery (NCII) or electronic impersonation including morphed images, Rule 3(2)(b) | 2 hours | Take all reasonable and practicable measures to remove or disable access. Restrict retrieval and sharing, check cached copies and urgently coordinate with the merchant. Do not require the victim to resend images. |
| Competent court order or qualifying reasoned notice from an authorised government officer, Rule 3(1)(d) | 3 hours | Counsel validates authority, scope and specific locators immediately. Remove or disable the identified unlawful content and record the action and response. Escalate doubts immediately without restarting the clock. |
| Individual removal or disabling complaint under Rule 3(1)(b), excluding (i), (iv) and (xi), Rule 3(2)(a)(i) proviso | 36 hours | Review and resolve expeditiously, disable where warranted and communicate the decision. Apply the two-hour rule first when relevant. |
| Other grievances under Rule 3(2)(a)(i) | 7 calendar days | Resolve, explain the outcome and available appeal route, and record delivery. |

3. Preserve required removed material and associated records separately under restricted legal hold where Rule 3(1)(g) applies for 180 days or longer if lawfully directed. Do not copy images into tickets or ordinary logs. Escalate child safety and mandatory criminal reporting immediately to counsel and the appropriate authority. Verify restrictions, retain timestamps and evidence of notifications, then close with officer review.
4. At least once every three months, the officer sends or displays a plain-language policy reminder under Rule 3(1)(c). Cover the rules, privacy policy, agreement, disabling content or access, potential legal consequences and mandatory reporting. Record version, audience, delivery failures and next due date.

For synthetically generated information (SGI), check visible labels and machine-readable provenance on downloaded and shared files. Verify the tool identifier without including shopper data. Escalate stripped or missing disclosure. The SDK export check alone cannot demonstrate compliance for previews, third-party redistribution or direct APIs. Require counsel review of applicability and provenance durability before public release.

Run `npm run test:sdk-deadline` with Playwright and Chrome. The SDK defaults to PNG. Set `exportFormat: 'webp'` on initialisation to request WebP. Browsers without WebP encoding can return a labelled PNG. Both formats must show “AI-Generated Virtual Try-On”, identify DrapixAI and carry the [IPTC trainedAlgorithmicMedia identifier](https://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia) in XMP. Check that the preview hash and single delivery proof remain unchanged. Embedded fields are descriptive, not a tamper-proof signature. A third-party platform may strip them during re-encoding.

## CERT-In incident response

Follow the [28 April 2022 Directions, clauses (i)–(iv) and Annexures I–II](https://www.cert-in.org.in/PDF/CERT-In_Directions_70B_28.04.2022.pdf). Treat these as operational requirements, not evidence of completed registration or deployed controls.

- **Designated point of contact (POC).** The security owner must designate a primary and deputy with 24-hour coverage, submit the Annexure II particulars to info@cert-in.org.in and keep them current. Store the filing receipt and tested contacts privately. Confirm designation before launch. The public grievance role alone does not establish a CERT-In filing.
- **Within 6 hours** of noticing or being informed of an Annexure I incident, the POC or backup reports it to CERT-In via incident@cert-in.org.in. Include attacks and malicious or suspicious activity affecting AI/ML systems, servers or applications, data breaches, leaks and unauthorised access. Page immediately, classify against the full annexure and record the earliest trigger. Submit available facts, times, affected systems, impact, containment and contact details first. Provide required logs securely, retain the receipt, follow up with missing details and meet any shorter direction. Do not wait for a vendor or final investigation.
- **Clock integrity.** Operations synchronises ICT clocks to NIC or NPL NTP servers or a time source traceable to them. Check synchronisation and offset daily and after boot. Alert on drift or loss of sync, record corrections and preserve the original event times.
- **ICT logs.** Enable logging across ICT systems and maintain a secure rolling 180-day copy in Mumbai, India, including relevant application, identity, infrastructure, storage and AI security events. Restrict and audit access, encrypt in transit and at rest, monitor ingestion gaps and test retrieval monthly. Exclude credentials, tokens, request bodies and shopper images. Verify India retention separately from the Singapore database, preserve legal holds and supply logs when required.

## Backup and restore

Local/CI distributed security tests delete concurrency keys. Run them only
against a disposable loopback Redis endpoint explicitly supplied as `REDIS_URL`,
with `DRAPIXAI_DISPOSABLE_REDIS_APPROVAL=I_ACKNOWLEDGE_DISPOSABLE_REDIS`. The
test refuses to connect without both controls. Never point it at a live Redis
instance or a forwarded production endpoint.

1. Production migrations must use `deploy/scripts/migrate-with-evidence.sh`. The script creates a custom-format PostgreSQL backup, verifies its catalog, hashes it, records migration status, and points to the guarded restore command.

   Set `DRAPIXAI_EXPECTED_GIT_REF` to the exact approved clean release commit.
   The wrapper checks actual migration-ledger state and SQL checksums before
   and after the diagnostic status command. Failed, divergent, changed or
   unbaselined history blocks deployment. Exit code 1 may proceed only when
   matching ledger/source snapshots independently prove pending migrations;
   it is never ignored as a blanket override. Post-deploy history must contain
   no pending migrations. Actual host/backup/rollback qualification is still
   required before production use.

   Before a migration, the release operator must set `DRAPIXAI_EXPECTED_DATABASE_NAME` to the exact database name returned by `SELECT current_database()` and set `DRAPIXAI_CHANGE_APPROVAL_ID` to the approved change record. The script connects first and stops before a backup or schema change if the identity differs.
2. Store backups encrypted outside the application host and production account failure domain. Restrict restore permission more tightly than backup creation.
3. Quarterly, restore the newest backup into an isolated recovery environment with `deploy/scripts/restore-postgres-backup.sh`.

   Set `DRAPIXAI_EXPECTED_DATABASE_NAME` to the isolated recovery database, `DRAPIXAI_RESTORE_APPROVAL_ID` to the incident/recovery approval record, and the environment-specific destructive confirmation. Also supply `DRAPIXAI_EXPECTED_BACKUP_SHA256` from the independently approved backup evidence (`backup_sha256`), retrieved through the restricted evidence store. Do not derive the expected value from the candidate backup itself or an untrusted adjacent checksum file. The tool rejects a missing/mismatched digest before connecting to the target, then checks the live database identity before issuing `pg_restore --clean`. Keep the approved backup immutable/read-only during verification and restoration.

   Restore runs in one transaction: a database error rolls back the replacement
   schema and data together. `--exit-on-error` alone is insufficient because
   earlier restore statements would already be committed. Keep traffic closed
   for the entire transaction, and measure lock/resource use and recovery time
   against a production-sized backup before approving the operational gate.
   Do not add parallel restore jobs, which are incompatible with this guarantee.

   `node scripts/verify-postgres-restore.mjs` rehearses wrong-target/approval
   and missing/wrong-digest refusals, catalog-valid altered backup rejection,
   invalid backup rejection, rollback after an injected post-data
   failure, successful recovery of two synthetic tenants, and surviving audit
   UPDATE/DELETE/TRUNCATE protections. It creates and removes its own isolated
   PostgreSQL container. This local test does not prove off-host encrypted
   backup availability, audit hash-chain validity, production recovery times,
   object restoration, application readiness, or Standard try-on quality.
4. Verify Prisma migration status, audit-chain validity, tenant counts, object references, login, product cache state, and a Standard try-on.
5. Record recovery point objective and measured recovery time. A backup that has not passed restore testing is not launch evidence.

## Cache retention

1. Garment cache reads enforce `DRAPIXAI_GARMENT_CACHE_TTL` against the physical local or S3 asset, not only the Redis pointer. An expired asset is never returned.
2. The AI API runs the bounded purge loop set by `DRAPIXAI_GARMENT_CACHE_PURGE_INTERVAL_SECONDS` and `DRAPIXAI_GARMENT_CACHE_PURGE_LIMIT`. Keep the interval at six hours or less and alert on purge failures.
3. For S3, configure a matching bucket lifecycle expiration rule as a second independent cleanup layer. Cache data must remain private, encrypted, tenant-namespaced, and unavailable through public URLs.

## Customer deletion

1. Authenticate the requester and verify tenant ownership. Freeze the tenant and revoke all API/storefront keys.
2. Export the legally required account record and billing evidence to the restricted compliance store.
3. Enumerate tenant object keys for person inputs, garment review copies, results, caches, and generated catalogs. Delete shopper/person images first.
4. Delete or redact tenant database records in dependency order. Shopify requests must run through the signed `customers/redact`, `shop/redact`, and `customers/data_request` handlers.
5. Remove tenant Redis keys, pending jobs, webhook deliveries, object versions, CDN cache entries, sandbox fixtures, and search/analytics copies.
6. Backups age out under the documented backup retention schedule and must not be restored into active service without replaying deletion tombstones.
7. Append an immutable audit event containing only tenant ID, request ID, completion state, and counts. Do not retain deleted personal fields in the audit metadata.
8. Have a second operator verify database, storage, queue, and API lookup absence before closing the request.

## Alert response

- Authentication spike: inspect WAF and API source patterns, block abusive sources at Cloudflare, and check whether a specific key or tenant is targeted.
- Rate-limit spike: distinguish attack traffic from a broken brand integration before raising limits.
- GPU queue warning: confirm worker health and tenant fairness. Do not increase concurrency until VRAM and realism tests pass.
- Webhook backlog: inspect endpoint status and SSRF-safe delivery errors; never disable signature verification to clear the queue.
- Readiness failure: remove the replica from traffic and diagnose the private dependency, not the public edge.

Prometheus rules live in `deploy/monitoring/drapixai-alerts.yml`. Route warnings to operations and critical events to a 24/7 paging destination, then test every route quarterly.

The owner selected both `admin@drapixai.com` and `support@drapixai.com` for
critical-alert copies on 26 October 2026. The prepared, inactive example is
`deploy/monitoring/alertmanager.email.yml.example`. It requires TLS and a
separately managed SMTP password file; no credential has been installed or
notification sent. Validate it with the chosen Alertmanager runtime before
activation. Email copies alone do not establish 24/7 paging or acknowledgement.
Named monitors, coverage hours, escalation/backup operator, RPO/RTO targets,
actual delivery and recovery acknowledgements remain to be confirmed.
