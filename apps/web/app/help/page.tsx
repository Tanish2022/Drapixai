import { catalog, garmentSummary, garmentReview, singleSetup, shopifySetup, garmentCredits, monthlyNames, bottomsBeta } from '../lib/product-info';
import type { Metadata } from 'next';
import { DISCOVERY_PAGES } from '@/app/lib/discovery-pages';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircleHelp,
  Code2,
  Info,
  LifeBuoy,
  Lock,
  Search,
  Settings2,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import MarketingFooter from '@/app/components/MarketingFooter';
import MarketingNav from '@/app/components/MarketingNav';
import { getSdkScriptUrl, PUBLIC_API_BASE_URL } from '@/app/lib/public-env';

export const metadata: Metadata = DISCOVERY_PAGES['/help'];

const sidebarSections = [
  { id: 'overview', label: 'Overview' },
  { id: 'getting-started', label: 'Getting Started' },
  { id: 'before-support', label: 'Before Support' },
  { id: 'account-access', label: 'Account & Access' },
  { id: 'garments-images', label: 'Garments & Images' },
  { id: 'matches-confirmation', label: 'Matches & Confirmation' },
  { id: 'tryon-results', label: 'Try-On Results' },
  { id: 'integration-help', label: 'Integration Help' },
  { id: 'limits-billing', label: 'Limits & Billing' },
  { id: 'contact-support', label: 'Contact Support' },
];

const quickChecks = [
  'Check the service status before retrying a failed preview.',
  'Use a clear photo of one supported garment on its own.',
  'Make sure the person faces the camera and the photo shows the whole area the garment will cover.',
  'Confirm the photo is linked to the correct product and color.',
  'Check your dashboard for remaining try-ons and store verification.',
  'Ask your developer to check that the server issues a fresh five-minute token for the selected product.',
];

const accountHelp = [
  {
    title: 'I can’t sign in',
    body: 'Use the same email address and sign-in method you used to register. If you set a password and forgot it, request a reset from the sign-in page.',
  },
  {
    title: 'My authenticator code doesn’t work',
    body: 'Check that your phone uses automatic time. Choose the DrapixAI entry for this account and enter the newest code. Never share verification codes or setup keys.',
  },
  {
    title: 'The widget can’t start a try-on',
    body: 'Check that the store domain is verified and the product is approved. A shopper token expires after five minutes and only works for the domain and product it was issued for.',
  },
];

const garmentHelp = [
  {
    title: 'Garment upload is rejected',
    body: 'Show the full outline of one garment on a plain background. Avoid blur, hands, models and other items in the frame.',
  },
  {
    title: 'Which garments can I preview?',
    body: garmentSummary,
  },
  {
    title: 'Which items are excluded or need extra review?',
    body: garmentReview,
  },
  {
    title: 'My photo passed. Is my product live?',
    body: 'No. Check the match and run a private preview for review before installing the button.',
  },
  {
    title: 'What does Catalog only mean?',
    body: 'The product is listed without a try-on preview. Shopify saves just the product details for these items. If you uploaded a photo manually, upload it again when preparation opens.',
  },
  {
    title: 'What happens when I connect Shopify?',
    body: shopifySetup,
  },
  {
    title: 'Does syncing or caching cost credits?',
    body: garmentCredits + ' Use Prepare next batch in Shopify setup when more tops are queued and preparation is available.',
  },
  {
    title: 'My thumbnail is missing',
    body: 'Refresh the product status in your dashboard. If preparation failed, check the upload guidance. If it stays pending, contact support with the product ID.',
  },
  {
    title: 'Can I upload photos before importing my catalog?',
    body: 'Yes. After you import your catalog, check the suggested matches in your dashboard. If there’s no suggestion, choose the product yourself.',
  },
];

const mappingHelp = [
  {
    title: 'What is a suggested match?',
    body: 'A suggested match is the store product we think goes with a garment photo. ' + singleSetup,
  },
  {
    title: 'What if the suggested match is wrong?',
    body: 'Choose the correct product manually. Check the SKU, style and color before confirming.',
  },
  {
    title: 'Which product ID goes in the widget?',
    body: 'Use the store product ID you confirmed for that photo. Use the same ID when your server requests a shopper token.',
  },
];

