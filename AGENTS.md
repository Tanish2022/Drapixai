# DrapixAI engineering invariants

## Release and isolation

- Inspect `npm run launch:status` before release work. Use `deploy/launch-gates.json` as the authority. Bind evidence to one clean Git commit. Any change requires fresh checks and approvals. Never transfer approvals, overwrite historical `runtime/launch-evidence/` records or use synthetic results for any of the 22 `releaseEvidence` gates.
- Preserve unrelated edits. Never deploy, create credentials, grant access or change security settings without explicit authorization. Keep public registration, live payments and public shopper intake (`DRAPIXAI_TRYON_INTAKE_ENABLED=0`) off.
- Keep Oracle staging isolated. Before connecting applications or operators to original Neon staging or migrating it, require an authorized read-only `npm --prefix apps/api run verify:staging-continuity` using the approved profile via stdin, a fresh encrypted backup verified by isolated restore, and confirmed single-owner scheduler handoff. Stop on missing proof or any failure. A clean isolated database cannot clear the original incident.
- Never edit, re-sign, delete, truncate or exempt audit history, including row 463. Use reviewed versioned migrations (`npm --prefix apps/api run prisma:migrate:deploy`) only after approval. Restrict schema push to disposable local databases.
- Fine-tuning is in progress. Never disturb training, change weights or share its GPU. Keep `deploy/release/launch-scope.json` closed, including HD and every unapproved combination. Require 300 human-reviewed attempts across three categories × two qualities, 50 unseen rights-cleared pairs per cell, ≥45 approvals per cell and zero unsafe outputs. Require three-tenant capacity testing and a 48-hour soak before opening service. Never substitute stock results, bypass artifact verification or fail open on safety.

## Product and data

- Changes to `apps/api/src/lib/launch-offers.json` or `apps/api/src/lib/public-plan-catalog.json` require `npm run sync:product-docs` then `npm run test:product-catalog`. Keep proposed offers separate from active entitlements. Preserve accepted terms, trial history and issued invoices.
- Keep credentials, environment files, shopper images and raw audit exports out of Git, logs, command arguments and chat. Use transient image handling and `DRAPIXAI_ALLOW_LOCAL_STORAGE_FALLBACK=0` in staging and production. Enforce tenant isolation, least privilege, uniform auth responses and nonce-based CSP.
- Never add dated audit or task Markdown files in `docs/`. Update `docs/launch-remaining.md`, `docs/architecture.md`, `deploy/production-readiness.md` or `deploy/staging/README.md` in place. Append concise dated sections if needed. Keep scratch files and `structure.txt` out of commits.

## Required local checks

Use matching `.agents/skills/` guidance and nearer instructions. Run every applicable row from the root with disposable local fixtures. Isolate report writers when evidence must stay untouched. Report commands, failures and untested boundaries.

| Changed area | Checks |
| --- | --- |
| Governance, runtime or containers | `node scripts/verify-node-runtime.mjs` · `node scripts/verify-no-tracked-secrets.mjs` · `node scripts/verify-docker-build-context.mjs` |
| Web or API | `npm run build` · `npm --prefix apps/api run test:launch` |
| Web, privacy or SDK | `npm run test:website-privacy` · `npm run test:sdk-deadline` · `node scripts/verify-production-csp.mjs` |
| Auth or upload | `npm --prefix apps/api run test:authorization` · `npm --prefix apps/api run test:image-upload-security` · `npm --prefix apps/api run test:request-parsers` |
| Try-on | `npm --prefix apps/api run test:tryon-dispatch` · `npm --prefix apps/api run test:tryon-admission` · `npm --prefix apps/api run test:tryon-quality` |
| Billing or offers | `npm run test:product-catalog` · `npm --prefix apps/api run test:billing-security` |
| Shopify | `npm --prefix apps/api run test:shopify` · `python apps/shopify/scripts/test_shopify_config.py` |
| Python serving | `python -m compileall -q drapixai_ai deploy/runpod` · `python -m drapixai_ai.scripts.validate_ai_ingress_security` · `python -m drapixai_ai.scripts.validate_log_privacy` |
| Deployment shell | `node scripts/verify-shell-line-endings.mjs` |
