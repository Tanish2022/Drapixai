# Workstation activation plan — 15 November 2026

Owner-confirmed state: the workstation has arrived, runs Ubuntu 24.04.5, has
an accessible local terminal and shares the Windows control laptop's local
network. SSH was initially inactive and is now configured and verified as
recorded below. Hardware inventory beyond the console's reported OS, memory and
LAN address, and application deployment remain to be independently verified.

This is the current execution entry point. Retain the earlier
[arrival plan](arrival-plan-2026-11-08.md) for acceptance criteria, known
release holds and GPU qualification requirements.

## Owner-guided inventory — 19 November 2026

- CPU: AMD Ryzen Threadripper PRO 9975WX, 32 cores / 64 threads, reported
  maximum 5.484 GHz; matches the ordered processor.
- RAM: `free -h` reports 251 GiB. DMI lists eight 32 GB DDR5 modules at
  5600 MT/s; all report `Synchronous Registered (Buffered)`, total width
  80 bits and data width 64 bits. This confirms ECC RDIMMs as required by the
  CPU and board. DMI shows three module BOM values (`9965866-014.A00G`,
  `9965866-002.A00G`, `9965791-064.A00G`); confirm the supplied mix against
  the vendor invoice/kit records. Firmware repeats `Locator: DIMM 0`, so the
  reported locator is not a reliable physical slot map. A memory stress/ECC
  health test remains outstanding.
- GPU: `nvidia-smi` detects NVIDIA RTX PRO 6000 Blackwell, currently driver
  580.196.07, CUDA 13.0 and 97,887 MiB VRAM. The prior 580.178.04 driver was
  upgraded on 19 November. DKMS successfully built modules for kernels
  `6.8.0-147-generic` and `6.8.0-149-generic`; Secure Boot is disabled. After
  reboot, `nvidia-smi` passed and showed the GPU idle at 29 C and 7 W. GPU
  compute stability under load and container access remain untested.
- Storage: Samsung 9100 PRO 2 TB NVMe (`nvme0n1`) contains EFI and an LVM PV;
  Ubuntu root is a 100 GB ext4 LV with 68 GB available. The VG reports 1.72 TB
  free. Samsung 9100 PRO 8 TB NVMe (`nvme1n1`) is ext4 mounted at `/data`,
  with 6.9 TB available. Both devices match the ordered capacities. No resize,
  repartition or format has been performed. On 19 November, `nvme-cli` SMART
  logs showed both drives at 0% used, 100% spare, no critical warnings, no media
  errors and no error-log entries (35 C / 31 C composite temperatures).
  Both report 13 power cycles, six unsafe shutdowns and only 2-3 power-on hours.
  Preserve these counters as the handover baseline and ask the vendor whether
  the unsafe shutdowns predate delivery. No NVMe self-test or backup restore
  check has been run.
- Network: SSH successfully reconnected after reboot at `192.168.1.7`. A prior
  boot showed only a USB `cdc_ether` virtual interface and no IPv4; a subsequent
  full reboot restored the address. Determine the active Intel 10 GbE port and
  verify stable link/DHCP before relying on unattended remote access.
- Local display: after the driver upgrade/reboot, kernel logs show AST/BMC
  `astdrmfb` on `fb0` as the primary console and NVIDIA DRM on `fb1`. The
  display manager is inactive, and the monitor is connected to RTX DisplayPort;
  the screen is black after warm reboot even though SSH and `nvidia-smi` work.
  Headless SSH administration remains available. Local DisplayPort console
  routing is unresolved; no VGA cable/display adapter was purchased or
  configured.

| Order | Work | Acceptance |
| --- | --- | --- |
| 1 | Establish local-network SSH | Verified host fingerprint, dedicated operator key, successful second login and sudo check, reviewed effective SSH configuration, restricted firewall and local-console recovery. |
| 2 | Inspect hardware and secure the host | Confirm actual GPU/VRAM, CPU/RAM, disks, Ubuntu/kernel, vendor tests, updates, time sync, encryption/recovery, UPS and management/BMC access. Verify reboot recovery. |
| 3 | Preserve and transfer the project | Verify the current Windows working tree and recovery copy, reconcile reviewed source on Linux, verify hashes, and provision fresh Linux credentials through the separate handover. |
| 4 | Deploy private CPU staging | Verify Docker/Compose, apply resource limits, review the current Neon target and migration/grant workflow, then test private HTTPS, auth, tenant isolation, email and operations with inference/billing/indexing disabled. |
| 5 | Qualify the GPU environment | Verify actual NVIDIA driver, container GPU access and kernels; remediate and rescan the exact AI image; verify model identity and rights, storage and cleanup. |
| 6 | Measure Standard quality and capacity | Run the existing quality matrix, SDK/direct parity, latency and concurrency tests with the preserved Standard settings and publication threshold. Inspect host RAM/CPU, website responsiveness and GPU VRAM together. |
| 7 | Rehearse operations and external acceptance | Complete backup/restore, outage/restart, retention and alert drills; then authorized Shopify, independent security and approved pilot acceptance. Resolve legal/model and company release holds before public operation. |

