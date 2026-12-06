# Private CPU staging preparation — 24 October 2026

Status: preparation, not a deployed or accepted staging release. The goal is
real signup, verification, terms-assent, recovery and isolation checks with
try-on intake disabled. No GPU or Standard CatVTON change is required for that work.

## Completed follow-up

- Read-only Neon production Auth settings show Email provider **Server: Shared**,
  sender **auth@mail.myneon.app**. This configuration does not use the DrapixAI
  Resend key. No Configure email provider action was submitted, authentication
  setting changed, database queried or user record exported. This observation
  covers the displayed branch/provider configuration, not all possible clients.
- The replacement Resend credential remains separately stored/authenticated;
  the staging credential remains separate. Historical-key revocation is open.
  The main web app uses NextAuth with Google; no auth-provider migration was made.
- Started the installed Docker Desktop after its Linux-engine pipe was absent.
  WSL status reports version 2, default distribution docker-desktop. Docker
  Server **29.8.0** subsequently responded. No containers were explicitly started.
- Container inventory found **zero running containers**. Existing DrapixAI
  database/cache/storage containers are stopped; they were not restarted or
  removed. Existing images predate this follow-up and are not current release
  evidence. No container environment values, volumes or customer rows were read.
- Fixed missing non-secret transactional SMTP settings in
  `deploy/env/api.staging.example`: smtp.resend.com:465, implicit TLS,
  user resend, application From no-reply@mail.drapixai.com and Reply-To support@.
  SMTP_PASS must come from the separate staging secret record.
- Parsed the example with the existing dotenv library and passed its settings
  through the actual application's getSmtpTransportOptions using a synthetic
  password. Host/port, mandatory TLS, certificate verification, disabled debug/log
  and sender settings passed. No transport connection, message or app startup.

Read-only provider proof:
`runtime/launch-evidence/neon-email-provider-shared-20261024.png`.

## Deployment prerequisites

| Component | State and next action |
| --- | --- |
| Windows container engine | Running; this is host readiness only. |
| Neon staging database | Restricted role/migrations already verified on 23 October. Bind only the staging runtime credential; never the migration owner or production branch. |
| Staging mail | Separate encrypted credential available. Install into the isolated runtime secret source; external journey tests need a named approved recipient/purpose. |
| Application artifacts | Build and scan the intended API/web sources; old local image tags cannot attest the current changes. |
| Redis | Provision a separate authenticated instance/namespace; don't silently reuse stopped local-development containers. |
| Managed object storage | Approved separate empty `drapixai-cpu-staging-323965931786-ap-south-1` bucket created in Mumbai. Public blocks, ACL ownership, SSE-S3, versioning and saved TLS policy verified. Dedicated scoped Windows identity created; temporary-session/STS check passed with no S3 calls. Existing uncertain production bucket/user preserved. Application/Linux binding, effective authorization, retention/restore and isolation checks remain open. [Provisioning record](aws-staging-storage-provisioning-2026-10-24.md), [identity evidence](aws-staging-runtime-identity-2026-10-24.md). |
| Billing | Production-mode API startup requires test-mode Stripe configuration for the sandbox. Test provider setup remains to be verified; no live payment or paid resource is authorized by this preparation. |
| Runtime security | Prepare separate secrets outside OneDrive, private access, TLS, operator permissions and startup validation. Preserve old private files; earlier audit found them unsuitable for deployment. |
| Inference | Keep DRAPIXAI_TRYON_INTAKE_ENABLED=0. GPU/mTLS inference checks remain open; don't claim failed or unrun inference checks as passes. |

The existing full staging Compose template depends on a local Postgres service;
it cannot be pointed at the new Neon runtime merely by swapping a URL and called
verified. Review topology, startup dependencies and evidence before deployment.
Do not start the old local-stack script as a shortcut: it creates runtime secret
files under the synced workspace and is not the approved private secret path.

## Required acceptance evidence

Bind checks to the actual API/web artifacts and configuration. Verify real
signup/email verification, Google/normal terms acceptance, password recovery,
expired/used codes, sessions, tenant/object isolation, mail failure handling and
log redaction. SMTP acceptance alone does not prove delivery. Keep private
staging out of indexing and leave public try-on intake disabled.

The initial host/email preparation sent no email and made no DNS, cloud-resource,
invoice, public-exposure, key-revocation or Standard CatVTON change. The subsequent
owner-approved S3 bucket/policy creation is recorded separately in the
[provisioning record](aws-staging-storage-provisioning-2026-10-24.md).

## AWS access handoff

Subsequent result: the owner signed in and supplied the bucket URL. Read-only
provider review is complete within the [documented scope](aws-storage-assessment-2026-10-24.md).
The earlier access-handoff paragraphs below record the initial sign-in state.

The owner subsequently confirmed the AWS account and staging bucket exist.
Opening the official S3 console reached AWS sign-in; no authenticated bucket
configuration has been read yet. No AWS CLI executable or default `.aws`
directory was found in the inspected Windows user profile. This does not prove
there are no AWS credentials elsewhere and does not authorize creating keys.
The owner was asked to sign in privately and supply the bucket name and region.
The example name `drapixai-staging` must not be treated as a verified target.

The first provider review is read-only: confirm account/target, bucket and
account public-access blocks, policy/ACL status, object ownership, encryption,
versioning, lifecycle, replication and Object Lock/retention configuration.
Inspect runtime role scope and network restrictions separately. Do not run
`initialize-storage-bucket.ts` as an audit: it can create a bucket and change
versioning/public-access settings. No object download, upload or deletion drill
is included in this access handoff. Report access-denied or unread settings as
unverified rather than absent or passing.
