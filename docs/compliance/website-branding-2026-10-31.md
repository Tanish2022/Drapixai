# Social preview branding correction — 31 October 2026

Subsequent owner clarification: the specific `Logo new.png` and `Favicon new.png` files have now replaced the repository derivatives used by this first correction. See [the authoritative-source import, refreshed icons and v2 sharing card](approved-brand-assets-2026-10-31.md). Hashes and receipts below describe the preceding revision.

The owner identified `public/og-image.png` as retired website branding. The page header already used the current green `drapixai_wordmark.webp`, but root Open Graph and Twitter metadata still pointed at the retired blue sharing graphic.

The sharing card now uses the exact current wordmark, cream/green website colours and the existing storefront/review positioning. Its HTML/CSS source is `apps/web/branding/social-preview.html`; `apps/web/scripts/render-social-preview.mjs` renders a static 1200 × 630 PNG locally with network requests blocked. No new logo, person, garment artwork or third-party image was generated or downloaded.

- Both Open Graph and Twitter now reference `/og-drapixai-20261031.png`, with descriptive alt text.
- `/og-image.png` contains the identical current card for older/direct URLs. The obsolete blue artwork is no longer served by either of those public files.
- The original card was preserved privately in ignored `runtime/launch-evidence/branding-20261031/og-image-before.png`. It is not served from `public/`.
- Existing wordmark, browser/Apple icons, hero portraits, Standard CatVTON and runtime SDK files were not changed by this correction. Browser/Apple icon inspection found the current green emblem.

| Artifact | SHA-256 |
| --- | --- |
| Retired card (historical) | `3979910077eaf025b6506081ed2f09bcb542175fc6800dde5192d3ab8afd63eb` |
| New card, both public PNGs | `56547d86e03f6b032473ec69f478105f4af1da1f08e21aabcfeab169bd57c092` |
| Existing unchanged wordmark | `03502d455dfb7535a6aae0a1c9f431e974b94d393a53c55dca06f7e06876f8cd` |

Verification: isolated production build/type validation passed. Seven scoped checks passed: build; Open Graph/Twitter metadata on `/`, `/pricing`, `/virtual-try-on` and `/contact`; and PNG content/type/dimensions at both image URLs. Private indexing headers remained enabled. [Local HTTP/build receipt](../../runtime/launch-evidence/branding-8b8de345881d/report.json), [asset receipt](../../runtime/launch-evidence/branding-20261031/assets.json).

This supersedes only the social-preview entries/current-use description in the [30 October asset snapshot](website-assets-2026-10-30.md). Its historical hashes and Task 3 receipts are retained unchanged. Original wordmark provenance/licence/release documentation and qualified rights review remain open; composing a sharing card does not establish those permissions.

No public deployment or platform re-scrape was performed. The new filename helps distinguish updated previews after deployment; platforms may retain their previously cached page preview until refreshed.

To regenerate intentionally: run `node apps/web/scripts/render-social-preview.mjs` from the repository with Playwright/Chrome available (or set `DRAPIXAI_PLAYWRIGHT_MODULE` to its installed location), then visually review the result. The checked-in PNG is static; the deployed application does not need Playwright or system fonts to serve it.
