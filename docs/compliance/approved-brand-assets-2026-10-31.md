# Owner-supplied logo and favicon — 31 October 2026

The owner supplied `Logo new.png` and `Favicon new.png` as the new authoritative assets. Exact copies now live in `apps/web/branding/source/`; the originals in the owner's Material DrapixAI folder were not modified. [Source mapping and hashes](../../apps/web/branding/source/README.md).

The preceding social-card correction reused the existing repository wordmark. This follow-up replaces web derivatives with exports from the owner's specifically supplied PNGs:

- The shared website logo uses the refreshed lossless WebP with a versioned URL. CSS darken blending places its opaque light background against the existing cream surfaces without editing the original PNG.
- Existing logo/emblem compatibility files and the SDK's default wordmark URL now serve derivatives of those supplied files. Runtime SDK JavaScript and Standard CatVTON pipeline code remained unchanged.
- Browser 16/32px PNGs, a three-frame 16/32/48px ICO, Apple 180px PNG and manifest emblem were regenerated from the favicon source with alpha preserved. Metadata/manifest URLs have a new cache version.
- Open Graph/Twitter now reference `/og-drapixai-20261031-v2.png`. The preceding social-card URL and `/og-image.png` also contain the refreshed card.
- No portraits or AI model assets were changed. Existing public assets and affected source were copied to ignored `runtime/launch-evidence/approved-brand-20261031/before/` before replacement.

Verification passed: production build/type validation; sharing metadata on four public routes; all three current/compatibility PNG URLs; versioned manifest assets; and actual browser header/logo links, ICO and Apple-image decoding. **Ten scoped checks passed**, with private indexing preserved and no external browser requests or uncaught browser errors. [HTTP/browser receipt](../../runtime/launch-evidence/approved-brand-0a1934438b94/report.json), [combined source/preservation receipt](../../runtime/launch-evidence/approved-brand-20261031/report.json).

Sources are now identified as these owner-supplied files. Original creator/generation records and any applicable licence/release documentation remain unexamined; this asset replacement is not independent legal clearance. Historical 30 October hashes and the preceding 31 October correction remain evidence for their then-current bytes. No public deployment or platform cache refresh was performed.
