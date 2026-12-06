# Source preservation and separate credential handover

Prepared 29 October 2026. Nothing in this worksheet exports secrets or grants
remote access. The private source snapshot is a recovery aid, not a runnable or
approved release. The laptop checkout remains the source of truth until restore
has been reconciled and verified on the new host.

## What the snapshot preserves

Git-listed application/configuration/documentation files, including reviewed
uncommitted and untracked source under the explicitly inventoried source roots.
The manifest records hashes/size, base commit, branch, index entries and status,
plus tracked deletions and excluded paths. No Git hook, dependency installer,
build script, setup batch file or migrated instruction was run by preservation.
File bytes are preserved, rather than normalized or regenerated.

Excluded: `.git`, agent/account configuration, real env files, private keys and
credential stores, private deployment folders, node_modules/builds/virtualenvs,
model weights/caches, uploads/outputs/garments, database volumes/dumps, runtime
evidence and unknown paths outside the source allowlist. Example env files are
source only, not working configuration. The manifest is the definitive included/
excluded list; do not call this a complete disk or Git-history backup.

## Restore sequence — not executed

1. Keep the original laptop and a verified independent encrypted backup until
   target acceptance and rollback/restore drills pass. A second SSD inside the
   same chassis and a ZIP on the same laptop are not independent backups.
2. Establish owner-approved authenticated private transfer, such as SSH over the
   approved VPN, to the verified workstation. Verify its host fingerprint through
   a trusted separate channel. Keep server/app data and secrets out of public
   links, temporary public tunnels, chat messages and ordinary email.
3. Verify the archive digest against the trusted retained receipt before opening.
   Inspect members: no absolute, traversal, duplicate/case-colliding or link
   entries. Extract only into a **new empty recovery directory**. Verify every
   included path/byte hash; preserve manifest/index/deletion metadata separately.
   Do not unpack over an existing checkout or apply a deletion list automatically.
4. Obtain the same repository/base through the normal authenticated Git workflow
   into a separate clean checkout. Review source diffs/untracked files and the
   deletion/index manifest. Reconcile intended changes without `git add -A`,
   `git reset --hard`, `git clean`, blind whole-tree copies or force pushes.
   Staged index blobs and Git object history are not in this ZIP; staged intent
   requires review/recreation, not an assumption of byte-for-byte Git-state restore.
5. Preserve archive bytes as the Windows recovery record. Let the reviewed Git
   workflow and `.gitattributes` normalize Linux text on a separate candidate;
   verify shell/Python/YAML LF handling and executable modes. Do not run bulk
   newline conversion over weights, images, binaries, secret files or evidence.
   New Linux bytes require new commit/hash records and relevant tests.
6. Reinstall dependencies from reviewed lockfiles/runtime/image records in the
   new environment. Do not copy Windows node_modules, venvs or Docker volumes.
   Installed Neon skills may be reinstalled/reviewed separately; no provider
   credential or `.agents` state is transferred by this bundle.
7. Preserve necessary historical release evidence separately in approved encrypted
   company storage after review/redaction and hash validation. Do not bulk-copy
   the entire runtime directory: it can contain media, dumps and test credentials.
   Models require their separate provenance/rights/hash manifest and controlled
   local materialization, not a copy of the whole user Hugging Face cache.
8. Review and scan the candidate, commit only intended non-secret work, rebuild
   and test exact artifacts, then compare restored source and required assets.
   Record what remains excluded/unavailable before approving any deployment.

## Credential map — locations, not secret values

| Current item | Safe new-host treatment |
| --- | --- |
| `.env`, `apps/api/.env`, `apps/web/.env.local`, `runtime/local-stack.env` | Local settings, not portable production configuration. Create isolated Linux staging files from reviewed examples; inject only validated required values privately. |
| `%LOCALAPPDATA%/DrapixAI/secrets/cpu-staging-email/smtp.credential.xml` | Windows user DPAPI encrypted staging SMTP credential. Provision the approved equivalent on Linux from the owner's password manager/secret service, without printing or copying plaintext through chat. |
| `%LOCALAPPDATA%/DrapixAI/secrets/production-email/smtp.credential.xml` | Separate replacement production SMTP credential; cutover/old-key retirement remain coordinated work. Do not merge it into staging. |
| `%LOCALAPPDATA%/DrapixAI/secrets/cpu-staging-database/{migration,runtime}.credential.xml` | Separate migration owner/runtime-role credentials. Provision only the required role on Linux with verified staging database/TLS identity; keep production separate. |
| Windows certificate store/CNG staging AWS identity | Non-exportable private key. Do not copy public certificates and assume authentication will work. Approve a new least-privilege Linux short-lived identity and public certificate registration/trust separately. No long-lived IAM user key workaround. |
| Browser sessions, MFA/recovery codes, SSH keys and Codex auth | Owner signs in/enrolls privately as necessary. Do not copy browser profiles, whole `.codex`/`.aws`/`.ssh` folders or recovery secrets into the source snapshot. |
| GPU service/mTLS/Redis/secrets files | Provision distinct staging Linux identities and private mounts with tested ownership. CA private keys stay with their issuer; container access must match UID/GID 65532 as documented. |

This location map is derived from scripts/prior records; no credential store was
decrypted or re-authenticated during Task 18. Provisioning and testing belong to
the approved connection/cutover session. Keep history keys active only for the
documented cutover/recovery need, then revoke through the coordinated owner-
approved rotation after verifying consumers. Do not bulk-reset provider secrets.

See [Task 1](../../account-security-task1-2026-10-21.md),
[Neon](../../neon-staging-task4-2026-10-23.md),
[SMTP rotation](../../email-credential-rotation-2026-10-23.md),
[AWS identity](../../aws-staging-runtime-identity-2026-10-24.md) and
[Linux mount permissions](../../staging-secret-file-installation-gap-2026-10-19.md).
