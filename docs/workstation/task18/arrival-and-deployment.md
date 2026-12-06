# Arrival, private access and deployment order

6 November update. Begin with [the current arrival plan](../arrival-plan-2026-11-08.md).
It supersedes the migration counts and startup caveats in this historical
worksheet and adds the current private-to-public hosting sequence.

**Checklist, not an installation script or authority to expose a service.**
29 October 2026. Values, accounts, timings and owners not yet verified stay
pending. No commands here have been executed against the workstation.

## 1. Accept the actual hardware and recovery design

Use the [ordered configuration](../../ordered-workstation.md): Threadripper PRO
9975WX, WRX90E-SAGE SE, eight 32GB ECC modules, RTX PRO 6000 Blackwell 96GB,
2TB/8TB NVMe, cooling/PSU/UPS and Ubuntu 22.04 LTS order. Confirm actual editions,
part numbers, invoice/warranty/DOA dates, firmware, detected RAM/ECC, GPU identity,
SSD health/capacity, cooling/power cabling and vendor test records. Keep serials,
network addresses and support documents in restricted company storage.

Record idle and vendor-approved sustained CPU/GPU/RAM/storage temperatures,
throttling/ECC/Xid/SMART errors and measured UPS runtime/graceful shutdown with
synthetic work. Agree thermal/health pass conditions with the vendor. Do not
infer watts/runtime from the UPS VA rating or run destructive disk benchmarks.
Approve intended disk layout, encryption/recovery-key custody, quotas and
independent off-host encrypted backup before any partition/format/reinstall.
Do not blindly turn the ordered 2TB/8TB allocation proposal into a disk command.

## 2. Establish secure Linux and operator access

Update the supported OS/firmware through reviewed vendor channels. Create named
least-privilege operator accounts, restrict administration/BMC to the management
network/VPN, time synchronization, logging, patch/reboot responsibility and
recovery-console access. Review container-engine privilege (Docker access is
security-sensitive); do not give every account unrestricted Docker/root access.

Select/approve the private VPN and verify account/MFA/device access, revocation
and routing. Do not publish SSH, BMC, PostgreSQL, Redis, Docker socket, GPU API
or Codex app-server directly to the internet. Establish SSH key access and verify
the host fingerprint independently. Test a second working session and recovery
path before disabling fallback access or reloading firewall/SSH settings. Check
`sshd -t` before reload; don't lock out the only administrator.

Proposed SSH alias template for later owner-controlled configuration:

```sshconfig
Host drapixai-workstation
    HostName REPLACE_WITH_VERIFIED_PRIVATE_HOST
    User REPLACE_WITH_APPROVED_LINUX_USER
    IdentityFile REPLACE_WITH_OWNER_CONTROLLED_PRIVATE_KEY_PATH
    IdentitiesOnly yes
    ForwardAgent no
    StrictHostKeyChecking yes
```

This template is not installed. No SSH keys were generated/copied, authorized_keys
edited or network permissions granted. First trust establishment and key entry
must use the owner's verified process; never set StrictHostKeyChecking=no.

## 3. Connect this control screen to the remote project

Official OpenAI documentation describes adding a concrete SSH alias, verifying
SSH, installing/authenticating Codex on the remote host and selecting its project
in Settings > Connections. Confirm this feature in the installed app/account.
The remote CLI must be available in the login shell PATH. The owner completes
sign-in privately. An SSH success does not itself migrate files or provider
sessions. Do not copy a laptop authentication cache to simulate enrollment.

After connecting, save the same repository/subdirectory as a remote project.
Supported chat handoff requires that matching saved project. It can transfer
chat/Git state through the app, but ignored secrets/models/data still need their
separate workflows. Preserve the snapshot and read back source hashes regardless.
No chat handoff was executed here, and this calling chat cannot move itself
through the tool. If that workflow is unavailable, use the approved CLI on the
host with [the operator handover](operator-handover.md), not an assumed automatic
copy of all conversation or tools.

