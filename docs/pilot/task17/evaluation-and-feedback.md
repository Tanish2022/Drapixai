# Pilot session, measurements and feedback

**Prepared worksheet, not results.** No interviews, images, evaluations or
customer outcomes have been collected by this packet. Approve the actual plan,
privacy handling and quantitative operating limits before a session starts.

## Discovery discussion — proposed 20 minutes

1. Explain the pre-launch purpose, approved note handling, voluntary choice,
   withdrawal contact and no-recording default. Confirm the person is willing
   to proceed; do not imply live access or start the clock on a benefit.
2. “Tell us about the last time a shopper was unsure about a garment online.”
   Ask what happened and what the store did. Do not request customer records.
3. “How do you prepare product photos and publish product pages today? Who can
   approve a small test and who would connect the site?”
4. “Which garments would you consider first, and what would make a preview
   unacceptable? What concerns do you have about photos, setup or support?”
5. Show only the explicitly labelled prototype/materials approved for that
   walkthrough. Ask “What do you think would happen here?” and observe confusion;
   do not present mock images as measured Standard outputs.
6. “What would you need to see before trying this? What would make you stop?”
   Ask about pricing expectations after the needs discussion; avoid assuming
   an interested conversation is willingness to buy.
7. Confirm permitted next steps and preferred business contact. No installation,
   media collection or service activation follows automatically.

## Private evaluation session — after activation approval

Use the actual approved environment and participant/asset manifest. Identify
device/browser, store path and whether a task was unassisted or facilitator-led.
Accessibility accommodations are part of the session, not failures by a person.

| Task | Observe and record |
| --- | --- |
| Find scope and privacy information | Can the merchant explain limitations and photo choices in their own words? |
| Sign in and accept current terms | Actual assent result; errors and assistance, without credentials in notes |
| Connect the authorized test store/domain | Permission clarity, failed connections, install/SDK effort and rollback path |
| Prepare and map an eligible product | Source identity, preparation defects, approval effort and mistaken mappings |
| Submit one approved participant image | Consent/upload experience, waiting/error clarity, actual attempt outcome |
| Review source versus preview | Garment/identity/pose defects, unacceptable results and human decision |
| Find usage, pause and support | Cap visibility, no-charge behavior, support effort and ability to stop |
| Withdraw/end participation | Actual disable and verified cleanup/reference/retry outcomes |

Stop a task if it would expose a secret, unauthorized person/image or unapproved
live store. Do not coach a merchant through a broken flow and then record it as
an unassisted success. Record both assistance time and the underlying defect.
Avoid recordings, transcription bots and external AI analysis by default.

## Metadata-only event worksheet

One row per submission, including failures, rejections and retries. Keep this
data in approved restricted storage; this blank table is not a collection API.

| Run ID | Pilot/tenant ref | Product + authorized asset refs | Direct/SDK path | Submit/queue/start/end UTC | Attempt/retry/idempotency refs | Outcome/reason | Score/warnings | Visual reviewer/decision | Latency and worker/batch refs | Cleanup evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

Never put photos, secrets, signed URLs, participant names/contact details or raw
payloads into metrics/logs. Keep identity/consent mapping and any permitted
temporary review media separately restricted. A run reference must still be
resolvable by the authorized retention/incident owner. Missing score/timing or
output data remains missing/failure as applicable, not an invented zero or pass.

## Measurements and denominators