const tryOnHelp = [
  {
    title: 'The preview looks unrealistic',
    body: 'Try a well-lit photo with both arms visible. For tops, include the shoulders and waist.' + (bottomsBeta ? ' For trousers in private beta, include the waist and ankles.' : ''),
  },
  {
    title: 'Try-on fails immediately',
    body: 'Check the image format and size shown on the form. If the same photos work in the demo, check the store domain, product approval and token expiry.',
  },
  {
    title: 'Try-on starts but times out',
    body: 'Check service status and your dashboard before retrying. If the problem persists, send support the time of the attempt and the error message.',
  },
];

const integrationTips = [
  'Use the browser SDK to add the widget to a product page.',
  'Use the REST API from your server if you’re building your own interface.',
  'Keep the permanent API key in your server’s secret manager.',
  'Check the selected product and store domain on the server before issuing a shopper token.',
  'Ask for photo consent before uploading any shopper image.',
  'Exclude photos, tokens and authorization headers from logs and analytics.',
];

const quickStartEmbed = `<script src="${getSdkScriptUrl()}"></script>
<div id="drapixai-container"></div>
<script>
  DrapixAI.init({
    tokenProvider: async function (productId) {
      const response = await fetch('/api/drapixai-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }), credentials: 'same-origin', cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || !payload.token) throw new Error('TOKEN_UNAVAILABLE');
      return payload.token;
    },
    productId: 'sku-12345',
    containerId: 'drapixai-container',
    baseUrl: '${PUBLIC_API_BASE_URL}',
    garmentType: 'upper'
  });
</script>`;

const autoAttachSnippet = `<script src="${getSdkScriptUrl()}"></script>

<div data-drapix-product-id="shirt-001">
  <div data-drapix-button-slot></div>
</div>

<script>
  DrapixAI.init({
    tokenProvider: async function (productId) {
      const response = await fetch('/api/drapixai-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }), credentials: 'same-origin', cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || !payload.token) throw new Error('TOKEN_UNAVAILABLE');
      return payload.token;
    },
    autoAttach: true,
    productSelector: '[data-drapix-product-id]',
    productIdAttribute: 'data-drapix-product-id',
    buttonTargetSelector: '[data-drapix-button-slot]',
    baseUrl: '${PUBLIC_API_BASE_URL}',
    garmentType: 'upper'
  });
</script>`;

const pythonExample = `import hashlib
import re
import requests

api = "${PUBLIC_API_BASE_URL}/v1"

def preview(token, product_id, request_id, photo, *, adult, consent):
    if adult is not True or consent is not True:
        raise ValueError("Adult declaration and photo consent required")
    auth = {"Authorization": f"Bearer {token}"}
    result = requests.post(
        f"{api}/tryons", timeout=120, allow_redirects=False,
        headers={**auth, "Idempotency-Key": request_id,
                 "X-DrapixAI-Eligibility": "adult"},
        data={"productId": product_id, "garment_type": "upper",
              "quality": "standard", "shopper_consent": "true",
              "privacy_policy_version": "2026-10-18"},
        files={"person_image": photo},
    )
    result.raise_for_status()
    if result.status_code != 200 or not result.content.startswith(bytes.fromhex("89504e470d0a1a0a")):
        raise ValueError("Expected an approved PNG preview")
    result_id = result.headers["x-drapixai-tryon-result-id"]
    nonce = result.headers["x-drapixai-delivery-nonce"]
    if not re.fullmatch("[1-9][0-9]*", result_id) or not re.fullmatch("[a-f0-9]{64}", nonce):
        raise ValueError("Invalid delivery headers")
    digest = hashlib.sha256(result.content).hexdigest()
    proof = hashlib.sha256(f"{nonce}:{digest}".encode()).hexdigest()
    return result.content, result_id, proof

# Call only after the client receives the full preview.
def confirm(token, result_id, proof):
    if not re.fullmatch("[1-9][0-9]*", result_id):
        raise ValueError("Invalid result ID")
    receipt = requests.post(
        f"{api}/tryons/{result_id}/confirm", timeout=15, allow_redirects=False,
        headers={"Authorization": f"Bearer {token}"}, json={"proof": proof},
    )
    if receipt.status_code != 204:
        raise RuntimeError("Delivery confirmation failed")`;

