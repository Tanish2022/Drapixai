import type { Metadata } from 'next';
import { DISCOVERY_PAGES } from '@/app/lib/discovery-pages';
import Link from 'next/link';
import { catalog as planCatalog, monthlyPlans as apiPlans, monthlyNames, inr, garmentSummary, garmentReview, garmentFamilies, uploadCategories, singleSetup, shopifySetup } from '../lib/product-info';
import { ArrowRight, Check, Code2, ExternalLink, Store, Upload } from 'lucide-react';
import MarketingFooter from '@/app/components/MarketingFooter';
import MarketingNav from '@/app/components/MarketingNav';
import AgentInstallGuide from '@/app/components/AgentInstallGuide';
import { PUBLIC_API_BASE_URL } from '@/app/lib/public-env';

export const metadata: Metadata = DISCOVERY_PAGES['/docs'];

const curlSnippet = `# Run on your backend with DRAPIXAI_SERVER_KEY set privately.
set -euo pipefail
umask 077
HEADERS=$(mktemp)
trap 'rm -f "$HEADERS"' EXIT
# Set REQUEST_ID to a fresh UUID before each new try-on. Reuse it for retries.
: "\${REQUEST_ID:?Set the request UUID}" "\${DRAPIXAI_SERVER_KEY:?Missing server key}"
TOKEN=$(curl --max-time 15 -fsS -X POST '${PUBLIC_API_BASE_URL}/v1/tokens' \\
  -H "Authorization: Bearer $DRAPIXAI_SERVER_KEY" \\
  -H 'Content-Type: application/json' \\
  -d '{"scopes":["api:tryon"],"product_ids":["YOUR_CONFIRMED_PRODUCT_ID"]}' | jq -er '.access_token | select(type=="string" and length>0)')

curl --max-time 120 -fsS -X POST '${PUBLIC_API_BASE_URL}/v1/tryons' \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "Idempotency-Key: $REQUEST_ID" \\
  -F 'productId=YOUR_CONFIRMED_PRODUCT_ID' \\
  -F 'person_image=@./person.jpg' \\
  -F 'garment_type=upper' \\
  -F 'quality=standard' \\
  -H 'X-DrapixAI-Eligibility: adult' \\
  -F 'shopper_consent=true' \\
  -F 'privacy_policy_version=2026-10-18' \\
  -D "$HEADERS" --output tryon-result.png

# Test client only. Confirm after receiving the entire file.
ID=$(awk 'tolower($1)=="x-drapixai-tryon-result-id:"{print $2}' "$HEADERS" | tr -d '\\r')
NONCE=$(awk 'tolower($1)=="x-drapixai-delivery-nonce:"{print $2}' "$HEADERS" | tr -d '\\r')
[[ "$ID" =~ ^[1-9][0-9]*$ && "$NONCE" =~ ^[0-9a-f]{64}$ ]] || exit 1
HASH=$(sha256sum tryon-result.png | cut -d' ' -f1)
PROOF=$(printf '%s:%s' "$NONCE" "$HASH" | sha256sum | cut -d' ' -f1)
curl --max-time 15 -fsS -X POST "${PUBLIC_API_BASE_URL}/v1/tryons/$ID/confirm" \\
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \\
  --data "$(jq -nc --arg proof "$PROOF" '{proof:$proof}')"`;

const steps = [
  {
    icon: Store,
    title: 'Add one product',
    body: singleSetup,
    action: 'Start guided setup',
    href: '/onboarding',
  },
  {
    icon: Upload,
    title: 'Confirm the photo',
    body: 'Check the SKU and color. For bulk photos, choose a product in the same family. Only an approved match can move to a private preview.',
    action: 'Prepare a product',
    href: '/dashboard#garment-onboarding',
  },
  {
    icon: Code2,
    title: 'Install and verify',
    body: 'Verify the store domain and test an approved product on a private page. Check the consent prompt and the resulting preview.',
    action: 'Open installation',
    href: '/sdk-install',
  },
];