| Measure | Definition and reporting rule |
| --- | --- |
| Merchant task completion | Completed/unassisted, completed/assisted or failed per assigned task; report assigned counts and assistance |
| Onboarding time | Active setup minutes and elapsed time from agreed kickoff to first human-approved usable preview; record prerequisites/outages separately, not silently excluded |
| Attempt accounting | Submissions, started executions, generated outputs, quality-rejected, visually rejected, technical failures, cancelled, pending and retries; reconcile IDs without double counting |
| Accepted-result rate | Outputs meeting automated **and** human acceptance / started executions in the defined window; also report accepted / all submissions so admission rejections are visible |
| Quality | Every served result meets the automated floor: finite score >=0.95 and no warnings. Count an output as accepted only after named visual approval; previews awaiting/rejected by human review stay within the authorized private evaluation flow. Retain failures/missing outputs; no averaging away one failed output. |
| Visual review | Source/product faithfulness, color/print/texture/logo, collar/sleeve/hem, coverage, anatomy/face/pose and background; severity/reason and approve/reject per output |
| Latency | Per attempt client end-to-end plus queue/execution timings; separate cold/warm and failures/timeouts; warm p95 target <=12s retained, not promised to merchants as an SLA |
| Capacity/isolation | Actual certified operating cap, worker batch metadata, peak reserved VRAM/headroom, fairness, wrong-owner access denials and cleanup; cap is not inferred from queue acceptance |
| Support effort | Questions/defects, owner, operator minutes, severity, time to response/resolution during the agreed staffed window and unresolved items |
| Privacy/operations | Consent/withdrawal test outcomes, all-version/spool/reference cleanup and retries, alerts, pause/recovery and scope of any retained records |
| Commercial learning | What problem the merchant values, reasons to continue/decline, and voluntary price feedback; not an order or subscription |
| Pilot economics | Actual compute/storage/mail/provider costs plus recorded operator effort; state cost basis and any allocated fixed cost separately; total cost / accepted outputs is undefined if none were accepted |

Freeze any additional accepted-result-rate, task-completion, support-cost and
budget thresholds **before** the first live session, with the sponsor and
reviewers. No success percentages are fabricated by this plan. A session is
not activated while required operating/acceptance limits remain blank. Use
consistent percentile definitions and show sample size; a tiny pilot cannot
establish reliable tail-latency or statistically causal business uplift.

For paired direct/SDK review use the same authorized inputs, seed and approved
Standard settings. Store a configuration hash and the actual reviewer decisions;
do not change steps, masks, scoring, candidate count or postprocessing for a
better-looking pilot. A merchant satisfaction rating cannot substitute for
realism review or the separate rights-cleared 50-case launch matrix.

For the later four-request qualification, follow the [P0 requirement](../../p0-execution-plan.md):
each of four outputs independently >=0.95 with no warnings, matched single-
request references, four tenants/all 12 cross-tenant denials, actual worker
telemetry, >=20% VRAM headroom, warm p95 <=12s and 100 groups/400 attempts with
the specified stability/cleanup checks. This packet neither enables that mode
nor replaces the existing three-tenant launch evidence.

## Midpoint and exit feedback — neutral questions

- What were you trying to accomplish, and what worked or got in the way?
- Which specific preview, product or step was least useful, and why?
- What did you think the result told you about appearance or fit?
- Did the wait, rejection, error or privacy choice make sense? What was unclear?
- What did you need help with? Would you be comfortable doing it independently?
- What would have to change before you would continue or recommend evaluation?
- Would you want a separately agreed paid plan later? Why or why not?
- Is there anything you want us to stop using or remove under the agreed scope?

Optional 1–5 task-ease/preview-usefulness questions may help discussion, with
explicit scale labels and a “not applicable” choice. They are self-reported
ordinal feedback, not accuracy scores. Preserve negative comments and exact
context; do not invent quotations or require a testimonial. Ask permission
separately before publishing any attributable content or incentive disclosure.

## Final results worksheet

Record: dates and exact release/config hashes; approved versus actual scope;
participating/withdrawn/declined counts; product/input coverage; every attempt
and all outcome denominators; automated/human review and failures; timings and
capacity limits; support/cost data; accessibility/privacy/withdrawal results;
quotes only with appropriate permission; outstanding issues/owners/due dates;
decision to hold, remediate/retest or recommend the next bounded phase. Link
evidence using restricted references, not image attachments in a general report.

Do not use this small cohort to claim conversion lift, lower returns, universal
garment support or superiority to competitors. Those claims need a separately
approved measurement design, adequate data, permission and appropriate analysis.
