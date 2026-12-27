# Isolated staging deployment

This topology keeps staging PostgreSQL, Redis, and GPU services
off the public internet. It is intentionally separate from every production
database, Redis database, bucket, secret record, queue, volume, and AI endpoint.

Standard GPU staging uses the stock FASHN v1.5 upper-body profile. The first CPU startup keeps inference intake off.

## Oracle staging placement

### Isolated Oracle continuity check

Before routing traffic, run `node dist/scripts/verify-staging-continuity.js --isolated-runtime` inside the candidate API environment using its existing managed sandbox profile. With a Node entrypoint pass only the script path and flag. The check imports no HTTP server or scheduled job. Keep the original staging flag unset. Set `DRAPIXAI_API_ENVIRONMENT=sandbox` and explicitly set `DRAPIXAI_RAZORPAY_BILLING_ENABLED`, `DRAPIXAI_STRIPE_BILLING_ENABLED` and `DRAPIXAI_TRYON_INTAKE_ENABLED` to `0`. Keep Stripe live mode off.

Require exit 0, site `isolated`, a verified read-only target, zero unverified entries, zero link breaks and all enabled factors aligned and readable. Exit 1 means the check could not run. Exit 2 means continuity failed. Stop the cutover on either error, a shortened inventory or a target discrepancy. Never export the runtime profile or reset enrollments to clear a failure. The [original database procedure](../../docs/launch-remaining.md#original-neon-continuity-recheck) uses a separate profile and its result remains independent.

For the isolated service, verify at least 242 rows, zero malformed hashes and at least eight enabled factors. Require every signature and every factor to verify in the same read-only repeatable-read snapshot. The optional VM wrapper `deploy/scripts/verify-oracle-read-only.sh` uses the candidate verifier and fails closed on older API images without it.

A first successful check produces `audit.checkpoint` in `rows:sha256` format. Compare the inventory with independent records before retaining the checkpoint in protected operator storage outside the database. Supply the most recent trusted value as `DRAPIXAI_ISOLATED_AUDIT_CHECKPOINT` on subsequent checks. The verifier compares the ordered prefix of IDs and signed hashes, allowing signed appends. A count floor alone cannot detect removal of a valid tail above the floor. Only accept release evidence with `anchorMatched` true. Advance the retained checkpoint after review and retain prior values. Never bootstrap trust from a suspected rollback.

### Local RC1 migration drill

With the pinned local PostgreSQL image available, the API dependencies installed and `DRAPIXAI_S3_KMS_KEY_ID` set to the approved Mumbai ARN, run `node scripts/rehearse-rc1-upgrade.mjs` from the repository root. It renders Compose without starting services and runs Prisma against a new loopback-only PostgreSQL container. It checks 28 migrations (the 27 from `93f05573` plus the store-domain migration), a seeded dump, the three RC1 migrations, staging grants and a restore into a separate database. The fixture uses the names required by the staging SQL. No staging connection or off-site evidence is produced.

### Oracle split-host rehearsal

Use only after approval. Keep the [existing continuity procedure](#isolated-oracle-continuity-check), fresh encrypted backup and independent restore, one scheduler and a checked rollback path. Confirm the direct isolated owner connection against the approved TLS endpoint and branch separately. Never override a provider branch setting. Review the 31 migration checksums before provisioning runtime access.

**Grants.** Use [neon-isolated-runtime-grants.sql](neon-isolated-runtime-grants.sql) only after all 31 migrations. The script requires a direct `neondb_owner` session on `drapixai_oci_93f05573`, the expected branch, an existing restricted `drapixai_oci_93f05573_api` role and the exact completed RC1 ledger. It rejects a wrong target before ACL changes. It neither creates credentials nor updates another database. In a separately authorized owner session with the protected connection supplied outside the command line, run from the repository root:

```bash
psql -X -v ON_ERROR_STOP=1 -f deploy/staging/neon-isolated-runtime-grants.sql
```

Keep the original provisioning scripts and the original role verifier away from this target. Use the local drill above to test both policies on disposable fixtures. It also checks the private host overlays, including rejection when the KMS identifier or web client ID is missing. Add `--compose-only` to skip the database drill. Local checks cannot establish cloud access or prove the two host certificates.

**Profiles.** From `deploy/staging`, prepare the nonsecret image and integration inputs as in the [integration procedure](#optional-oracle-cpu-integration-rehearsal). Both hosts need the interpolation inputs for all three base layers, including the image pins, staging bucket, Mumbai KMS ARN and disabled intake. Keep service credentials on their intended hosts only. Use reviewed ARM64 API and Redis images and a matching web image for the frontend host from the same release, with HTTPS public origins built into Next.js. Keep every live switch and all unapproved qualities closed.

- Backend `10.83.0.4` uses `../env/api.staging.env`, the isolated mounted API profile, private Redis credential, required internal TLS files and rotating read-only AWS session directory. Check the KMS ARN against the approved Mumbai identifier. The API's isolated startup guard validates the region and ARN format. Redis is internal. Only the API publishes a host port at `127.0.0.1:18000`.
- Frontend `10.83.0.37` uses `../env/web.staging.env`. Set `DRAPIXAI_STAGING_GOOGLE_CLIENT_ID` in this host's private integration inputs to the approved `drapixai-staging` web client ID. Keep its secret, NextAuth secret and paired auth-sync and dashboard tokens in the protected web profile. Confirm the client ID and callback `https://staging.drapixai.com/api/auth/callback/google` in the approved project. Use an existing linked tester. Confirm restricted outbound HTTPS for Google before sign-in. Web publishes only `127.0.0.1:13000`.
- The frontend maps `staging-api.drapixai.com` to `10.83.0.4` inside its container. Supply one current public issuer certificate in `private/oracle-backend-ca.pem`. Keep its private key off this VM. Node checks the DNS name and trust chain. The read-only preload fails on invalid CA data or incomplete login configuration. No public DNS change is needed for this internal hop.
- The frontend also maps the private alias `drapixai-api.staging.internal` to the same address. Keep the API and OAuth origins above unchanged.

#### Pausing scheduled queries between private tests

The Oracle backend runs all configured jobs by default. For an idle sandbox with registration closed, set `DRAPIXAI_DISABLE_IDLE_CRONS=1` in the backend Compose inputs and recreate the API during an approved change. Look for `Idle database crons disabled for private staging scale-to-zero.` at startup. Live APIs and APIs open for registration ignore the opt-out.

Drain pending work first. This pauses scheduled retention, reconciliation, billing, trial reminders, webhook retries and catalog processing, including Shopify recovery. Manual routes, startup admin setup and five-minute local upload cleanup stay active. Restore `0` and recreate the API before tests that depend on background work. Check for overdue jobs and retention work.

Docker and the load balancer use only the liveness paths below. Web `/api/health` calls API `/health`. Both return HTTP 200 with `{"status":"ok"}` when live. Neither checks PostgreSQL, Redis or inference. Keep `/ready`, `/api/ready`, `/internal/metrics` and deployment scripts out of recurring probes on this idle profile. The status and demo pages still request readiness on demand.

To verify suspension after an approved rollout, confirm the startup message on every scheduler, finish the readiness checks and leave staging idle for longer than the configured five-minute suspend interval. Check compute state and query activity in the Neon console without opening a SQL connection. If it stays active, check other clients, schedulers and external monitors.

#### Private HTTPS behind drapixai-staging-edge

Host Nginx owns private port 443 on each VM. Compose keeps the application ports on loopback and checks the same health paths internally. Require the HTTP realip and geo modules. After separate deployment approval, use the matching include in the host's HTTP context in place of the old listener. Never add a competing default listener.

| Nginx include and destination | Allowed TCP peers | Backend set | HTTPS GET, expected 200 |
| --- | --- | --- | --- |
| [Backend](oracle-backend-https.conf) `10.83.0.4:443` | `10.83.0.37/32`, `10.83.0.64/26` | `staging-api-https` | `/health` |
| [Frontend](oracle-frontend-https.conf) `10.83.0.37:443` | `10.83.0.64/26` | `staging-web-https` | `/api/health` |

Keep the subnet dedicated to the load balancer. Restrict VM NSGs and host firewalls to the indicated sources, preferably using the edge NSG for the load balancer hop. Keep tester-only edge ingress, private VMs, Redis isolation and closed public switches. Ensure no inherited realip rules trust other peers. Nginx admits by original TCP address and uses only the last address appended to X-Forwarded-For by OCI. Direct web-to-API traffic keeps the VM identity. Each proxy pins its canonical HTTPS origin and clears the untrusted Forwarded header. The API trusts just the local proxy hop.

1. Use separate staging-only private CA trust anchors for web and API. Keep signing keys offline. Issue distinct serverAuth leaves with DNS SAN `staging.drapixai.com` and IP SAN `10.83.0.37` for web, and DNS SANs `staging-api.drapixai.com`, `drapixai-api.staging.internal` and IP SAN `10.83.0.4` for API. On each host install its own leaf followed by any intermediates in `/etc/drapixai/private-https/fullchain.pem` and its matching root-owned mode 0600 `server.key` alongside it. Copy only the API public CA root into the web trust mount above.
2. Verify each leaf with `openssl verify -purpose sslserver -CAfile root.pem -untrusted intermediates.pem -verify_hostname NAME leaf.pem` for every DNS SAN and repeat with `-verify_ip IP` for the private IP. Omit `-untrusted intermediates.pem` for direct root issuance. Check key pairing and expiry, then run `nginx -t` before an approved reload.
3. Under the existing load balancer's **Certificates**, use [load balancer-managed CA uploads](https://docs.oracle.com/en-us/iaas/Content/Balance/Tasks/create_certificate.htm). Upload only the public CA PEM for each set as `staging-web-ca` and `staging-api-ca` respectively. Keep the public Let's Encrypt listener certificate separate. Select the matching CA for each [backend set](https://docs.oracle.com/en-us/iaas/Content/Balance/Tasks/managingbackendsets_topic-Creating_Backend_Sets.htm). Require SSL, peer verification, depth 4 and TLS 1.2/1.3. Keep force-plaintext checks off. No client key, public listener key or CA signing key belongs in the backend trust upload.
4. Change the existing web probe from `/` to `/api/health` during the approved cutover. Use HTTP over backend SSL on 443 with the paths above, 30-second interval, 10-second timeout and three retries. Both probes check liveness only. Probes without SNI can verify the IP SAN. An IP Host or absent HTTP/1.0 Host can only reach the corresponding health path. Verify both sets are healthy, both public names route correctly from the authorized tester, and unmatched hosts reach the empty default. Stop on any TLS or readiness failure.

Offline from the repository root, run `python deploy/staging/test-oracle-proxies.py` with OpenSSL and both digest-pinned images already cached. It tests the unmodified includes with `nginx -t`, then maps private socket addresses to loopback inside a network-isolated namespace for HTTPS and denial tests. This provides no evidence of deployed VM or cloud health.

Validate each host independently with the matching final layer. These commands only check configuration.

```bash
# Backend
docker compose --env-file .images.env --env-file private/integration.env \
  -f docker-compose.edge.yml -f docker-compose.neon-cpu.yml \
  -f docker-compose.neon-integration.yml -f docker-compose.oracle-backend.yml config --quiet

# Frontend
docker compose --env-file .images.env --env-file private/integration.env \
  -f docker-compose.edge.yml -f docker-compose.neon-cpu.yml \
  -f docker-compose.neon-integration.yml -f docker-compose.oracle-frontend.yml config --quiet
```

Use `config --services` to confirm exactly `redis` and `api` on the backend and only `web` on the frontend. Never print full rendered configuration. For an approved rollout, ensure the existing deployment is handed off before starting either named Compose project. Check API `/ready` once at deployment and require HTTP 200, `status: ready`, PostgreSQL and Redis ready. Then verify the private HTTPS hop from Web using the configured CA and hostname. Require web `/api/ready` to return HTTP 200, `status: operational` and `services.data: true`. With intake closed, expect `inferenceDisabled: true`. A green load balancer alone cannot establish readiness. Require a failed connection with the wrong issuer. Check `/api/health`, Google sign-in, 2FA and the dashboard ID. A failed check stops the rollout. No automatic fallback to HTTP or the original database is permitted.

### Private network and placement

Follow the [private staging decision](../../docs/architecture.md#private-staging-decision). Run the web app, merchant API and API Redis in Oracle. Do not use the workstation API or a Windows relay for this cutover. Inference, cache and merchant garment photo storage are separate from this account test.

The Oracle frontend defaults to `linux/amd64` for E2.1.Micro. For a separate A1.Flex frontend, set `DRAPIXAI_ORACLE_WEB_PLATFORM=linux/arm64` in the frontend Compose inputs and supply a reviewed `DRAPIXAI_WEB_RELEASE_IMAGE` digest for that platform. Build `apps/web/Dockerfile` from the repository root with the matching `--platform`, both HTTPS public origin build arguments and the approved `NEXT_PUBLIC_SHOPIFY_APP_INSTALL_URL` when applicable. Verify the rendered platform and image architecture agree before activation. The existing AMD64 publishing path alone does not produce an Arm image.

Target the separate private Ubuntu A1.Flex VM (1 OCPU, 6 GB RAM) for the API and Redis. Build the API for `linux/arm64` from the web release's application source. Record both the Dockerfile checksum and image digest. Check native Prisma and OpenSSL on Arm before activation.

Allow private HTTPS from the website VM alone and keep Redis internal. Verify host identity through Oracle before installing anything. Check outbound access to staging Neon. Leave photo writes closed until the private storage path has its own authorization and end-to-end tests. Do not move the workstation's storage certificate. Preserve the dashboard proxy pairing. Verify the existing merchant MFA key or an approved previous key before routing existing accounts to the new API. A fresh key can enroll a disposable test merchant but cannot open existing authenticator records. Confirm scheduled jobs have one owner. Keep payments and GPU intake off during the switch. Follow the [launch checklist](../../docs/launch-remaining.md#oracle-staging-cutover) for acceptance.

### Authentication through a private tunnel

For isolated Oracle staging, set `DRAPIXAI_PRIVATE_AUTH_CLIENTS=1` on the Next.js server and the API. The API also requires `DRAPIXAI_API_ENVIRONMENT=sandbox`. Keep the existing dashboard proxy token on the two servers only. Do not enable this mode on public ingress.

The private SSH tunnel hides individual network addresses. The web server issues a signed, host-only, HttpOnly browser cookie for 30 minutes and sends a separate short-lived proof to the API. Neither value authorizes a session. Sign-in, signup and password recovery use a common browser budget of 10 requests per 15 minutes. Each account has a separate five-request limit per operation in the same window. Logout has independent capacity. Redis caps signed traffic at 100 requests per window, with a separate cap for logout. New cookies cannot reset an account or gateway limit. Direct traffic retains the IP limit.

Verify with two browser contexts behind the same tunnel. The eleventh request in one context must return 429 with a retry delay while the other context can still sign in to a different account. Switching contexts must not reset the same account's limit. Use synthetic addresses and keep external mail, checkout and GPU intake off. Test signup and password recovery through the same-origin merchant routes. Distinguish a seeded code from a real inbox delivery in the report.

Before opening public access, verify trusted client address attribution and source-level limits at the public edge. Ignore arbitrary browser forwarding headers. Test aggregate limits under representative traffic. A cookie can be discarded, so it cannot replace source-level protection on a public endpoint.

## Private CPU stage with managed PostgreSQL

CPU, RAM, swap and process ceilings are defined on each service. Review
[resource budgets and workstation acceptance](../../docs/workstation/resource-budgets.md)
before starting staging alongside production.

For the initial CPU stage, layer `docker-compose.neon-cpu.yml` after
`docker-compose.edge.yml` using Docker Compose 2.24.4 or later. The override
removes local PostgreSQL and its volume, keeps Redis on the private network, and
forces try-on intake, Stripe billing, Razorpay billing, Shopify preparation
and real email delivery off. The API skips SMTP before opening a connection,
including when a stale mail credential is present. Signup flows requiring an
emailed code cannot complete during this first start. API and web remain on loopback.
Use the private access path on the workstation for this stage. The API's `/ready` check tests the database and Redis while inference intake is paused. With intake enabled, it also requires the private AI endpoint to be ready. The website reports a paused engine separately.

To exercise merchant signup locally with email delivery off, run `node scripts/verify-billing-runtime.mjs` from the repository root on a machine with Docker and the API dependencies installed. Its merchant test uses the actual registration and dashboard API routes on disposable PostgreSQL and Redis. It checks wrong-code rejection, single account creation, an inactive subscription and a matching customer ID. The OTP comes from the test-only local response. This run covers neither delivery to an inbox nor the private Neon deployment. For the phone test, use the private web address after the web/API and a staging-only mail delivery path are available.

Provide the verified pooled staging runtime URL through the existing mounted API
secret. The database owner URL belongs only to the separately approved migration
workflow. Check the expected branch, migration ledger and grants before starting
the API. Keep `DRAPIXAI_TRYON_INTAKE_ENABLED=0` in the images environment. Compose
interpolates the base file before merging, so it also requires a value for
`DRAPIXAI_POSTGRES_IMAGE` even though this topology removes the service.

```bash
docker compose --env-file deploy/staging/.images.env \
  -f deploy/staging/docker-compose.edge.yml \
  -f deploy/staging/docker-compose.neon-cpu.yml \
  config --no-env-resolution --services
```

Expect only `redis`, `api`, and `web`. Confirm the merged configuration and
approved artifact digests before starting anything. The local PostgreSQL
procedure below applies to the standalone edge topology.

### Optional Oracle CPU integration rehearsal

Use this overlay only with the isolated Neon database and its pooled runtime
role. It cannot clear the original staging incident. Keep the continuity,
verified backup and single-scheduler requirements above in force. The ordinary
CPU profile stays on AES256 with integrations off. The integration overlay
replaces its original-database pin with an **isolated-only** bootstrap check
before Prisma connects. It rejects an owner URL, the original database or
role, and missing or mismatched TLS settings.

From `deploy/staging`, prepare private copies of `.images.env.example` and
[`neon-integration.env.example`](neon-integration.env.example) as
`.images.env` and `private/integration.env`. Keep intake at zero. Set the
approved staging bucket and the full `ap-south-1` staging KMS key ARN. Use
the read-only rotating session mount described below, with access limited to
that bucket and key. The overlay requires `aws:kms` and disables disk fallback.
For an authorized rehearsal, verify the returned encryption mode and key ARN
on a disposable synthetic object. Compose validation alone cannot prove KMS access.

Use an isolated copy of the staging secret set in
`private/isolated-integration-api.json` (owner-readable by the API UID, mode
0400). Keep the isolated pooled URL, Redis, audit, MFA and shared dashboard
and auth-sync secrets consistent with that site. Never use a production key.
The API reads provider secrets from this file. Supply nonsecret API settings
in `../env/api.staging.env` and web-only settings in `../env/web.staging.env`.
Use separate staging credentials and an isolated Redis instance. Do not share
the original site's scheduler, cache or secret mount.

Keep the loopback bindings. Use approved HTTPS origins without trailing
slashes for `INTEGRATION_WEB_ORIGIN` and `INTEGRATION_API_ORIGIN`. The example
hosts are proposals. Match the web image's build-time public URLs to these
origins. Restrict access to test users and the required provider callback
paths at the TLS edge. Preserve webhook signature headers and raw bodies.

| Opt-in | Staging configuration |
| --- | --- |
| `INTEGRATION_GOOGLE=1` | Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXTAUTH_SECRET` and the matching `DRAPIXAI_AUTH_SYNC_TOKEN` on web. Register the web origin plus `/api/auth/callback/google`. Use a pre-linked test merchant. New accounts remain blocked. |
| `INTEGRATION_SHOPIFY=1` | Set `INTEGRATION_SHOPIFY_STORE` to one development store's canonical `.myshopify.com` domain. Set `SHOPIFY_API_KEY` and use only `read_products,write_app_proxy`. Mount `SHOPIFY_API_SECRET`, `DRAPIXAI_SHOPIFY_STATE_SECRET` and `DRAPIXAI_SHOPIFY_TOKEN_ENCRYPTION_KEY`. Match the app, callback, proxy and webhook URLs in the [development template](../../apps/shopify/shopify.app.development.toml.example). Auto-preparation stays off. |
| `INTEGRATION_STRIPE=1` | Set USD test prices `DRAPIXAI_STRIPE_PRICE_STARTER` and `DRAPIXAI_STRIPE_PRICE_GROWTH`. Mount `DRAPIXAI_STRIPE_SECRET_KEY` (test) and `DRAPIXAI_STRIPE_WEBHOOK_SECRET` for the test endpoint `/billing/webhooks/stripe` on the API origin. |
| `INTEGRATION_RAZORPAY=1` | Set `DRAPIXAI_RAZORPAY_ACCOUNT_ID`, test-only `DRAPIXAI_RAZORPAY_KEY_ID`, `DRAPIXAI_RAZORPAY_TOTAL_COUNT` (1–119) and monthly test plans such as `DRAPIXAI_RAZORPAY_PLAN_STARTER_INR` and `DRAPIXAI_RAZORPAY_PLAN_GROWTH_USD`. Mount distinct `DRAPIXAI_RAZORPAY_KEY_SECRET` and `DRAPIXAI_RAZORPAY_WEBHOOK_SECRET` for `/billing/webhooks/razorpay`. |

Validate the merged configuration without printing secrets or starting services.

```bash
docker compose --env-file .images.env --env-file private/integration.env \
  -f docker-compose.edge.yml -f docker-compose.neon-cpu.yml \
  -f docker-compose.neon-integration.yml config --quiet
```

For a verified sandbox store, set `INTEGRATION_TRIAL_VERSION=public-v1` to
rehearse Razorpay's ₹10 or $1 trial. New consent records bind the version,
fee, ten days, 50 Standard deliveries, quota pause, 48-hour renewal reminder
and monthly agreement. The first charge is scheduled ten days after the
15-minute checkout deadline. A confirmed payment can grant access earlier.
Quota exhaustion pauses service without an early debit. SMTP and the reminder
worker stay disabled here. Exercise reminder timing with disposable fixtures.
The default `legacy-v1` retains ₹1 and 120 deliveries. Changing the selection
affects new offers only and cannot upgrade an existing checkout or invoice.

The overlay locks sandbox mode, Stripe live mode off, public enrollment and
registration off, and shopper intake off. `DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED`
is a separate live deployment switch. Only set it to `1` after all 22 gates
are approved for the exact clean release commit. It does not verify or write
release evidence. Live Razorpay also requires a matching live key and explicit
`DRAPIXAI_TRIAL_VERSION=public-v1`. The dashboard rehearsal is test-only.

### Workstation first-start settings

| Service | Host access | CPU ceiling | Memory ceiling |
| --- | --- | ---: | ---: |
| Web | 127.0.0.1:13000 | 1 | 2 GiB |
| API | 127.0.0.1:18000 | 1 | 4 GiB |
| Redis | Internal Docker network only | 0.25 | 1 GiB |

1. In the private images env set `DRAPIXAI_STAGING_S3_BUCKET` to the approved
   CPU-staging bucket from the provisioning record in Mumbai. Supply a Linux
   workload identity restricted to that bucket and its approved prefixes.
   For Linux, the API expects the host's 15-minute Roles Anywhere
   `credential-process` JSON at `/run/drapixai/staging-s3/session.json`.
   This directory lives on host tmpfs, owned by root, group 65532, mode 0750.
   Before starting systemd, create or verify the dedicated local host group
   with `sudo python3 deploy/workstation/staging-s3/host-group.py --create`.
   Rerun the same command without `sudo` or `--create` for a read-only check.
   Expect `Verified empty local group drapixai-staging-s3 with GID 65532.`
   An empty member list and zero local users with that primary GID keep host
   logins outside the API's credential group. Resolve any reported conflict
   before starting the unit. Ubuntu systemd 255 can report `216/GROUP`
   when the host cannot resolve the unit's numeric GID.
   The [Linux refresher and systemd units](../workstation/staging-s3) request
   a session every five minutes and atomically replace the file on success with
   owner root, group 65532 and mode 0440. Install the verified AWS signing
   helper at `/usr/local/bin/aws_signing_helper`. The signed Linux leaf
   certificate and its root-owned private key live at
   `/etc/drapixai/staging-s3/client.crt` and `client.key`, respectively.
   Install `refresh.py` as `/usr/local/libexec/drapixai-staging-s3-refresh.py`
   and both matching systemd units into `/etc/systemd/system`. Keep all three
   root-owned. After the exact Linux certificate trust conditions are active,
   reload systemd, start the service once, verify the session metadata and
   enable the timer. Refresh failures retain the previous session until expiry.
   Keep the certificate private key on the host. Verify rotation through
   the actual API container over at least one 15-minute expiry before enabling intake.
   For IAM trust review, render the policy with
   `node deploy/scripts/render-staging-storage-trust.mjs --anchor-arn=<existing-staging-anchor-ARN> --linux-subject-cn=<issued-Linux-leaf-CN>`.
   Obtain the two values from the approved anchor record and the issued public
   certificate. Compare both rendered statements with the live role before any
   IAM update. The original Windows-only document would remove Linux access
   if reapplied. Keep the existing attached staging policy and permissions boundary.
   Provision the mounted API secret with the pooled Neon runtime URL, isolated
   Redis URL and application secrets. The CPU bootstrap validates the staging
   endpoint, database, runtime login and TLS settings before importing Prisma.
   Omit SMTP credentials, Stripe keys and static AWS keys from this secret.
   The standalone local-Postgres secret generator below targets a different topology.
   The API still needs its private AI client certificate, key and CA for startup.
2. Build the staging web image with `NEXT_PUBLIC_API_BASE_URL` and
   `NEXT_PUBLIC_WEB_BASE_URL` build arguments pointing at your private HTTPS
   origins. Set matching values in the web runtime env and API CORS configuration.
   Server-side web calls use `http://api:8000` on the Compose network. Supply
   staging-only NextAuth and dashboard/admin session secrets, plus matching
   dashboard proxy and auth sync tokens in the private web env. Route browser
   traffic through private HTTPS over the authorized SSH/VPN access path.
   Leave public DNS ingress, router port forwarding and public tunnels off.
3. Run `node scripts/verify-container-resources.mjs --compose-only` on the
   candidate. This checks both merged profiles using synthetic inputs. Use the
   service-list command above on the workstation with its private inputs. After
   supervised startup, verify the loopback listeners, actual container limits,
   private TLS access, API `/health`, Redis health and staging DB role. Run
   `bash deploy/staging/verify-release-images.sh cpu deploy/staging/.images.env` to check all three running image IDs, the merged topology and the first-start settings. Enable inference before using `/ready` for GPU acceptance.

### Workstation cache placement

The CPU first start uses bounded tmpfs for Next.js cache (128 MiB), API upload
scratch (256 MiB) and Redis scratch (256 MiB). The API uses managed staging S3
for durable objects. No GPU service or SSD cache is needed for that start.

For the later GPU stage, layer `docker-compose.workstation-cache.yml` **after**
`docker-compose.ai.yml` in a separate Compose invocation. Both AI containers see
the same mounts. The source directories must already exist on the mounted data SSD.

| Host source | Container target | Access |
| --- | --- | --- |
| /data/drapixai/staging/models/fashn-vton-1.5 | /workspace/drapixai/models/fashn-vton-1.5 | Read-only |
| /data/drapixai/staging/runtime | /workspace/drapixai/runtime | Read/write, includes garments and torch cache |
| /data/drapixai/staging/huggingface | /workspace/.cache/huggingface | Read/write |

Before provisioning these directories or starting GPU containers, verify
`findmnt --mountpoint /data -o SOURCE,FSTYPE,UUID` matches the data SSD.
Configure the supervised GPU startup to require that mount across reboot.
The AI API and worker share one project-scoped, 256 MiB tmpfs volume at
`/dev/shm/drapixai-tryon-spool` for temporary shopper inputs and preview results.
The workstation cache override inherits this volume. Both processes run as
UID/GID 10001 and have read/write access. Redis passes file references between them.

From the repository root, verify the handoff on a development machine with
a local Linux Docker engine. The test renders the production, staging and
workstation configurations and runs a pair of disposable containers for each.
It exercises both directions and cleanup with synthetic data.

```sh
docker pull python:3.12-slim-bookworm@sha256:34386ef0cb081344d7ec1c103ba398e6e9f64e9ab3a1509accc92a4e24a07258
python deploy/scripts/test-shared-transient-spool.py
```

During the supervised GPU rollout, recreate the AI API and worker together
after draining in-flight work. Check their running Docker mounts for the same
volume name and destination before admitting shopper requests.

### Private stock FASHN upper-body qualification

Build the GPU candidate from `drapixai_ai/docker/Dockerfile.fashn-stock` with the repository root as its context. Set its OCI revision label to the tested commit. Record its immutable image reference in the private images environment as `DRAPIXAI_FASHN_RELEASE_IMAGE`. Compose also interpolates the base file's `DRAPIXAI_AI_RELEASE_IMAGE` before merging. Supply both variables. Build the API image from the same commit so it can verify the worker's model receipt.

Place the pinned stock model, DWPose, parser and verified model manifest under `/data/drapixai/staging/models/fashn-vton-1.5`. The independent output checker uses `output-safety/` under that directory. Prepare it on a connected provisioning host with `python -m drapixai_ai.scripts.prepare_output_safety --weights-dir <fashn-weights-dir>` and transfer the verified assets. Garment preprocessing requires `garment-preprocessing/u2net.onnx` with SHA-256 `8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491`. Both containers mount these files read-only and use the private AI network.

Render the ordered overlays from the repository root. The first command lists the GPU services. The second lists the private edge services with intake closed.

```bash
docker compose --env-file deploy/staging/.images.env -f deploy/staging/docker-compose.ai.yml -f deploy/staging/docker-compose.workstation-cache.yml -f deploy/staging/docker-compose.fashn-upper-ai.yml config --services
DRAPIXAI_TRYON_INTAKE_ENABLED=0 docker compose --env-file deploy/staging/.images.env -f deploy/staging/docker-compose.edge.yml -f deploy/staging/docker-compose.neon-cpu.yml -f deploy/staging/docker-compose.fashn-upper-edge.yml config --services
```

During supervised startup verify the running GPU and edge image IDs with `verify-release-images.sh fashn-ai` and `verify-release-images.sh fashn-edge` using the same environment as Compose. Confirm the private mTLS path and worker readiness, then prepare the approved upper garment in the `fashn-v15-stock-upper-v1-1024x1365` namespace. Review its cached garment, approve its SKU and confirm its storefront product mapping. Enable intake in the private edge stack only for the supervised request.

Collect the response to the ordinary storefront request with shopper consent. A delivered preview must have the stock FASHN revision, `tops` category, `none` adapter and the expected stock-profile hash. Inspect its sleeves, texture and hands against the catalog and wearer. A safety or quality rejection withholds the preview. Keep intake closed following the exercise. Record the decision, request ID, response headers and image identities without retaining shopper photos.

## Public path

Only the chosen HTTPS WAF or secure tunnel is public. It forwards the staging web
origin to `127.0.0.1:13000` and the staging API origin to `127.0.0.1:18000`.
Do not open either origin port in the host firewall. Configure the WAF with upload
limits, bot controls, rate limits, TLS 1.2 or newer, and origin authentication.

## GPU path

The AI API remains at `127.0.0.1:18080` on the GPU workstation. A private reverse
proxy exposes it only on the Tailscale or WireGuard address with an internal TLS
certificate. Permit API-host-to-GPU TCP 443 and administrator VPN SSH; deny public
GPU ingress and GPU access to the edge PostgreSQL and Redis services. The staging
bucket is a separate managed S3 resource restricted by IAM and its VPC endpoint policy.
The shopper-image spool is placed under `/dev/shm`, never the persistent model or
runtime volume. Disable swap or use encrypted swap, and enable full-disk encryption
for every host so crash dumps and operating-system artifacts cannot persist photos
in plaintext.

## First deployment

1. Copy the examples without committing the resulting files:

   ```bash
   cp deploy/env/api.staging.example deploy/env/api.staging.env
   cp deploy/env/web.staging.example deploy/env/web.staging.env
   cp deploy/env/ai.staging.example deploy/env/ai.staging.env
   cp deploy/staging/.images.env.example deploy/staging/.images.env
   ```

2. Keep the non-secret Compose image inputs beside the staging files. Copy the exact `DRAPIXAI_RELEASE_COMMIT` and API, web, and AI release-image digests from the scanned artifact record; `DRAPIXAI_AI_RUNTIME_IMAGE` records the stock FASHN image base. Compose reads `.images.env` before service `env_file` values exist. Staging object storage is a separately provisioned managed S3 bucket, never a MinIO container.

3. Create test-mode Stripe products and prices, register the staging webhook at
   `https://api.staging.drapixai.com/billing/webhooks/stripe`, and put the three
   test Price IDs in `api.staging.env`. Export the test secret key and endpoint
   signing secret only for the generator process, then generate staging-only
   mounted secrets:

   ```bash
   read -rsp "Stripe test secret key: " DRAPIXAI_STRIPE_SECRET_KEY && echo
   export DRAPIXAI_STRIPE_SECRET_KEY
   read -rsp "Stripe staging webhook secret: " DRAPIXAI_STRIPE_WEBHOOK_SECRET && echo
   export DRAPIXAI_STRIPE_WEBHOOK_SECRET
   python deploy/scripts/generate-staging-secrets.py
   unset DRAPIXAI_STRIPE_SECRET_KEY DRAPIXAI_STRIPE_WEBHOOK_SECRET
   ```

   After the mounted secret is available to the API environment, run
   `npm --prefix apps/api run billing:verify-catalog`. Save its redacted PASS
   output with the billing release evidence.

4. Issue separate GPU server and API client certificates from the private CA, then install the CA certificate and API client certificate/key at
   `/run/secrets/drapixai-internal-ca.pem` in the API container. Configure the GPU
   reverse proxy with a certificate for `drapixai-ai.staging.internal`.

   Compose mounts the host files `deploy/staging/private/drapixai-internal-ca.pem`,
   `drapixai-ai-client.crt` and `drapixai-ai-client.key`; the CA private key must
   remain with its issuer. After the actual staging API JSON and all three TLS
   files have been provisioned, prepare their private Linux ownership before
   starting the API:

   ```bash
   sudo python3 deploy/staging/prepare-secret-permissions.py
   sudo python3 deploy/staging/prepare-secret-permissions.py --check
   ```

   This validates all four regular, single-link files first, then sets them to
   UID/GID 65532 with mode `0400` and protects the directory as root-owned `0700`.
   It changes metadata only. Database-bootstrap, Redis and other files keep their
   own ownership and contents. Subsequent secret edits require the approved
   sudo/secret-manager workflow and another permission check; the generator's
   `--force` remains unsuitable for rotating an installed environment. New MFA
   seeds use canonical Base32; enroll and verify the operator before launch.
   This procedure does not validate TLS chains or turn generated SMTP/AWS
   placeholder values into working provider credentials. Supply and verify the
   real isolated provider configuration before full-server staging tests.

5. On the GPU host, follow `deploy/workstation/internal-proxy/README.md` to bind Nginx only to its VPN IP and require the API client certificate.

6. Put the generated AI Redis password and service token on the GPU host through
   the VPN. Replace the matching placeholders in `ai.staging.env` locally.

7. Verify source topology and environment separation:

   The template verifier requires PyYAML 6.0.1 (already included in the reviewed
   AI environment). For a separate staging-operations Python environment, install
   it there with `python -m pip install PyYAML==6.0.1`. Use that same interpreter
   for both checks below. The certification runner uses `python3`, so activate
   the operations environment before invoking it.

   ```bash
   python deploy/scripts/verify-staging-topology.py
   python deploy/scripts/test-staging-topology.py
   node deploy/scripts/verify-environment-isolation.mjs \
     deploy/env/api.staging.env deploy/env/api.production.env
   ```

   These checks validate the repository templates and example policy settings,
   not running containers, generated secrets, firewall rules or certificate
   validity. Unsupported Compose overrides and alternate mount/port forms fail
   review rather than silently passing. Do not use a source PASS to close the
   live `private-services` or `environment-isolation` release gates; collect
   resolved deployment configuration and live listener/mTLS evidence separately.

8. Before starting Compose, use the separate S3 provisioning identity to create
   `S3_BUCKET`, enable versioning, and block all public access. The runtime API
   identity must have only the prefix-scoped read/write/list/version-delete
   permissions documented in `deploy/production-readiness.md`; it must not have
   bucket creation, versioning, public-access-block, or policy administration.
   Run `dist/scripts/initialize-storage-bucket.js` only from the isolated
   provisioning job with the staging S3 credentials, then retain its redacted
   output and `GetBucketVersioning`/`GetPublicAccessBlock` evidence.

9. Start PostgreSQL first, apply all release migrations with the bootstrap/migration
   credential through your secret manager, then provision the separate API role.
   The API's mounted `DATABASE_URL` is intentionally not a migration credential.
   Do not start the API until provisioning succeeds:

   ```bash
   docker compose --env-file deploy/staging/.images.env \
     -f deploy/staging/docker-compose.edge.yml up -d postgres
   # Apply the release's Prisma migrations with the restricted operator workflow.
   docker compose --env-file deploy/staging/.images.env \
     -f deploy/staging/docker-compose.edge.yml exec -T postgres \
     bash /opt/drapixai/provision-database-role.sh
   docker compose --env-file deploy/staging/.images.env \
     -f deploy/staging/docker-compose.edge.yml exec -T postgres \
     psql -X -U drapixai_staging -d drapixai_staging \
     -f /opt/drapixai/verify-database-role.sql
   ```

   Re-run provisioning after migrations that add tables, and restart the API after
   rotating `api_database_password` and its matching mounted `DATABASE_URL` together.
   Existing installations must add this separate secret without changing the
   retained PostgreSQL bootstrap password. Do not use the generator's `--force`
   option as a database migration or rotation procedure.

   Start the edge and GPU projects with different Compose project names:

   ```bash
   docker compose --env-file deploy/staging/.images.env \
     -f deploy/staging/docker-compose.edge.yml up -d
   docker compose --env-file deploy/staging/.images.env \
     -f deploy/staging/docker-compose.ai.yml up -d
   ```

10. Run `deploy/scripts/verify-private-listeners.sh` on the API/data host and
   `deploy/workstation/internal-proxy/verify-mtls-proxy.sh` on the GPU host. From
   the API host, run `deploy/workstation/internal-proxy/verify-mtls-api-handshake.sh`
   with the private GPU URL, internal CA, and dedicated API-client certificate/key.
   Append both GPU verifier outputs to the redacted mTLS evidence file. Certification
   requires proof that no-client access was rejected and the dedicated client
   certificate received `HTTP 200`; confirm router or cloud firewall rules separately.

11. Prove the running containers, not only the Compose source, use the exact release
    artifacts. Run the first command on the edge host and the second on the GPU host;
    keep the GPU output as redacted certification evidence:

   ```bash
   bash deploy/staging/verify-release-images.sh edge deploy/staging/.images.env <release-commit>
   bash deploy/staging/verify-release-images.sh ai deploy/staging/.images.env <release-commit>
   ```

   Save exactly each command's two stdout lines from a successful invocation:
   the `DRAPIXAI_RELEASE_IMAGE_EVIDENCE_V1` JSON record and its matching PASS line.
   Certification compares both AI service digests and revisions with the current
   commit and `.images.env`. Old single-line logs, stale releases, mixed failure
   output and concatenated runs are rejected. Regenerate the record after changing
   the release or its image digest. This format checks artifact identity; it is not
   a signature or proof of host identity or freshness. The operator must retain
   dated host/deployment evidence alongside it.

12. Preserve migration and backup evidence, then run the complete staging
    smoke and security suites. Never point staging at production to save setup time.

## Live security-boundary certification

Run the live attack harness only against staging and only with a dedicated staging
tenant, products, result, server key, and public API access token. It refuses the
production hostname. It never creates a try-on result or uploads a real shopper
photo.

Before running it, temporarily set `DRAPIXAI_API_KEY_RATE_LIMIT=20` in the staging
API environment and restart the staging API. This makes the bounded rate-limit
check complete in 21 lightweight `GET /v1/usage` requests. Restore the normal
staging value after saving the evidence. The public API access token needs both
`api:usage` and `api:webhooks` scopes.

Create a restricted local environment file through the staging secret store, not in
the repository and not in shell history. It must provide the variables listed in
`docs/security-release-gate.md`, plus `DRAPIXAI_SECURITY_TEST_PUBLIC_API_TOKEN_A`,
`DRAPIXAI_SECURITY_TEST_RATE_LIMIT_PATH` (set to `/v1/usage`),
`DRAPIXAI_SECURITY_TEST_RATE_LIMIT_ATTEMPTS` (set to `21`), and
`DRAPIXAI_SECURITY_TEST_ENVIRONMENT` (set to `staging`). Then run:

```bash
set -a; . /run/secrets/drapixai-live-security-test.env; set +a
npm --prefix apps/api run test:security:live | tee runtime/launch-evidence/live-security-boundary.json
```

The harness also requires an exact approved origin and authorization reference,
the exact release commit, and tenant B's own shopper token/origin for positive
controls; see `docs/security-release-gate.md` and `certification.env.example`.
Use disposable synthetic data: one valid tenant B feedback row is written as
an ownership control. A future CPU-only staging run may set
`DRAPIXAI_SECURITY_TEST_MODE=cpu` with inference intake kept disabled. Its
`PARTIAL_CPU` output and exit 2 are incomplete evidence, not certification.
Do not enable inference to satisfy the upload probe before the GPU/runtime gates.

The saved JSON must report every check and a `429` rate-limit response. It covers
cross-tenant access, expired and cross-origin credential replay, forged-image
uploads, admin authorization, webhook SSRF, hostile CORS preflight, unauthenticated
cross-origin feedback, and API-key-level limiting. Capture the resulting audit-log
rows and WAF events with the evidence; do not put credentials or shopper media in
the evidence file.

## Repeatable staging certification

Start from `deploy/staging/certification.env.example`, copy it outside the repository,
replace every placeholder from the staging secret store, and set the resulting file to mode
`0600`. Keep the three-tenant manifest token-free; it references token environment-variable
names only. Then run the guarded certification runner from the exact clean release checkout:

```bash
bash deploy/staging/certify-release.sh /run/secrets/drapixai-staging-certification.env
```

It refuses non-staging URLs, a dirty checkout, a commit mismatch, output outside
`runtime/launch-evidence`, and a live-security URL that differs from the staging
origin. It collects local topology, actual edge release-image, listener, live security, audit-chain,
shopper-media privacy, and three-tenant API reports. It retains no output images;
run the GPU private-listener verifier and the API-host mTLS handshake verifier, append both redacted outputs to the same evidence file, and attach it to the release record.

## Promotion rule

The listener verifier requires Python 3 and `ss`. It protects ports 5432, 6379,
8080, 9000, 9001, 13000, 18000 and 18080 by default. Loopback is accepted;
separate private data hosts must explicitly set `DRAPIXAI_PRIVATE_BIND_IPS` to
their exact RFC1918, CGNAT/VPN or ULA addresses. Public and wildcard binds cannot
be allowlisted. Set `DRAPIXAI_PRIVATE_PORTS` to the complete deployment-specific
port list when custom ports are used. A successful snapshot does not verify Docker
forwarding, security groups, firewall rules, VPN ACLs or external reachability.

Privacy inventory requires both current-object and all-version listing permission
for `tryon-review/`, `session/` and `outputs/`; see the
[privacy verification limits](../production-readiness.md#privacy-inventory-and-versioned-storage).
The separately-run S3 provisioning initializer enables versioning and all four S3
public-access blocks for version-aware erasure. Before
updating an existing bucket, drain writers and verify versioning propagation and
the retention identity's permissions. Runtime writers must not suspend versioning.
Disabled/suspended buckets and locked versions cause cleanup to fail and retain
database references; they cannot be counted as erased.
Local verifier regressions run with `npm --prefix apps/api run test:shopper-media-inventory`,
`python3 deploy/scripts/test-staging-certification.py` and
`bash deploy/scripts/test-private-listeners.sh`. The deployment shell tests require
Bash and Python 3 and run on Linux CI; they do not certify live hosts.

Passing this source check does not mean staging is deployed. Gate 2 closes only
when the live host evidence proves distinct identities, private listeners, HTTPS
WAF routing, VPN/mTLS GPU communication, backup restoration, and successful health
checks. Store that evidence under the ignored `runtime/launch-evidence` directory.

### Local Windows regression prerequisites

Use Node 22 or 24 for both applications. From the repository root run
`node scripts/verify-node-runtime.mjs`. For the SDK browser test, point
`DRAPIXAI_BROWSER_MODULES` at the directory containing the installed
`playwright` package, make Google Chrome available, then run
`node scripts/test-sdk-deadline.cjs`. The browser fixture uses loopback.
Run the Python worker from the project root with its dependencies installed
using `python -m drapixai_ai.worker.gpu_worker`.