## SSH execution sequence

1. From the workstation's local console, obtain the intended non-root account,
   LAN address, current SSH service/socket status, firewall rules and existing
   listeners. Confirm the account can perform authorized administration. Avoid
   changing accounts, firewall defaults or vendor access before inspecting them.
2. Create a dedicated Ed25519 operator key on the control laptop, outside the
   repository and OneDrive, protected by an owner-entered passphrase. Preserve
   existing keys and configuration. Transfer only its public key to the
   intended Linux user's authorized_keys using the trusted console. Verify
   ownership and directory/file permissions; append without replacing existing
   authorized keys.
3. Configure the reviewed firewall access for the control laptop before enabling
   SSH. Review IPv4 and IPv6 exposure, existing broad rules, and router forwarding.
   Install Ubuntu's OpenSSH server if absent. Use local-network access initially;
   management from other networks requires a separately reviewed private path.
4. Display the server Ed25519 host-key fingerprint on its physical console and
   compare it with the laptop connection prompt before recording trust. Preserve
   existing known_hosts entries; investigate identity mismatches instead of
   bypassing host checking.
5. Verify a second independent connection using the intended key and Linux
   account, check sudo interactively, and keep the local console available.
   Then apply reviewed SSH hardening: prohibit root login and password/keyboard-
   interactive SSH authentication while keeping public-key authentication.
   Retain local password/sudo recovery. Inspect included configuration and Match
   blocks, validate with sshd -t and verify effective values with sshd -T for the
   actual connection before applying changes. Account for Ubuntu socket
   activation when checking listener behavior.
6. Retest key login after applying settings. Prove password/root login rejection,
   intended firewall scope, actual listener behavior and recovery. Establish a
   stable DHCP reservation and document key revocation/replacement. Verify
   reboot access during the subsequent host-maintenance phase.

## Verified SSH setup — 18 November 2026

- Host: `antpc`, Ubuntu 24.04.5 LTS, kernel `6.8.0-147-generic`, LAN IPv4
  `192.168.1.7`. Rebooted on 19 November; Ubuntu again showed this address and
  a fresh Windows key-based SSH connection succeeded. Confirm the address
  remains stable or add a router DHCP
  reservation before relying on a saved SSH host alias.
- Named admin: `drapixai`, in the `sudo` group. Its password was entered only
  at the workstation. Existing `antpc` account and local-console access remain.
- A dedicated passphrase-protected Ed25519 key was generated on the Windows
  control laptop at `%USERPROFILE%\.ssh\drapixai_workstation_ed25519`. Its
  public key is installed in `/home/drapixai/.ssh/authorized_keys`, owned by
  `drapixai:drapixai` with mode `600`; `.ssh` is mode `700`, home mode `750`.
- Ubuntu host-key fingerprint was compared at first connection and accepted.
  The successful new-account key login was repeated in separate sessions,
  including after the SSH configuration reload.
- Effective SSH settings: `PermitRootLogin no`, `PasswordAuthentication no`,
  `KbdInteractiveAuthentication no`, `PubkeyAuthentication yes`, and
  `AuthenticationMethods publickey`. `sshd -t` passed before reload.
  Password-only login and root key login each returned
  `Permission denied (publickey)`.
- UFW is active at boot with incoming denied, outgoing allowed, routed traffic
  disabled, and `22/tcp` allowed from `192.168.1.0/24`. SSH listens on port 22.
  Router forwarding and access paths from outside the LAN have not been tested.
- The public key was transferred via password-authenticated SCP over the local
  SSH transport, fingerprint-checked, then installed with owner/mode set. The
  Ubuntu account password and Windows key passphrase were not entered in chat.

SSH LAN access is accepted for the current setup. Keep the physical recovery
console available. Before remote management outside this LAN, establish the
approved VPN path, verify router and IPv6 filtering, and test recovery/reboot.

## Migration and resource boundaries

Follow [source and secret transfer](task18/source-and-secret-transfer.md).
Preserve uncommitted/untracked work; a Git clone alone does not preserve it.
Windows DPAPI/CNG credentials require their separate Linux provisioning flow.
Keep private keys, real env files, browser sessions and credentials outside the
source transfer and chat.

Use the [container budgets](resource-budgets.md) as initial ceilings and verify
them on this host with actual release images. The local bounded-container tests
passed on the laptop. Workstation enforcement, actual inference memory needs,
website behavior under GPU load and four-request capacity remain unverified.
CPU/RAM quotas do not partition GPU VRAM. Operate one inference environment at a
time until coexistence is qualified.

References: [Ubuntu OpenSSH server](https://ubuntu.com/server/docs/how-to/security/openssh-server/)
and [Ubuntu firewall](https://ubuntu.com/server/docs/how-to/security/firewalls/).