export default function HelpPage() {
  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[#fbfcf9] text-[#172019]">
      <MarketingNav active="help" />
      <div className="mx-auto max-w-[1440px] px-5 py-12 sm:px-8 lg:px-12 lg:py-16">
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="self-start border-t border-black/10 pt-5 lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto">
            <div className="mb-7 border-b border-black/10 pb-5">
              <div className="flex min-w-0 items-start gap-3">
                <Search className="mt-0.5 h-4 w-4 shrink-0 text-[#667169]" />
                <div className="min-w-0">
                  <p className="text-sm font-bold">Browse help topics</p>
                  <p className="mt-1 text-xs leading-5 text-[#5d6961]">
                    Choose a topic to jump to the relevant steps.
                  </p>
                </div>
              </div>
            </div>

            <div className="mb-6">
              <p className="text-xl font-semibold">DrapixAI Help</p>
              <p className="mt-2 text-sm text-[#68736b]">
                Find answers for your store or share the integration examples with your developer.
              </p>
            </div>

            <nav className="space-y-1">
              {sidebarSections.map((section) => (
                <a
                  key={section.id}
                  href={`#${section.id}`}
                  className="block border-l-2 border-transparent px-3 py-2 text-sm text-[#5d6961] hover:border-[#31725b] hover:bg-[#edf2ed] hover:text-[#172019]"
                >
                  {section.label}
                </a>
              ))}
            </nav>
          </aside>

          <div className="min-w-0 self-start">
            <section id="overview" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <p className="mb-4 text-xs font-bold uppercase text-[#31725b]">Help Center</p>
              <h1 className="mb-5 max-w-4xl break-words font-serif text-4xl leading-[1.05] text-[#101712] sm:text-5xl md:text-6xl">Merchant help</h1>
              <p className="max-w-4xl text-lg leading-8 text-[#5d6961]">
                Start with the <Link href="/docs#shopify-test" className="font-semibold underline">Shopify setup guide</Link> or use <Link prefetch={false} href="/onboarding" className="font-semibold underline">guided setup</Link> to upload a product yourself. Check the <Link href="/docs#garment-guide" className="font-semibold underline">garment guide</Link> before uploading.
              </p>

              <div className="mt-10 grid grid-cols-1 border-y border-black/10 md:grid-cols-2 md:divide-x md:divide-black/10">
                <div className="py-6 md:pr-7">
                  <div className="flex items-center gap-3 mb-3">
                    <AlertTriangle className="w-5 h-5 text-amber-300" />
                    <p className="font-semibold text-[#7c5620]">Photo requirements</p>
                  </div>
                  <p className="leading-7 text-[#5d6961]">
                    Use separate photos of the person and the garment. A catalog shot of a model wearing the item can fail the garment check.
                  </p>
                </div>

                <div className="border-t border-black/10 py-6 md:border-t-0 md:pl-7">
                  <div className="flex items-center gap-3 mb-3">
                    <Info className="h-5 w-5 text-[#31725b]" />
                    <p className="font-semibold text-[#183f32]">Before going live</p>
                  </div>
                  <p className="leading-7 text-[#5d6961]">
                    Test the full process privately on your own store. Check the product, photo consent and result on a phone as well as a computer.
                  </p>
                </div>
              </div>
            </section>

            <section id="getting-started" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <Sparkles className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">Getting Started</h2>
              </div>

              <div className="space-y-4 text-[#5d6961]">
                <p>For Shopify, <Link prefetch={false} href="/sdk-install" className="font-semibold underline">open Shopify setup</Link> to sync products you have permission to use.</p>
                <p className="font-semibold">Not on Shopify? Upload garments manually</p>
                {[
                  'Create your workspace and save the store domain in Settings.',
                  'Add the product ID or import your catalog.',
                  'Upload a clear photo of the garment alone.',
                  'Check the automatic match for a single SKU. For bulk uploads, confirm the product and color yourself.',
                  'Run a private preview. The DrapixAI team reviews the result. Check Onboarding for approval.',
                  'Verify that you own the store domain.',
                  'After approval, test your widget or API integration before enabling it for shoppers.',
                ].map((item) => (
                  <div key={item} className="flex items-start gap-3">
                    <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-[#31725b]" />
                    <p className="leading-7">{item}</p>
                  </div>
                ))}
              </div>

              <div className="mt-8">
                <p className="mb-3 text-sm font-semibold">Web SDK quick start</p>
                <pre tabIndex={0} role="region" aria-label="Code example" className="overflow-x-auto border border-black/10 bg-[#101712] p-5 text-sm leading-7 text-[#d3ddd5]">
{quickStartEmbed}
                </pre>
                <div className="mt-4">
                  <Link href="#integration-help" className="inline-flex items-center gap-2 text-sm font-bold text-[#183f32] hover:text-[#31725b]">
                    Jump to full integration guidance
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              </div>
            </section>

            <section id="before-support" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <CircleHelp className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">Before You Contact Support</h2>
              </div>
              <div className="grid grid-cols-1 border-y border-black/10 md:grid-cols-2">
                {quickChecks.map((item) => (
                  <div key={item} className="border-b border-black/10 p-5 odd:md:border-r">
                    <p className="leading-7 text-[#5d6961]">{item}</p>
                  </div>
                ))}
              </div>
            </section>

            <section id="account-access" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <Lock className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">Account &amp; Access</h2>
              </div>
              <div className="space-y-4">
                {accountHelp.map((item) => (
                  <div key={item.title} className="border-b border-black/10 py-5 first:border-t">
                    <h3 className="text-lg font-semibold mb-2">{item.title}</h3>
                    <p className="leading-7 text-[#5d6961]">{item.body}</p>
                  </div>
                ))}
              </div>
            </section>

            <section id="garments-images" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <Upload className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">Garments &amp; Images</h2>
              </div>
              <div className="space-y-4">
                {garmentHelp.map((item) => (
                  <div key={item.title} className="border-b border-black/10 py-5 first:border-t">
                    <h3 className="text-lg font-semibold mb-2">{item.title}</h3>
                    <p className="leading-7 text-[#5d6961]">{item.body}</p>
                  </div>
                ))}
              </div>
              <div className="mt-8 border-l-4 border-[#31725b] bg-[#eaf0e9] p-5">
                <h3 className="text-lg font-semibold mb-3">How to review a preview</h3>
                <div className="space-y-2 text-[#5d6961]">
                  <p>1. Compare the neckline, sleeves and hem with the original garment.</p>
                  <p>2. Check the color, print and any lettering.</p>
                  <p>3. Look closely at the face, fingers and background for changes.</p>
                  <p>4. Keep the product private if the result misrepresents it.</p>
                </div>
              </div>
            </section>

            <section id="matches-confirmation" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <Code2 className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">Matches &amp; Confirmation</h2>
              </div>
              <div className="space-y-4">
                {mappingHelp.map((item) => (
                  <div key={item.title} className="border-b border-black/10 py-5 first:border-t">
                    <h3 className="text-lg font-semibold mb-2">{item.title}</h3>
                    <p className="leading-7 text-[#5d6961]">{item.body}</p>
                  </div>
                ))}
              </div>
            </section>

            <section id="tryon-results" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <Wand2 className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">Try-On Results</h2>
              </div>
              <div className="space-y-4">
                {tryOnHelp.map((item) => (
                  <div key={item.title} className="border-b border-black/10 py-5 first:border-t">
                    <h3 className="text-lg font-semibold mb-2">{item.title}</h3>
                    <p className="leading-7 text-[#5d6961]">{item.body}</p>
                  </div>
                ))}
              </div>

              <div className="mt-8">
                <Link href="/docs#api-example" className="font-semibold text-[#183f32] underline underline-offset-4">Run the REST API test with curl</Link>
                <p className="mt-2 leading-7 text-[#5d6961]">An approved preview reserves usage. The browser SDK confirms delivery after decoding the image. Direct API clients must confirm separately within five minutes.</p>
              </div>
            </section>

            <section id="integration-help" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <Code2 className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">Integration Help</h2>
              </div>
              <div className="space-y-4 mb-8">
                {integrationTips.map((item) => (
                  <div key={item} className="flex items-start gap-3">
                    <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-[#31725b]" />
                    <p className="leading-7 text-[#5d6961]">{item}</p>
                  </div>
                ))}
              </div>

              <div className="mb-8 border-l-4 border-[#31725b] bg-[#eaf0e9] p-5">
                <h3 className="text-lg font-semibold mb-3">Verify and maintain your store connection</h3>
                <div className="space-y-2 text-[#5d6961]">
                  <p>1. Save your exact store domain in Settings and generate the verification meta tag.</p>
                  <p>2. Add the tag to the head of your storefront homepage.</p>
                  <p>3. Publish the tag and run the verification check in Settings.</p>
                  <p>4. Test an approved product on the verified domain.</p>
                  <p>5. Refresh your catalog when you change products or variants.</p>
                </div>
              </div>

              <div className="mb-8 border-t border-black/10 pt-6">
                <h3 className="text-lg font-semibold mb-3">Browser SDK single-product install</h3>
                <pre tabIndex={0} role="region" aria-label="Code example" className="overflow-x-auto border border-black/10 bg-[#101712] p-5 text-sm leading-7 text-[#d3ddd5]">
{quickStartEmbed}
                </pre>
              </div>

              <div className="mb-8 border-t border-black/10 pt-6">
                <h3 className="text-lg font-semibold mb-3">Browser SDK auto-attach install</h3>
                <pre tabIndex={0} role="region" aria-label="Code example" className="overflow-x-auto border border-black/10 bg-[#101712] p-5 text-sm leading-7 text-[#d3ddd5]">
{autoAttachSnippet}
                </pre>
              </div>

              <div className="border-t border-black/10 pt-6">
                <h3 className="text-lg font-semibold mb-3">Python example for your backend</h3>
                <p className="mb-4 leading-7 text-[#5d6961]">Use a scoped token from the <Link className="underline" href="/docs#api-example">server exchange</Link>, a fresh UUID per try-on and a binary photo file. Collect the adult declaration and photo permission first. If you need to retry, use the same request ID within 24 hours. After delivery, call confirm with the same token, result ID and proof within five minutes. If that call times out, retry only the confirmation.</p>
                <pre tabIndex={0} role="region" aria-label="Code example" className="overflow-x-auto whitespace-pre-wrap border border-black/10 bg-[#101712] p-5 text-sm leading-7 text-[#d3ddd5]">
{pythonExample}
                </pre>
              </div>
            </section>

            <section id="limits-billing" className="scroll-mt-6 border-t border-black/10 py-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <Settings2 className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">Limits &amp; Billing</h2>
              </div>
              <div className="space-y-4 text-[#5d6961]">
                <p>On {monthlyNames}, your widget and API share one allowance. Check <Link href="/pricing" className="underline">Plans and Pricing</Link> for monthly limits.</p>
                <p>A pending preview may reserve one place. Only confirmed deliveries count. Check your dashboard if a total looks wrong.</p>
                <p>Our invitation-only pilot is separate from the planned paid trial. <Link href="/pricing#pilot" className="underline">Compare pilot and trial terms</Link> or <Link href="/pricing#top-ups" className="underline">review planned top-ups</Link>.</p>
                <p>For a {catalog.apiMetered.name} account, check each key’s confirmed usage. For postpaid keys, compare the monthly bill with the previous month’s confirmed deliveries in India time.</p>
              </div>
            </section>

            <section id="contact-support" className="scroll-mt-6 border-t border-black/10 bg-[#eaf0e9] px-5 py-10 md:px-10 md:py-14">
              <div className="flex items-center gap-3 mb-5">
                <LifeBuoy className="h-6 w-6 text-[#31725b]" />
                <h2 className="text-3xl font-semibold">When To Contact Support</h2>
              </div>
              <div className="space-y-4 text-[#536057]">
                <p>Never send passwords, verification codes, API keys or shopper photos.</p>
                <p>Include these details if you have them.</p>
                <div className="space-y-2">
                  {[
                    'your Customer ID from Dashboard or Settings, or your account email if you cannot sign in',
                    'the affected domain',
                    'the garment asset or product identifier',
                    'whether discovery and confirmation already happened',
                    'the exact endpoint that failed',
                    'the error message with personal details and credentials removed',
                    'whether the issue happened on demo, staging, or production',
                  ].map((item) => (
                    <div key={item} className="flex items-start gap-3">
                      <CheckCircle2 className="mt-1 h-5 w-5 shrink-0 text-[#31725b]" />
                      <p>{item}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-3 mt-8">
                <Link href="/contact" className="inline-flex h-12 items-center gap-2 bg-[#183f32] px-5 text-sm font-bold text-white hover:bg-[#245a48]">
                  Contact Support
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link href="/demo" className="inline-flex h-12 items-center gap-2 border border-black/15 bg-white px-5 text-sm font-bold hover:bg-[#f1f4f0]">
                  Open demo
                </Link>
              </div>
            </section>
          </div>
        </div>
      </div>
      <MarketingFooter />
    </main>
  );
}
