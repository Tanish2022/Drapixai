# Mail DNS and provider hardening proposal

31 October 2026. Read-only findings; no DNS/provider settings changed.

Fresh evidence: `runtime/launch-evidence/email-task4-20261031/dns.json`.
Root MX remains Zoho India, SPF includes Zoho and ends in softfail, DMARC uses
quarantine. All four checked DKIM RSA keys are 1024-bit. MTA-STS/TLS-RPT records
were absent. These observations are not evidence of compromise.

1. Obtain provider-supported 2048-bit replacement selectors for Zoho and each
   active Resend domain. Publish only the exact provider-generated public records
   after ownership/selector review. Keep existing selectors through provider
   cutover and DNS cache/message transit windows. Verify signatures/alignment
   using newly authorized owned-recipient tests before retiring old selectors.
   Do not invent a DKIM public key or replace an active selector blindly.
2. Inventory legitimate human and application senders and review aggregate DMARC
   reports in the restricted, actually monitored receiver. Only then propose
   staged reject/strictness/SPF changes and rollback windows. A successful DNS
   lookup does not prove every sender aligns. Preserve Zoho receiving MX and
   Resend's distinct return-path records; do not add a second root SPF record.
3. Review enforced TLS on Resend sales/marketing domains only if active use and
   delivery impact are understood. Transactional enforced TLS and both campaign
   domains' opportunistic TLS were refreshed in the authenticated 31 October
   provider review. A previous approval
   applied to `mail.drapixai.com`, not every future domain. Require explicit
   approval for delivery-impacting policy changes.
4. Establish a valid public HTTPS endpoint at
   `https://mta-sts.drapixai.com/.well-known/mta-sts.txt`, its certificate, uptime
   and a monitored TLS report receiver. The testing-mode candidate is
   `deploy/email/mta-sts.policy.proposed.txt` and matches the three observed Zoho
   MX hosts. Verify current MX before publication. Publish the TXT policy version
   and reporting URI only after endpoint/report ownership checks; do not point
   reporting to an unmonitored assumed mailbox. Review reports in testing mode
   before proposing enforce mode. An authenticated private staging page cannot
   serve as this public policy endpoint.

Record exact old/new values, provider evidence, report period, acceptance and
rollback owner before any mutation. DNS strengthening is separate from fixing
application authorization, mailbox takeover, key consumers or content consent.

