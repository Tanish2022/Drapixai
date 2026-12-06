# Workstation arrival and GPU execution plan

15 November update: the owner confirms arrival, Ubuntu 24.04, local console
access and the same local network as the Windows laptop. Start with the
[current activation and SSH plan](activation-plan-2026-11-15.md). The earlier
delivery estimate below is historical; acceptance tests remain to be executed.

Prepared 6 November 2026. The owner expects delivery around **8 November 2026**.
The workstation will host private staging, GPU testing and, after acceptance,
the public website and services. The sequence below is conditional on each
phase passing. These are work phases, without promised completion dates.

This is the current entry point for workstation work. It incorporates the
5 November database, billing, scheduler and security changes that postdate the
original Task 18 handover.

| Order | Work on the workstation | Required evidence before proceeding |
| --- | --- | --- |
| 1. Receive and inspect | Check the invoice against the installed CPU, GPU edition and 96 GB VRAM, all 256 GB ECC RAM, SSDs, cooling, PSU and UPS. Collect vendor stress-test and warranty records. Confirm the installed Ubuntu release and disk layout. | Hardware inventory, health results and a working local recovery console. The original order specified Ubuntu 22.04 and 2 TB + 8 TB storage. The later vendor request proposed Ubuntu 24.04 Server and mentioned two 4 TB drives. Inspect the delivered configuration before choosing installation or partition steps. |
| 2. Harden the host | Establish named operator access, verified SSH keys, private management access, MFA, time synchronization, security updates, storage encryption and recovery-key custody. Review BMC, firewall and Docker privileges. | A second working management session, tested recovery access, reboot verification and actual listener tests from another device. Check Docker-published ports as well as the host firewall. |
| 3. Restore and freeze the source | Preserve the current Windows working tree and private evidence, reconcile it into a reviewed clean release, then transfer and verify source hashes. Provision fresh Linux secrets and workload identities for staging. | Exact source commit, clean checkout, Linux credential ownership and permissions, and a verified off-host backup destination. Windows DPAPI and CNG stores require separate Linux provisioning. |
| 4. Start private CPU staging | Deploy web, API and private Redis using the Neon CPU override. Review the exact staging target and four pending migrations, take and verify the approved backup, apply the migration and grant workflow, then start the matching API image. | Private HTTPS/access control, database TLS and restricted runtime role, intake and billing off, no indexing, tested signup/assent/recovery, tenant isolation, uploads, logs and quotas. Full AI readiness will remain unavailable until the AI service is ready. |
| 5. Qualify the GPU runtime | Verify the host driver, NVIDIA Container Toolkit and the actual container's Python, Torch, CUDA and GPU kernels. Verify model sources and read-only mounts. Resolve the AI candidate's security findings and review the backports before accepting its runtime. | Exact driver/package/image identities, successful real GPU kernel tests, model hashes and acceptable security scan results for the image used in acceptance. |
| 6. Establish Standard quality | Run one eligible Standard try-on, then the direct/SDK paired cases and the rights-cleared 50-case matrix. Review image quality, latency and publication rejection behavior. | Per-case scores, warnings, failures, timings, output hashes and named visual review. Every displayed image must independently meet the existing 0.95 publish threshold and visual checks. |
| 7. Measure concurrency | Measure the existing admission and worker behavior first. Test three tenants, then implement and qualify a separate four-request candidate. Test the browser SDK path, fairness, isolation, memory and cleanup. | Evidence of actual GPU execution, rather than four accepted HTTP requests. Require four independently passing outputs and all tenant-denial checks, followed by the planned 100 groups / 400-request soak. |
| 8. Rehearse failures and recovery | Test queue saturation, worker restart, dependency loss, timeout races, emergency intake disable, retention after failures, credential revocation and alert delivery. Rehearse UPS shutdown, loss of internet and recovery from encrypted off-host backups. | Reconciled jobs and reservations, no tenant disclosure, verified cleanup, delivered and acknowledged alerts, and measured recovery time/data loss. Use bounded drills with synthetic data. |
| 9. Accept external access | Configure the reviewed HTTPS edge and required Shopify development-store callbacks. Run installation/catalog/storefront/uninstall acceptance, independent security testing and remediation, then the approved controlled pilot. | Security retest, commercial/model and legal approval, pilot exit evidence, and founder approval bound to the exact deployed artifacts. Public website and public try-on acceptance are separate decisions. |

## Hosting layout

Use the workstation for the following separated services.

