# Task 14 — Legal and model rights, 27 October 2026

**Updated 21 November 2026.** The owner confirmed that DrapixAI holds written
commercial rights for the current CatVTON code and checkpoints. The release
review still needs the private agreement reference and its scope match.
The October inventory below records the engineering evidence available at the
time. [Current permission record](compliance/2026-10-28-commercial-permission-status.md)

## Findings requiring decisions

| Priority | Finding | Required action / accountable owner |
| --- | --- | --- |
| Release review | The public CatVTON code and model card identify CC BY-NC-SA 4.0. The owner confirms that DrapixAI holds separate written commercial rights. | Match the grant to the modified code, selected checkpoint and intended hosted pilot. Record any conditions relevant to the delivery channels being approved. |
| High | Supporting models, base/VAE, copied vendor code and downloaded weights have different provenance/licence questions. | Review each entry in the artifact register. A permissive library licence does not automatically clear a checkpoint, training data, trademark or another project's materials. Do not replace/degrade Standard as a workaround. |
| High | Intended worldwide, all-ages use exceeds the scope of the implemented generic consent controls. | Privacy/IP counsel must approve markets, merchant/processor roles, child/guardian and disability/guardian handling, lawful grounds, retention, transfers and contracts. Owner's no-age-restriction preference is preserved; no new restriction or identity-document collection was introduced. |
| High | Published policies and technical controls are not signed legal/commercial approval. | Approve exact policy/assent versions, DPA, subprocessors, cancellation/refunds subject to mandatory rights, tax/invoicing and grievance responsibility. Support remains support@drapixai.com. |
| High | Image/logo ownership and person/garment permissions are not established by an owner statement or file hashes. | Record source, creator/rightsholder, grant, publicity/model release where needed, intended uses and restrictions for each asset and pilot/test input. No public demo or commercial benchmark clearance claimed. |

The CatVTON finding is verified from the
[pinned code licence](https://raw.githubusercontent.com/Zheng-Chong/CatVTON/7818397f25613beedb3d861a34769f607cfcf3b1/LICENSE)
and [pinned model card](https://huggingface.co/zhengchong/CatVTON/blob/2969fcf85fe62f2036605716f0b56f0b81d01d79/README.md).
Registration/DPIIT recognition is an owner-confirmed company fact; it does not
grant permission to third-party models or establish worldwide compliance.

## Prepared deliverables

- [Artifact rights register](compliance/task14-2026-10-27/artifact-rights-register.md):
  active versus unused local weights, exact sources, licence distinctions and
  unresolved evidence, including notices and demo assets.
- [Reviewer handoff and decisions](compliance/task14-2026-10-27/reviewer-handoff.md):
  policy versions, updated vendor facts, jurisdiction/guardian questions,
  commercial decisions and the evidence needed for a real sign-off.
- [Commercial-permission request draft](compliance/task14-2026-10-27/commercial-permission-request-draft.md):
  an unsent scope request for the founder/counsel. No rightsholder or lawyer has
  been contacted and no terms have been accepted.
- [Scoped evidence collector](compliance/task14-2026-10-27/collect-evidence.mjs):
  hashes files without loading models, executing checkpoints, reading secrets,
  traversing customer uploads or making network requests.

## Verification and limits

The collector hashed **8 local model files** and **13 public image/icon files**.
Seven CatVTON files match the SHA-256 values claimed in their local Hugging Face
download metadata at the pinned revision. That is consistency evidence, not
independent origin authentication or a rights grant. The conditional U2Net cache
was hashed separately. The intended base/VAE provisioning folders and
models/model-lock.json were absent at those specific locations; this is not an
exhaustive search of the PC or proof of a complete GPU deployment.

Ignored raw inventory: `runtime/launch-evidence/task14-20261027/inventory.json`,
SHA-256 `c4cd86f5f0228ee358946359b85868f3aaf8aa54028e476bbf14d7d1b61dd0e6`.
The checkout is the pinned CatVTON code revision, and reverse-check recognizes
the existing tracked production patch. No patch was applied/removed. All **81
tracked AI files**, Standard profile and original **22 release-evidence
definitions** match the preceding verified state. Existing modified/dirty work
was preserved. No app, policy wording, age rule, payment rule or live provider
configuration changed in this task.

Official DPDP commencement/Rules texts were rechecked; commencement remains
phased in the examined notifications. MeitY's current index also lists an
October 2026 Removal of Difficulties Order. The order's operative text and
corrigenda need retrieval/reconciliation by counsel; no conclusion about their
effect is substituted from third-party summaries. See the reviewer handoff.

Task 14 cannot close through policy pages or an AI-generated approval. The
existing `legal-privacy-approval` gate requires a qualified reviewer and a
redacted signed artifact tied to the actual final release commit. No such
artifact was fabricated or recorded. Public launch and model-based business
pilot clearance remain open while rights and legal blockers are unresolved.
