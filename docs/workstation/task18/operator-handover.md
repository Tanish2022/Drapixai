# DrapixAI — context for the next workstation operator/chat

Prepared 29 October 2026. Read alongside the [Task 18 entry point](../../workstation-handover-task18-2026-10-29.md)
and the [current 18-task tracker](../../pre-gpu-task-tracker.md). Treat dated
receipts as historical evidence with their original scope. Recheck actual host,
source and provider state; never infer credentials or current approvals from a
previous chat summary.

## Owner decisions

- Company: DRAPIXAI SOFTWARE SOLUTIONS LLP; India-based, intended worldwide
  launch. Website contact is support@drapixai.com, not contact@. Privacy/security
  requests route through support. Critical internal operational alerts were
  selected for admin and support; staffed ownership/delivery remain to verify.
- Evaluate the pinned stock FASHN v1.5 release on the approved fixtures. Four simultaneous requests
  each independently >=0.95 with no warnings, human review, latency/headroom/
  isolation/soak evidence remain required; four-item worker support is not yet
  implemented/certified. Keep the existing three-tenant gate too.
- Workstation: ordered Threadripper PRO 9975WX / 256GB ECC / RTX PRO 6000 Blackwell
  96GB / 2TB+8TB NVMe / Ubuntu 22.04. Last confirmed setup pending. The laptop's
  RTX 4060 is not the release-certification target. CPU staging is planned on the
  new workstation; no paid host or public laptop inference tunnel was authorized.
- Ordinary correctly billed subscription fees are non-refundable, cancellation
  stops future renewals, verified duplicate/mistaken/overcharges are refundable
  subject to mandatory rights. Preserve the reviewed policy; do not invent a new
  commercial refund offer during migration.
- Automated invoices use noreplybilling@mail.drapixai.com with support Reply-To.
  No internal invoice copy until an authorized finance recipient is appointed.
  Database is authoritative; a private company Google Sheet is a reporting
  template, not a source of entitlements or completed automatic sync.
- Razorpay setup is explicitly deferred pending the owner's power-of-attorney
  documents. Do not resume KYC, create Stripe or transact in this handover.
- Early partners may be small Shopify or independent website stores. Task 17
  packet is preparation; no confirmed client/active pilot or approved benefit
  promise follows. No outreach or messages are authorized by this file.

## Source and infrastructure state

- Windows workspace: `C:/Users/tanis/OneDrive/Desktop/Drapixai`; current branch
  `codex/public-launch-rc1`, base `bfa3dc96eef9d392638e5331249d8026aed1d1cf`.
  Many modified/untracked files are necessary work. Preserve and review them;
  no reset/clean, bulk staging or blind force push. The source snapshot is a
  private recovery record, not an approved release or whole-machine backup.
- All 22 release-evidence definitions remain in `deploy/launch-gates.json`.
  CPU fixtures/docs do not close live/GPU/legal/pilot/independent gates.
- Neon staging has evidence for 12 earlier migrations and limited runtime role.
  Source now includes the 13th Shopify-token migration and 14th catalog-reliability
  migration, with proposed runtime grants. Neither has been applied live. See the
  [30 October reliability/rollout assessment](../../shopify-reliability-task1-2026-10-30.md);
  the 29 October source archive predates these changes. Verify TLS, roles, isolation and exact
  migration hashes before any approved change. No production copy/import.
- Separate private staging/replacement production S3 buckets were provisioned
  previously. Consult their exact recorded names, never create from an example.
  Windows short-lived staging identity proof is not Linux identity proof.
- SMTP credentials were privately installed encrypted outside OneDrive; Windows
  DPAPI and non-exportable CNG identities need separate Linux provisioning.
  Historical-key retirement/cutover and provider monitoring remain incomplete.
- Shopify organization/dev store/app exist with setup-only live configuration;
  no live install accepted. Approved intended scopes are exactly `read_products`
  plus `write_app_proxy`. Embedded onboarding and token logic have synthetic
  local HTTP/SQL/browser-adapter evidence, not actual App Bridge/provider proof.
- Task 16 SEO/AEO/GEO foundation passed local production-mode checks. Indexing
  defaults to off. Task 17 contains pending-approval pilot worksheets only.
- Commercial model/supporting-model/asset provenance remains unresolved. Owner
  confirmed no separate written CatVTON commercial permission on 28 October.
  Qualified legal/security reviewers are not appointed in the available record.
  No “free pilot” exception, model swap or public launch can be assumed.

## First safe actions on the target

1. Verify hardware, OS, encryption/recovery and private operator/network identity.
2. Verify source snapshot hash/readback and reconcile intended work to a clean
   reviewed candidate. Preserve excluded evidence/models/secrets separately.
3. Reprovision isolated Linux credentials/identities privately; resolve Neon/local
   database, billing-disabled startup and same-host network topology choices.
4. Deploy CPU staging with intake/indexing off; verify real access/security/
   retention/restore/alerts. Then qualify exact GPU image/models/kernels and run
   the approved staged test plan with rights-cleared inputs.
5. Assign reviewers and complete missing legal/independent/pilot evidence before
   considering public go-live. Stop at missing authorization or failing evidence;
   do independent authorized work rather than fabricate a passing record.

Follow user/repository instructions and actual tool permissions. This context
file is not a legal agreement, credential, provider authorization, installation
approval or instruction to contact anyone. No code behavior or rights are
changed by reading or transferring it.