Sources: [OpenAI remote setup/handoff](https://learn.chatgpt.com/docs/remote-connections)
and [Codex CLI](https://learn.chatgpt.com/docs/codex/cli), checked 29 October.
No reinstall or model/account change is proposed merely to migrate the project.

## 4. Restore reviewed source; provision identities and artifacts

Follow [source/credential handover](source-and-secret-transfer.md). Create a
reviewed clean candidate and build/scan exact API/web/AI images. Do not deploy the
dirty snapshot, use floating latest tags or promote the security candidate based
on a successful image build alone. Preserve the Standard profile and model pins.

NVIDIA's instructions require the supported driver/container engine/toolkit
combination. Record exact driver, Container Toolkit, CUDA runtime, PyTorch,
torchvision and relevant library versions from the actual image. Existing
preflight requires a driver major >=570, but that check is only a floor; choose
the branch required for the delivered GPU and exact image after current official
support/security review. Never treat `nvidia-smi`'s CUDA field as proof of the
application's installed runtime or kernel compatibility.

Do not paste curl|shell, apt upgrade, firmware-flash or arbitrary latest pip
commands into the host unreviewed. Review official install steps in the actual
maintenance window and retain package/image provenance. The image currently
targets pinned PyTorch 2.11.0/CUDA 12.8 bases; the reviewed security candidate is
separate. xFormers is intentionally disabled in the RTX requirements; do not
enable it as an installation shortcut.

## 5. Resolve CPU staging before GPU intake

Use [on-site staging](../../on-site-staging-plan.md) and the
[staging topology](../../../deploy/staging/README.md), with these current caveats:

- Keep `DRAPIXAI_TRYON_INTAKE_ENABLED=0` and `DRAPIXAI_PUBLIC_INDEXING=0` initially.
  The staging web Compose override must stay private/noindex. Authenticate all
  staging paths; noindex is not access control. A CPU-only status is partial.
- Reconcile existing Neon with the Compose local-PostgreSQL service before
  starting it. Preserve Neon data; no production dump/import or duplicate DB is
  authorized. Review pending 13th Shopify-token migration and explicit runtime
  grant using the isolated preflight, not a blind full migration command.
- Use the existing managed staging S3 bucket and separately approved Linux
  short-lived identity; do not run bucket-creation examples against the existing
  resources. Verify prefix/version rights, TLS and production denials for the
  actual Linux identity. Windows identity proof does not carry over.
- Provision valid SMTP, database, Redis, signing, service and mTLS secrets with
  distinct runtime/migration roles and Linux file access. Review
  `prepare-secret-permissions.py` for actual files/UID 65532 before running it.
- The legacy first-deployment README has Stripe setup steps. Owner has no Stripe
  account and deferred Razorpay onboarding for documents. Do not create Stripe
  accounts/test products or fake working billing credentials to satisfy startup.
  Resolve the current billing-disabled/test-mode startup contract explicitly.
- Reconcile proposed Shopify staging callback hostnames with the actual approved
  HTTPS topology. No domain/DNS/tunnel/app release/install is authorized here.
- Sharing one workstation does not waive staging/production isolation, network
  segmentation or API-to-GPU mTLS. Resolve a same-host topology with reviewers;
  don't weaken the existing policy to make localhost checks pass.

Then run actual CPU auth/tenant/access/retention/log/backup/pause/alert drills on
synthetic data. Collect positive controls, denials and failure recovery. Complete
the remaining independent/security/privacy scope before any external pilot.

## 6. Qualify GPU in isolation, then consider intake

On the accepted host and clean release, review/run the existing workstation
preflight with the approved env file, exact commit and digest-pinned probe image.
It requires local models/model-lock and >=200GiB free at its checked filesystem.
If models or container storage are on another filesystem, verify those mount
capacities independently. Never bypass clean-checkout/model/image/space checks.

The preflight currently checks `nvidia-smi` inside the probe. Follow that with
real tensor/kernel and stock FASHN v1.5 model execution inside the approved
application container, with private networking and authorized inputs. Compare
baseline/candidate results; execute [the GPU plan](gpu-test-plan.md), visual and
retention reviews. A driver probe is not a GPU application pass.

Only then consider separately approved bounded private-pilot intake under
[Task 17](../../controlled-pilot-task17-2026-10-29.md). All public gates, qualified
approvals and the final founder decision remain separate.
