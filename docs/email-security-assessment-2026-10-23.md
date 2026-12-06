# Email security assessment — 23 October 2026

Scope: DrapixAI's Zoho company mailboxes, all three verified Resend sending
subdomains, public mail-authentication DNS, and the local application's email
implementation/dependency. The initial provider review was read-only. No new message was
sent, inbox content exported, credential revealed/rotated, DNS or mail policy
changed during that initial review, paid service enabled or production release deployed.

Follow-up: the owner then authorized continuing the hardening work. Company-wide
Zoho MFA enforcement was enabled and verified after reload. A narrowly scoped
replacement sending key was privately created/installed by the owner. Its
Sending-access/mail.drapixai.com scope was verified in Resend and the installed
credential passed certificate-verified SMTP authentication with zero messages.
Application cutover is not complete and the historical key is preserved.
See [rotation and MFA change record](email-credential-rotation-2026-10-23.md).

Email cannot be guaranteed “hacker-proof.” Authentication records, MFA and TLS
reduce specific risks; they do not eliminate account theft, phishing, compromised
devices, malicious attachments or application authorization defects.

## Verified dependency finding and local remediation

Installed/locked Nodemailer **10.1.1** is affected by three vendor advisories:

- [GHSA-8c8m-p3m8-cjg8: nested-comment recipient confusion](https://github.com/nodemailer/nodemailer/security/advisories/GHSA-8c8m-p3m8-cjg8)
- [GHSA-m943-m63m-w62w: quoted/comment group recipient confusion](https://github.com/nodemailer/nodemailer/security/advisories/GHSA-m943-m63m-w62w)
- [GHSA-85x2-q946-cp5h: quoted angle-address recipient confusion](https://github.com/nodemailer/nodemailer/security/advisories/GHSA-85x2-q946-cp5h)

The vendor marks versions below **10.1.4** affected and **10.1.4** patched.
Local parsing with 10.1.1 reproduced all three wrong-recipient interpretations
using synthetic `.invalid` addresses. No SMTP connection or message was used.
The application already rejects these complex strings through its bare-recipient
guard, so this is a confirmed vulnerable dependency, not proof of a successful
attack against DrapixAI's signup or password-reset routes.

Updated only the existing mail dependency to pinned **10.1.4** in
`apps/api/package.json` and `apps/api/package-lock.json`, using the official npm
registry with lifecycle scripts/audit uploads disabled. The lockfile diff changes
only Nodemailer's version, tarball and integrity entries. No AI dependency changed.

Added `apps/api/scripts/email-parser-security-tests.cjs` with three vendor-case
regressions and a normal-recipient check; added the same malicious forms to the
actual sender's rejection checks in `apps/api/src/scripts/email-delivery-tests.ts`.
The `test:email-parser` command is included in `.github/workflows/launch-readiness.yml`.

Validation passed after the patch:

- All three real parser regressions and the normal-recipient case.
- All 14 delivery groups, including the actual sender's refusal of the malicious
  address forms, stable/redacted failure codes, receipt checks and send/log
  separation. Real Nodemailer refused a local server without TLS before AUTH,
  MAIL or DATA. No external recipient was used.
- API TypeScript. The unchanged nine template variants also passed in this audit.
- Full local launch suite, including 95/95 security-boundary, 21/21 password
  security cases and disposable-HTTP guard checks.
- Real Resend SMTP authentication through the existing encrypted credential:
  certificate verification enabled, `messagesSent: 0`. Five synthetic Windows
  DPAPI/ACL/profile-store checks also passed without accessing real key files.

This patch is local and uncommitted; hosted CI and a production artifact have
not been verified. This is not a full fresh audit of every application dependency.

## Current provider/DNS observations

| Area | Verified observation |
| --- | --- |
| Zoho accounts | Two active users: separate super-admin `admin@` and regular `feedback@` mailbox for Support/Sales aliases. Both individual TFA settings are on, marked as user preference. |
| Mandatory MFA | Initially off during audit; subsequently **enabled with owner authorization**, verified after a fresh reload. Existing factors were not reset. Fresh sign-in/recovery exercises remain open. |
| Forwarding | Both users' mailbox-level forwarding panels say no forwarding addresses are added. This does not inventory every personal filter, connected client or app password. |
| Zoho spam processing | Complete processing, system-level spam rejection on, unauthenticated-sender alerts, and post-delivery checks enabled. |
| Incoming authentication handling | DMARC failures move to quarantine; DNSBL failures permanently rejected. Separate SPF-hard/soft-failure and DKIM-failure actions are None. Do not blindly reject all independent SPF/DKIM failures: forwarding and legitimate mail can fail one while passing aligned DMARC. |
| Zoho impersonation rules | Cousin/look-alike-domain verification off. Display-name spoofing action None with no configured names. |
| Resend account/team | MFA enabled; one listed Admin; no authorized profile or team OAuth apps. Google sign-in is linked; its recovery/MFA challenge path was not tested. |
| Staging sending key | Sending access only, scoped to `mail.drapixai.com`. Value was not read from the dashboard; encrypted local credential authentication passed. |
| Replacement transactional key | `drapixai-transactional-mail-20261023`, ID `a28242c6-ba11-41f8-b30b-bdfaccec623c`: Sending access only for `mail.drapixai.com`, zero sending uses at review. Owner confirmed private installation; installed credential passed TLS-verified SMTP authentication without sending. App cutover remains open. |
| Historical sending key | `drapixai-production-smtp` is Sending access for **All domains**, created about seven months ago. It remains active; consumer inventory and coordinated replacement are unfinished. Sending permission is not database or inbox-read permission. |
| Transactional Resend TLS | `mail.drapixai.com` verified, sending enabled, receiving disabled, outbound TLS **Enforced**. |
| Other Resend TLS | Verified `marketing.drapixai.com` and `sales.drapixai.com` use **Opportunistic** TLS. These campaign subdomains are distinct from Zoho's human `sales@drapixai.com` alias. |
| Resend events | No webhooks configured. Bounce/complaint processing and application reconciliation are not verified. Usage and new-domain notifications are enabled in the profile. |
| Root routing/SPF | MX is `mx.zoho.in`, `mx2.zoho.in`, `mx3.zoho.in` with priorities 10/20/50. One root SPF record: `v=spf1 include:zoho.in ~all`. |
| Resend SPF | One published SPF record at each of `send.mail`, `send.marketing` and `send.sales`; each uses a delegated include. The full include graph/lookup budget was not audited here. |
| DKIM | Published `zmail` root key and the `resend` keys for all three sending subdomains are RSA **1024-bit**. The audit records public-key hashes/strength, not private keys. |
| DMARC | One organizational-domain policy: `p=quarantine`, default 100%, relaxed SPF/DKIM alignment, aggregate reporting configured. No separate policies at the three checked sending subdomains; they inherit the root subdomain/policy setting. This is not the strongest reject policy. |
| Inbound TLS policy | No `_mta-sts.drapixai.com` or `_smtp._tls.drapixai.com` TXT record found by the current resolver. No advertised MTA-STS/TLS reporting was verified. |

The tracking URL opens an **unsubmitted new tracking-subdomain form**. Its default
checkboxes are not proof of current live tracking settings; no tracking feature
was activated. Template checks find no tracking-pixel markup. Provider insertion
and all active campaigns were not exhaustively inspected.

Earlier controlled messages reached Gmail with SPF/DKIM/DMARC PASS and TLS 1.3;
those are historical delivery observations from 22 October, not a new delivery
test or evidence of ongoing protection against every spoofing technique.

## Prioritized remaining work

| Priority | Action and safe rollout |
| --- | --- |
| Configured; verification open | Organization-wide Zoho MFA is now enforced. Existing individual factors were retained; the owner previously reported private recovery setup. Still test a fresh login/recovery path without revealing codes. |
| First | Map every consumer of the historical all-domain Resend key, replace it with separate least-privilege credentials, validate cutover, then revoke the old key. A leaked sending key can send impersonating mail even when console MFA is enabled. |
| Next | Plan 2048-bit DKIM rollover. Zoho explicitly supports 2048-bit selectors. Confirm Resend's supported stronger-key migration first. Publish/verify new records before switching signing; retain old selectors for in-flight mail. RFC 8301 recommends at least 2048 bits, while allowing 1024; the observed keys alone are not proof of compromise. |
| Next | Review enabling enforced TLS on Resend's sales/marketing subdomains. It prevents plaintext fallback but can block delivery to recipients without working TLS. Do not silently apply a delivery-policy change. |
| Next | Tune look-alike-domain and display-name rules with legitimate brand/customer examples and recoverable quarantine handling. Review trusted/allow lists, personal forwarding filters, delegation, app passwords and active sessions. Do not infer those are clean from the two mailbox-forwarding panels. |
| Next | Establish monitored DMARC aggregate reports; inventory legitimate senders before a staged move to `p=reject`. Do not change SPF `~all` or relaxed alignment solely because stricter strings exist. |
| Next | Prepare a valid public HTTPS MTA-STS policy for the three confirmed Zoho MX hosts, initially in testing mode; configure a monitored TLS-report destination before enforcement. Publishing DNS without the HTTPS policy/valid certificate is insufficient. |
| Next | Implement authenticated/replay-safe delivery-event handling, bounce/complaint suppression, monitoring ownership and operator reconciliation. No new webhook destination was registered. |

Outstanding acceptance also includes actual isolated account/OTP recovery
journeys, provider failure/bounce drills, final email data-retention/recipient
handling, and review of mailbox endpoint/recovery security. Current OTP code is
hashed, expires after ten minutes and has a five-attempt cap in the source;
this review is not fresh live evidence for every OTP race/flow.

No untrusted attachment, phishing link or real customer message was opened for
testing. No provider exploit, brute-force attack or independent penetration test
was performed. No marketing campaign, invoice loop or Standard CatVTON setting
changed. Tasks 1–3 and the public-launch security gates remain open.

## Evidence and primary references

- `runtime/launch-evidence/email-dns-security-20261023.json`
- `runtime/launch-evidence/email-security-assessment-20261023.json`
- `runtime/launch-evidence/email-security-launch-regression-20261023.log`
- [Zoho organization MFA](https://www.zoho.com/mail/help/adminconsole/two-factor-authentication.html)
- [Zoho DKIM configuration and rollover selectors](https://www.zoho.com/mail/help/adminconsole/dkim-configuration.html)
- [RFC 8301 DKIM key sizes](https://datatracker.ietf.org/doc/html/rfc8301#section-3.2)
- [RFC 8461 MTA-STS](https://datatracker.ietf.org/doc/html/rfc8461)
- [Nodemailer SMTP/TLS controls](https://nodemailer.com/smtp)
- [Resend domain configuration](https://resend.com/docs/dashboard/domains/manage-domains)
