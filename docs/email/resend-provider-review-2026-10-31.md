# Resend authenticated follow-up — 31 October 2026

The owner completed the requested sign-in. This was a read-only UI review of
the existing account; no mail, DNS changes, callback registrations, key changes,
tracking changes, paid upgrades or invitations were made. API-key values, MFA
seeds and recovery codes were neither revealed nor copied. The provider's key
list displays truncated tokens; those are omitted from this record and evidence.

| Control | Current visible provider evidence |
| --- | --- |
| Account MFA | Authentication page explicitly says **Enabled**. Google sign-in is connected. No account OAuth apps listed. |
| Team access | One listed member with Admin role. Authorized apps tab says **No authorized apps**. No invitations or role changes made. |
| Replacement sending key | `drapixai-transactional-mail-20261023`, Sending access, limited to `mail.drapixai.com`; UI displays **0 total uses / No activity**. |
| Staging sending key | `drapixai-cpu-staging-smtp`, Sending access, limited to `mail.drapixai.com`; UI displays **2 total uses**, last used eight days ago. |
| Historical sending key | `drapixai-production-smtp`, Sending access, **All domains**; still listed, **1 total use**, last used nine days ago. Preserved pending consumer mapping and application cutover. |
| Transactional domain | `mail.drapixai.com` Verified; TLS **Enforced**; domain region **Tokyo (`ap-northeast-1`)**. |
| Other domains | `marketing.drapixai.com` and `sales.drapixai.com` Verified; each TLS **Opportunistic** and region Tokyo. No sending or policy changes made. |
| Delivery webhooks | Webhooks page explicitly says **No webhooks yet**. No signing credential or live callback created. |
| Prior controlled mail | Sending list displays Delivered for the previously authorized signup, password-reset and billing tests to the owner's Gmail address. These are historical tests, not fresh delivery evidence. |
| Tracking review limit | Transactional Configure link opens **New tracking subdomain**, an unsubmitted creation form. Its default checkboxes do not prove settings on previously sent messages or message-specific overrides. No tracking subdomain was added; actual message-level tracking remains to verify. |

The displayed usage counts do not establish a complete consumer inventory or
prove SMTP credential identity from the independently installed local stores.
Authentication-only probes need not appear as message/API uses. Do not retire the
historical key solely because its displayed use is old or low.

The domain's sending region is now confirmed by the authenticated UI, beyond the
earlier DNS inference. This still does not establish the location/retention of
every provider log, backup or subprocessor operation; contracts/DPA and qualified
privacy review remain open. No region migration is authorized by this review.

Zoho mailbox forwarding/filter/client/recovery and organizational policy were
not refreshed in this Resend review. Their last authenticated observations remain
dated 23 October. Stronger DKIM rollout, campaign TLS decisions, historical-key
cutover, hosted callback/retention/alert tests and qualified review remain open.
Application delivery features stay disabled pending the
[activation runbook](../email-delivery-events-runbook.md).

Minimized receipt:
`runtime/launch-evidence/email-task4-20261031/resend-provider-review.json`.
This updates the earlier sign-in-pending status without changing its original
fixture receipts or claiming a full Task 4/public-launch pass.

