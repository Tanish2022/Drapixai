# DrapixAI Brand Outreach

This directory contains reviewed lead metadata and the durable outreach suppression list. It must not contain SMTP credentials, customer data, shopper photos, or exported platform databases.

Merchant search/answer discovery preparation, content priorities and the later
public-indexing checklist are in [Task 16](../docs/seo-aeo-geo-task16-2026-10-29.md).
Local preparation does not authorize publication, outreach or search submissions.

## Current offer and historical material

Check the [launch roadmap](https://chatgpt.com/space/page_08162c6b01108191974751620261113a) and [current offers](../docs/public-api-v1.md#api-usage-pricing) before reusing earlier copy. Give waitlisted brands priority for the five free pilots. Participation does not reserve a founder slot. The original discount applies to the first 20 distinct eligible waitlist registrations with verified email and valid store URL, subject to ownership checks and an available place at public registration. Never infer the remaining count from prospect lists. Verify the cutoff and invitation status before quoting a rate.

The original October small-store founding pilot proposal is documented in
[the programme draft](15-founding-pilot-program.md), with
[initial research](reports/2026-10-19-pilot-prospects.md). Benefits are proposals;
the documents do not authorize messaging, change pricing or certify readiness.

The [Task 17 operational packet](../docs/controlled-pilot-task17-2026-10-29.md)
provides blank merchant/permissions, activation, evaluation/feedback and
offboarding/exit worksheets. No researched prospect is a confirmed client.

Use `brand-leads-template.csv` as a research worksheet. Do not populate an email until the public business source, role, relevance, and manual approval have been checked. A populated row is still blocked when `approved_to_contact` is not `yes` or when its address appears in `outreach-suppression.csv`.

Available message variants:

- `pilot`: garment-faithful, evidence-first product pilot
- `shopify`: controlled Shopify storefront integration pilot

Run `npm --prefix apps/api run email:outreach:preview` with `OUTREACH_DRY_RUN=true` before any live batch. Read [email-operations.md](../docs/email-operations.md) for the complete process.
