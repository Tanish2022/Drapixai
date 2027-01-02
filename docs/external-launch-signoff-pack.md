# DrapixAI external launch review

**Decision pending.** Please review the section assigned to you. Return a signed decision, any conditions, and a reference to the supporting evidence. Leave unanswered items open. This checklist does not authorize public access, live billing or inference.

**P0 Gate 21 — Pending.** The staging checks below document technical results. The [legal and privacy approval](india-legal-launch-readiness.md#evidence-required-to-close-p0-gate-21) still requires a qualified reviewer’s signed assessment of the exact release commit.

- **Release commit (40 characters)** ____________________
- **Reviewer, organization and role** ____________________
- **Review date and scope** ____________________
- **Decision** ☐ Approved for stated scope  ☐ Changes required  ☐ Unable to verify
- **Findings, responsible owner, due date and evidence reference** ____________________

## Release status · Hold

The [Launch readiness run for `22e4bca`](https://github.com/Tanish2022/Drapixai/actions/runs/53298008741) passed all five active CI jobs (Application, Secret scan, AI contracts, Offline ZAP and Container scan). The checkpoint job was skipped. The two earlier CI blockers are resolved for that revision.

- **Pillow.** [`2e58a71`](https://github.com/Tanish2022/Drapixai/commit/2e58a7186b17477e3d21a8fe84732b883e85f4ce) pinned Pillow 13.1.0 for `GHSA-rr9w-vmjp-9cg9`. The AI dependency audit passed on `22e4bca`.
- **API and web.** [`22e4bca`](https://github.com/Tanish2022/Drapixai/commit/22e4bca42118b0ea6b1729c39856321a3c3fd9dd) moved both runtimes to Ubuntu 24.04 LTS with `libc6 2.39-0ubuntu8.14` for `CVE-2026-146838` and OpenSSL `3.0.13-0ubuntu3.18`. Both image scans found zero HIGH or CRITICAL vulnerabilities.
- [ ] **Production image approval remains pending.** Verify the installed Pillow version in the standalone AI image. Check its approved base digest, profile and revision. Retain scans of the exact API, web and AI release images and obtain independent review. Recheck all [release evidence gates](../deploy/launch-gates.json) for the final clean commit. CI results do not transfer approvals or authorize launch.

## Company and contact

**DRAPIXAI SOFTWARE SOLUTIONS LLP** · LLPIN **ADA-5756**

A-104, Avadh Highland, S.P. Ring Road, Bhadaj, Ahmedabad, Gujarat 380060, India

**Tanish Patel — Designated Partner & Grievance Officer** · support@drapixai.com · +91 63510 79022

These are the [published company details](../apps/web/app/lib/business-details.ts) and [grievance contact](../apps/web/app/components/GrievanceContact.tsx). Verify them against the registration documents before signing.

## 1. Indian legal counsel

- [ ] **Merchant DPA review — Pending.** Review the merchant agreement and data processing agreement (DPA). Map who decides each use of shopper photos and who processes them. Cover instructions, confidentiality, security, subprocessors, requests, incidents, deletion or return, audit rights and liability.
- [ ] Reconcile the privacy notice, consent before upload, age and guardian controls, photo deletion, legal holds, terms, cancellation and refund policy with the deployed service. Confirm applicable DPDP commencement dates and launch markets.
- [ ] **SGI review — Pending.** Review the 2026 IT Rules on synthetically generated information (SGI). The SDK labels PNG and WebP exports “AI-Generated Virtual Try-On” and embeds XMP provenance. Verify label visibility, identifier and metadata durability across previews, downloads, sharing and direct APIs. Test what happens when platforms re-encode images.
- [ ] Confirm which complaint and order deadlines apply. Review the [escalation procedure](security-operations-runbook.md#india-complaints-and-urgent-orders) for the 2-hour, 3-hour, 36-hour and 7-day cases and quarterly policy reminders.
- [ ] **Neon Singapore transfer review — Pending.** Retain Neon Singapore as the planned PostgreSQL region. The Amazon RDS Mumbai migration and VPN are deferred. Obtain counsel’s written assessment of data flows, contracts, subprocessors, support access, backups, retention and transfer safeguards before production transfers.

| Provider | Scope in the [subprocessor register](../apps/web/app/privacy/page.tsx) |
| --- | --- |
| Oracle Cloud Infrastructure | Staging web and API hosting in Mumbai, India |
| AWS S3 and KMS | AWS Mumbai (`ap-south-1`) is used only for S3 storage and KMS key management. Merchant asset storage is planned there. |
| Neon PostgreSQL | Singapore (`ap-southeast-1`) remains the planned region. Staging covers account, store, consent, usage, billing and audit data. Production transfer approval is pending. |
| Google OAuth and Shopify | Optional sign-in and merchant integration respectively. International processing needs review. |
| Razorpay | India, hosted checkout and payment processing. Staging uses test mode. |
| Resend and Zoho Mail | Transactional messages and support correspondence respectively. Locations remain under review. |

Return the signed DPA review, approved policy versions and provider assessment for P0 Gate 21.

## 2. Chartered accountant (CA)

**GST, SAC and LUT review — Pending.**

- [ ] Confirm GST registration and treatment, service classification (SAC), place of supply, tax presentation and sample invoices for subscriptions and API usage. Reconcile refunds and credit notes against the ledger.
- [ ] For USD receipts, confirm when a sale qualifies as an export of services and which currency conversion, invoice and remittance records to keep. State whether an Importer Exporter Code (IEC) or Letter of Undertaking (LUT) applies, with the basis, filing status and renewal dates where relevant.

Return a written tax position and reviewed INR and USD invoice examples. No tax rate, classification or export exemption is assumed.

## 3. Security owner and CERT-In point of contact

### Verified staging operations

The staging operations team reported the following results after the Oracle Mumbai migration.

| Control | Verification result |
| --- | --- |
| Oracle Mumbai Always Free footprint | The backend and frontend each use one A1.Flex VM with 1 OCPU, 6 GB RAM and a 50 GB boot volume. The micro VM adds 50 GB of storage. Total allocation is **150 of 200 GB**. |
| CERT-In clock synchronization | **Technically verified on staging.** Both the backend and frontend synchronized to NPL Stratum 1 at `time.nplindia.org`. Each VM’s absolute clock offset was **under 1 ms** at verification. |
| Metadata-only ICT log archive | Both VMs ship compressed logs hourly to Mumbai under `ict-logs/api/` and `ict-logs/web/`. The archive uses SSE-KMS pinned to the designated key and 365-day Object Lock in Governance mode. The restored data matched the original SHA-256 digest. The **January 2027 CERT-In monthly retrieval certificate** records successful retrieval and integrity checks for three Mumbai samples (840 records). **The strict zero-identifier check failed.** All 839 access records contained a nonpublic client address and a request identifier. The clock record contained a nonpublic source address. |
| Isolated staging audit chain and MFA | The 1 January 2027 UTC staging report (`Jan1-Resume-20270101T1407Z`, deployed API `c66d90a`) verified **863/863 audit rows** against the checkpoint with zero broken links or malformed rows. **8/8 MFA records** were readable and aligned. Neon staging used **0.02 of 0.500 CU-hours** for this exercise and returned to idle. These results cover only the isolated history. Original staging row 463 and the audit-chain release gate remain open. |

### Pending filings and follow-up

- [ ] **CERT-In point of contact (POC) filing — Pending.** Name a primary and deputy with 24-hour coverage. Submit Annexure II particulars to info@cert-in.org.in. Retain the filing receipt and verify reachability. The public grievance designation does not confirm this filing.
- [ ] Rehearse reporting an Annexure I incident, including an AI/ML incident, to incident@cert-in.org.in within **6 hours** of notice or discovery. Record the first alert, initial report, acknowledgement and follow-up.
- [ ] **Ongoing monitoring — Pending.** Record time sources and offsets daily and after boot. Test drift and loss-of-sync alerts on both VMs.
- [ ] Demonstrate continuous coverage of the rolling **180-day** ICT log requirement in Mumbai. Keep redacted evidence of restricted access, ingestion gap alerts and monthly retrieval tests. The January sample leaves continuous coverage and the technical-identifier review open. Record the minimization decision and retest the next export.

Return the filing receipt reference, drill results and control evidence described in the [CERT-In procedure](security-operations-runbook.md#cert-in-incident-response).

## 4. Model rights and independent quality review

- [ ] **CURVTON-205K and BFL commercial clearance — Pending.** Obtain separate written rights decisions. Keep CURVTON-205K out of commercial qualification, training and publication. Trace training and evaluation inputs to the exact checkpoints. Have counsel verify dataset licences, derivative model rights, person and garment releases, commercial inference and publication rights separately. Resolve any gaps before use.
- [ ] Review each model, checkpoint, supporting artifact and demo asset against the [rights register](compliance/task14-2026-10-27/artifact-rights-register.md). Keep licences and identifiable review material private.
- [ ] **300-render unseen qualification — Pending.** Assemble **150 unseen, rights-cleared pairs**. Use 50 distinct pairs per family and the same pairs for both qualities within that family. Record every attempt, including failures, against the release commit, package digest and named human reviewer.

| Family | Standard | HD |
| --- | --- | --- |
| Tops | ☐ ___ / 50 | ☐ ___ / 50 |
| Bottoms | ☐ ___ / 50 | ☐ ___ / 50 |
| One-pieces | ☐ ___ / 50 | ☐ ___ / 50 |

- [ ] Review all **300 renders** for garment fidelity, wearer anatomy, hems, background and artifacts. Require at least **45 approvals per 50** per qualifying cell and **zero unsafe outputs**. Record case and result hashes and whether each output was shown. Keep failed combinations closed.
- [ ] Separately verify direct and SDK parity, three-tenant isolation and capacity, at least 398/400 technical completions, a 48-hour load test and route speed evidence. See the [quality checks](../scripts/lib/launch-quality.mjs) and [launch gates](../deploy/launch-gates.json).

### Private workstation checks

**Historical 450 W soak.** The RTX PRO 6000 completed 100 uninterrupted requests (50 Standard and 50 HD) in 542.51 seconds, averaging **11.06 try-ons/min**. Temperature peaked at 75°C and plateaued at a median of **73°C in every 10-request group during the second half**. All 100 outputs passed safety checks, with **0 differing pixels** against references, **0 MiB VRAM growth** and zero routing errors. The private report covers one repeated demo across three tenant IDs.

**RTX PRO 6000 · 600 W private benchmark.** The 30 timed requests (15 Standard and 15 HD) took 130.12 seconds, averaging **13.83 try-ons/min** or **830/hr projected**. Estimated GPU energy use was **0.713 Wh/try-on**. Peak temperature was **86°C**. All 30 decoded images matched the 450 W references with **0 differing pixels**. The run recorded **0 MiB VRAM growth** and **zero thermal throttling**. The software power cap was active in 96.3% of samples.

**600 W lock and thermal guard.** On 1 January 2027 UTC, a separate configuration check confirmed an enforced **600 W** limit with persistence on. Both `drapixai-gpu-power.service` and `drapixai-step3-thermal-guard.service` were active and enabled. The guard polls every 5 seconds and trips at **90°C sustained for 15 seconds**. Its synthetic self-test passed 12/12 cases and all five container identity checks.

- [ ] **Qualification temperature retest — Pending.** The [600 W qualification limits](../scripts/step3/README.md#600-w-qualification-limits) require startup below 70°C. The 86°C benchmark peak is in range. The worker aborts at 88°C and stops immediately on any reading of 90°C or higher, independently of the host timer. Verify the updated worker and fault monitoring on the target hardware before qualification. The 300-render review and 48-hour load test remain open.

**Deployment isolation.** The dedicated `drapixai` account (`1001:1001`) uses standalone read-only packages in `/srv/drapixai/releases`, an independent runner in `/srv/drapixai/runner` and a 250 GiB LUKS2 volume at `/srv/drapixai/step3/`. The launcher must set `--user 1001:1001`. Offline checks verified **51/51 SHA-256 digests** and found no dependency on the training or administrator accounts. The private v1 recipe archive was saved (approximately **343 KB**, 343,728 bytes). All **59/59** Python files passed `py_compile`.

## Return and release control

Send only the relevant section and redacted supporting material through an approved private channel. Keep signed originals, licences, receipts and personal data outside Git. The release owner must verify all decisions against the same clean commit and record evidence separately. Recheck approvals whenever the release changes.
