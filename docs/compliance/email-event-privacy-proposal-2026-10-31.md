# Proposed email event processing disclosure — review required

Not published, not legal approval. Feature remains off. Review with the actual
provider contracts, operational ownership and applicable country obligations
before enabling or amending the public privacy policy. Current accepted terms
and public policy were not changed by this task.

Proposed purpose: transactional-message reliability, abuse prevention and
respecting delivery failures/complaints. Collect provider message/event IDs,
delivery event type, occurrence/receipt times and keyed recipient/body digests.
Do not retain callback raw payload, subject, body, OTP or provider diagnostics in
the new event tables. Ignore click/open/inbound events. HMAC digests are
pseudonymous personal data, not anonymous data or proof of encryption of email.

Proposed event metadata retention: thirty days from receipt, with bounded
cleanup and monitored backlog. Keep a minimal recipient suppression digest,
reason, provider ID and timestamps while needed to prevent unwanted/invalid
transactional delivery; no automatic expiration is implemented. The reviewer must
set a documented review/retention rule, access/deletion handling and any justified
exceptions. Do not approve indefinite retention merely because the app can store
it. Backup copies and provider data require their own lifecycle and evidence.

Separate existing data: EmailLog stores an address/user/purpose/status, provider
mail contains real addresses/content, and Zoho support has its own correspondence.
The new thirty-day cleanup does not erase those records. Identify their owner,
retention and rights-request process separately. Support must have an approved
method to match an authenticated request using privately held HMAC keys without
making them public or exposing whether an unrelated address has an account.

Review Resend/SES and Zoho processor roles, regions, subprocessors, contract/DPA,
cross-border arrangements, security controls, incident escalation, purpose and
appropriate legal basis/notice language. A Tokyo SES return-path hostname alone
does not establish actual storage locations or a legal conclusion. Update the
data inventory and vendor register with verified facts. Appoint qualified privacy
and legal reviewers; none has signed off through this implementation.