export default function DocsPage() {
  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[#fbfcf9] text-[#172019]">
      <MarketingNav active="developers" />

      <section className="border-b border-black/10">
        <div className="mx-auto grid max-w-[1440px] gap-12 px-5 py-16 sm:px-8 md:py-24 lg:grid-cols-[0.9fr_1.1fr] lg:px-12">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase text-[#31725b]">Developer quickstart</p>
            <h1 className="mt-5 font-serif text-5xl leading-[1.02] text-[#101712] sm:text-6xl">Add virtual try-on to a product page.</h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-[#5b665e]">
              Use the web SDK for a storefront widget or the REST API for a custom app. Keep the API key on your server and issue a short-lived shopper token for the approved product.
            </p>
            <a href="#agent-install" className="mt-4 inline-flex min-h-11 items-center gap-2 font-semibold text-[#183f32] underline">Install with your coding agent <ArrowRight className="h-4 w-4" /></a>
          </div>

          <div className="border-l border-black/10 lg:pl-10">
            <p className="text-sm font-semibold text-[#172019]">First storefront test</p>
            <p className="mt-2 text-3xl font-semibold text-[#183f32]">Preview one confirmed top</p>
            <dl className="mt-10 grid grid-cols-2 gap-x-8 gap-y-7 border-t border-black/10 pt-7 text-sm">
              <div><dt className="text-[#5d6961]">Generation mode</dt><dd className="mt-1 font-semibold">Standard</dd></div>
              <div><dt className="text-[#5d6961]">Garment source</dt><dd className="mt-1 font-semibold">Approved product photo</dd></div>
              <div><dt className="text-[#5d6961]">Storefront install</dt><dd className="mt-1 font-semibold">Web SDK or Shopify test block</dd></div>
              <div><dt className="text-[#5d6961]">API response</dt><dd className="mt-1 font-semibold">Image bytes</dd></div>
            </dl>
          </div>
        </div>
      </section>

      <nav aria-label="Integration options" className="mx-auto flex max-w-[1440px] flex-wrap gap-x-6 px-5 text-sm font-bold text-[#183f32] sm:px-8 lg:px-12">
        {[
          ['Garment guide', '#garment-guide'],
          ['Next.js installer', '#agent-install'],
          ['Shopify test store', '#shopify-test'],
          ['Other websites', '/help#integration-help'],
          ['Server API', '#api-example'],
        ].map(([label, href]) => <Link key={href} href={href} className="inline-flex min-h-11 items-center underline underline-offset-4">{label}</Link>)}
      </nav>
      <section id="garment-guide" className="mx-auto max-w-[1440px] scroll-mt-24 px-5 pt-10 sm:px-8 lg:px-12">
        <h2 className="font-serif text-3xl">What can I add to my catalog?</h2>
        <p className="mt-3 max-w-3xl leading-7">{garmentSummary}</p>
        <ul className="my-5 grid gap-5 text-sm leading-6 md:grid-cols-3">
          {Object.entries(garmentFamilies).map(([family, title]) => <li key={family}>
            <strong className="block">{title} <code>({family})</code></strong>
            {uploadCategories(family as keyof typeof garmentFamilies).map(option => option.value).join(', ')}
          </li>)}
        </ul>
        <p className="max-w-3xl text-sm leading-6">{garmentReview}</p>
        <p className="mt-4 max-w-3xl leading-7">For a spreadsheet, use productId, productName, category and garmentType. For example, enter J01, Blue Jeans, jeans, lower. Use the <Link prefetch={false} href="/dashboard#catalog-import" className="font-semibold underline">dashboard CSV template</Link>. If you see “Catalog only”, upload that photo again when preparation opens.</p>
      </section>
      <AgentInstallGuide />
      <section className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12">
        <div className="grid border-y border-black/10 lg:grid-cols-3 lg:divide-x lg:divide-black/10">
          {steps.map((step, index) => {
            const Icon = step.icon;
            return (
              <article key={step.title} className="border-b border-black/10 py-8 last:border-b-0 lg:border-b-0 lg:px-8 lg:first:pl-0 lg:last:pr-0">
                <div className="flex items-center justify-between">
                  <Icon className="h-5 w-5 text-[#31725b]" />
                  <span className="text-xs font-bold text-[#5d6961]">0{index + 1}</span>
                </div>
                <h2 className="mt-8 text-xl font-semibold">{step.title}</h2>
                <p className="mt-3 min-h-24 leading-7 text-[#637068]">{step.body}</p>
                <Link prefetch={false} href={step.href} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#183f32] hover:text-[#31725b]">
                  {step.action} <ArrowRight className="h-4 w-4" />
                </Link>
              </article>
            );
          })}
        </div>
      </section>

      <section className="bg-[#eaf0e9]">
        <div className="mx-auto grid max-w-[1440px] gap-12 px-5 py-16 sm:px-8 lg:grid-cols-[0.75fr_1.25fr] lg:px-12">
          <div>
            <p className="text-xs font-bold uppercase text-[#31725b]">Store checklist</p>
            <h2 className="mt-4 font-serif text-4xl text-[#101712]">Before the block goes live</h2>
            <div className="mt-8 space-y-4 text-sm">
              {['Store domain verified', 'Garment preprocessing complete', 'Product mapping confirmed', 'Internal preview approved'].map((item) => (
                <p key={item} className="flex items-center gap-3 border-b border-black/10 pb-4">
                  <span className="flex h-6 w-6 items-center justify-center bg-[#183f32] text-white"><Check className="h-4 w-4" /></span>{item}
                </p>
              ))}
            </div>
          </div>

          <div className="bg-white p-6 sm:p-10">
            <div className="flex flex-col justify-between gap-4 border-b border-black/10 pb-6 sm:flex-row sm:items-start">
              <div>
                <p id="shopify-test" className="scroll-mt-24 text-xl font-semibold">Shopify test installation</p>
                <p className="mt-2 text-sm text-[#68736b]">For authorized test stores. The app is not yet listed publicly.</p>
              </div>
              <span className="w-fit border border-[#9bb6a8] px-3 py-1 text-xs font-bold text-[#183f32]">Private testing</span>
            </div>
            <ol className="mt-7 space-y-5 text-sm leading-7 text-[#536057]">
              <li><strong className="mr-2 text-[#172019]">01</strong> Install the test app. Check the store name and approve product access and the storefront connection.</li>
              <li><strong className="mr-2 text-[#172019]">02</strong> {shopifySetup}</li>
              <li><strong className="mr-2 text-[#172019]">03</strong> Check the approved top and its SKU. Preview the try-on block in a draft theme before deciding to publish.</li>
            </ol>
            <Link prefetch={false} href="/sdk-install" className="mt-8 inline-flex h-12 items-center gap-2 bg-[#183f32] px-5 text-sm font-bold text-white hover:bg-[#245a48]">
              Open Shopify setup <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      <section className="border-y border-black/10 bg-white">
        <div className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12">
          <div className="grid gap-8 lg:grid-cols-[0.7fr_1.3fr]">
            <div>
              <p className="text-xs font-bold uppercase text-[#31725b]">API usage pricing</p>
              <h2 className="mt-4 font-serif text-4xl text-[#101712]">Confirm delivery before counting usage.</h2>
               <p className="mt-5 max-w-md leading-7 text-[#68736b]">{monthlyNames} share one allowance across the SDK and REST API. An HTTP 200 response alone does not settle usage. Confirm the approved result after receiving it. Quality rejections and duplicate retries are free.</p>
               <p className="mt-4 max-w-md leading-7 text-[#49594e]">Planning a standalone app? The estimated Standard rate is {inr(planCatalog.apiMetered.unitAmountMinor)} per confirmed delivery. Production keys will require two-factor authentication. Keep keys on your server, including for mobile apps.</p>
               <Link href="/pricing#pay-as-you-go-api" className="mt-4 inline-block font-semibold underline underline-offset-4">Compare prepaid and postpaid API keys</Link>
              <Link href="/pricing" className="mt-7 inline-flex items-center gap-2 text-sm font-bold text-[#183f32] hover:text-[#31725b]">
                Full billing rules <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <div className="grid border-y border-black/10 sm:grid-cols-2 sm:divide-x sm:divide-black/10">
              {apiPlans.map((plan) => (
                <div key={plan.name} className="border-b border-black/10 py-7 last:border-b-0 sm:border-b-0 sm:px-7">
                  <p className="text-sm font-bold text-[#31725b]">{plan.name}</p>
                  <p className="mt-5 font-semibold">{plan.quota.toLocaleString('en-US')} successful try-ons</p>
                </div>
              ))}
            </div>
          </div>
          <p className="mt-8 border-t border-black/10 pt-5 text-sm leading-6 text-[#68736b]">No automatic overages at launch. HTTP 422 quality rejections, validation failures, token exchange, usage reads, webhook operations, and OpenAPI access are not counted.</p>
        </div>
      </section>

      <section className="mx-auto grid max-w-[1440px] gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[1.35fr_0.65fr] lg:px-12">
        <div className="min-w-0 border border-black/10 bg-[#101712] text-white">
          <div className="border-b border-white/15 px-5 py-4">
            <h2 id="api-example" className="scroll-mt-24 font-semibold">Versioned REST API smoke test</h2>
            <p className="mt-2 text-sm leading-6 text-[#d3ddd5]">For this private test, use a consenting adult’s photo. Collect the adult declaration and permission before sending it. Save one request ID for each try-on. If the connection drops, retry the same request with that ID so the API can recognize it.</p>
            <p className="mt-1 text-sm text-[#9fac9f]">Confirm delivery within five minutes. If the confirmation fails, retry just that step. Keep headers and photos private and delete test copies after review.</p>
          </div>
          <pre tabIndex={0} role="region" aria-labelledby="api-example" className="overflow-x-auto p-5 text-sm leading-7 text-[#d3ddd5] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"><code className="block w-max min-w-full bg-[#101712] text-[#d3ddd5]">{curlSnippet}</code></pre>
        </div>
        <div className="flex flex-col justify-between border-t border-black/10 pt-7">
          <div>
            <p className="text-xs font-bold uppercase text-[#31725b]">Need a hand?</p>
            <h2 className="mt-4 text-2xl font-semibold">Errors, image rules, and rollout checks</h2>
            <p className="mt-3 leading-7 text-[#68736b]">The Help Center documents the states your team will see during onboarding and launch.</p>
          </div>
          <Link href="/help" className="mt-8 inline-flex items-center gap-2 text-sm font-bold text-[#183f32] hover:text-[#31725b]">
            Open Help Center <ExternalLink className="h-4 w-4" />
          </Link>
        </div>
      </section>

      <MarketingFooter />
    </main>
  );
}