| Service | Access and deployment boundary |
| --- | --- |
| Staging website and merchant API | Separate staging hostname and project, authenticated access, noindex, loopback origins behind the approved HTTPS edge. |
| Production website and merchant API | Separate production project and identities. Public HTTPS is enabled after the website release review. Generation endpoints remain controlled by the inference release gates. |
| GPU API and worker | Private network, authenticated service access and the reviewed mTLS path. Model files are read-only. Shopper spooling uses temporary memory-backed storage and the verified cleanup lifecycle. |
| Redis and other internal tools | Separate staging/production services, credentials and queues, reachable only through their approved private paths. |
| Database and object storage | Continue with the approved Neon and S3 architecture, with separate environment targets and roles. Provision the workstation's own short-lived storage identity and prove its scope. |
| Administration, metrics and recovery | Management network/VPN and restricted operators. Verify access revocation and recovery independently of the public website. |

Measure website responsiveness during GPU load, including CPU, RAM, disk I/O,
network and container restarts. Set resource budgets from these measurements.
Separate projects on one host still share its power, disks, internet and kernel.
Off-host recovery and an outage response remain required.

For public-facing staging, initially keep access restricted to operators,
reviewers and approved testers. Confirm ISP routing/CGNAT, upload capacity,
TLS, edge protection and hostname ownership before selecting the ingress path.
External provider callbacks need their reviewed HTTPS routes and signature
checks. Authentication and noindex serve different purposes.

## Current holds to carry into arrival

- The last scanned Blackwell review image reported 10 high and 2 critical
  finding rows. The two critical rows concern one Certifi advisory in two
  installed copies. Its Python inventory audit reported 23 advisory matches in
  10 packages. Resolve applicability and remediation for the exact next image,
  then rescan it. These existing review images are engineering inputs.
- Both security backports passed installed CPU tests. The newer candidate's
  Standard CatVTON imports pass after updating PEFT to support Transformers 5.
  Actual GPU output quality and performance remain unverified. A read-only
  rembg test required an ephemeral Numba cache. Verify that runtime setting
  because an import failure can select the image-processing fallback.
- Source contains 16 migrations. The last hosted observation was 12 applied.
  Recheck the target and exact four pending SQL files on arrival, including
  `20261105090000_billing_event_digest_and_period_start`. The disposable
  12-to-16 migration and restore rehearsal passed.
- Current Standard settings use one candidate, 22 steps, guidance 2.5,
  768 x 1024 inference and the existing final PNG output pipeline. Adaptive
  batching is off and the batch maximum is three. Four simultaneous requests
  need an isolated implementation and qualification before that capacity is
  offered. Measure four distinct tenants first and retain the existing
  per-tenant admission policy while qualifying global capacity.
- CatVTON commercial permission and qualified legal sign-off remain open.
  Confirm that the exact model and input permissions cover each test purpose.
  Merchant or shopper pilot access needs its own clearance.
- Razorpay remains deferred pending the owner's documents. Invoice delivery,
  private Sheets reporting, billing-retention policy, independent assessment
  and final release approval retain their separate acceptance work.

## GPU acceptance measurements

Follow [the existing GPU test plan](task18/gpu-test-plan.md). Keep the current
0.95 quality threshold, visual publish checks and safety behavior throughout
qualification. A failed or missing output fails its required concurrency group.

Record cold and warm latency, queue time, execution time, end-to-end p50/p95/p99,
peak VRAM, GPU errors, restarts and all rejected or uncertain outcomes. The
existing plan targets warm end-to-end p95 at or below 12 seconds and at least
20 percent VRAM headroom. These are acceptance targets to measure.

Verify that both paths can record the input hashes, seed where supported,
settings, model/profile identity and worker batch information needed for a
valid comparison. Record missing instrumentation before claiming parity.
Run named human review for garment texture/colour/print, coverage, anatomy,
identity preservation and naturalness as well as automated scoring.

## Evidence and ownership

Keep a private dated evidence folder for each phase. Record the exact source
commit, container digest, redacted configuration identity, fixture hashes,
commands, raw outcomes, failures, review decisions and responsible operator.
Use restricted temporary storage for any authorised visual-review images with
an explicit deletion plan.

The owner handles physical receipt, account terms, recovery-key custody and
company approval. Engineering prepares deployment and testing evidence. The
vendor resolves hardware faults. Qualified security/legal reviewers and an
independent assessor supply their own acceptance decisions.

The first working session after delivery starts with hardware/OS identification,
private operator access and source verification. Then proceed through the table.

Useful repository entry points include [workstation preflight](../../deploy/workstation/preflight.sh),
[container resource budgets and acceptance](resource-budgets.md),
[staging deployment](../../deploy/staging/README.md),
[Neon CPU override](../../deploy/staging/docker-compose.neon-cpu.yml),
[source and secret transfer](task18/source-and-secret-transfer.md),
[operations and recovery](../../deploy/launch-support-playbook.md),
and [the original release record](../releases/standard-catvton-rc1.md).

Current vendor references include the [NVIDIA Container Toolkit guide](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)
and [Docker firewall guidance](https://docs.docker.com/engine/network/packet-filtering-firewalls/).
Docker's published-port routing requires its own verification alongside UFW.
