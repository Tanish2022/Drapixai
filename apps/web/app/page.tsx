import Link from 'next/link';
import Image from 'next/image';
import type { ReactNode } from 'react';
import { capabilityRows, garmentCredits, shopifySync, shopifyCatalogOnly } from './lib/product-info';
import { pilot, pilotSummary, trialSummary } from './lib/launch-info';
import HomeNavigation, { HomeAction, HomeSdkScriptUrl } from './components/HomeNavigation';
import MarketingFooter from './components/MarketingFooter';
import { ArrowRight, BadgeCheck, BarChart3, Check, Code2, Fingerprint, Gauge, Globe2, ScanLine, ShieldCheck } from 'lucide-react';

const supportedDetails = [
  'Structured collars',
  'Folded cuffs',
  'Checks and prints',
  'Logos and embroidery',
  'Waistbands and hems',
  'Complex sleeves',
  'Dark and white garments',
  'Low-contrast fabrics',
];

const blouseDetails = [
  { label: 'Face + pose', side: 'left', position: 'top-[11%] right-[61%]' },
  { label: 'Collar', side: 'left', position: 'top-[18%] right-[51%]' },
  { label: 'Teal tone', side: 'right', position: 'top-[29%] left-[59%]' },
  { label: 'Sleeve length', side: 'left', position: 'top-[40%] right-[62%]' },
  { label: 'Fabric detail', side: 'right', position: 'top-[35%] left-[61%]' },
  { label: 'Curved hem', side: 'right', position: 'top-[48%] left-[54%]' },
] as const;

const shirtDetails = [
  { label: 'Face + pose', side: 'left', position: 'top-[16%] right-[61%]' },
  { label: 'Collar', side: 'left', position: 'top-[26%] right-[53%]' },
  { label: 'Green tone', side: 'right', position: 'top-[36%] left-[60%]' },
  { label: 'Cuff shape', side: 'left', position: 'top-[68%] right-[72%]' },
  { label: 'Fabric detail', side: 'right', position: 'top-[48%] left-[57%]' },
  { label: 'Hemline', side: 'right', position: 'top-[77%] left-[55%]' },
] as const;

type SkuPhotoProps = {
  sku: string;
  details: readonly { label: string; side: 'left' | 'right'; position: string }[];
  children: ReactNode;
  className?: string;
};

function SkuPhoto({ sku, details, children, className = '' }: SkuPhotoProps) {
  return (
    <figure className={`@container mx-auto w-full max-w-[583px] ${className}`}>
      <div className="relative overflow-hidden border border-black/10 bg-[#dde3de]">
        {children}
        <div className="absolute left-3 top-3 border border-black/10 bg-white px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-[#183f32] shadow-sm">SKU {sku}</div>
        {details.map(({ label, side, position }, index) => {
          const number = String(index + 1).padStart(2, '0');
          const fromLeft = side === 'left';
          return (
            <div key={label} aria-hidden="true" className={`absolute flex h-0 items-center ${position} ${fromLeft ? 'left-2' : 'right-2 flex-row-reverse'}`}>
              <span className="hidden w-28 max-w-[calc(100%_-_1rem)] shrink-0 items-center gap-2 whitespace-nowrap border border-black/10 bg-white px-2 py-1.5 text-xs font-semibold text-[#344038] shadow-sm @min-[26rem]:flex">
                <span className="font-mono text-[#31725b]">{number}</span>{label}
              </span>
              <span className="hidden h-px grow bg-[#183f32]/60 @min-[26rem]:block" />
              <span className={`absolute flex size-6 items-center justify-center rounded-full border border-white bg-[#183f32] font-mono text-[10px] font-bold text-white shadow-sm @min-[26rem]:size-7 ${fromLeft ? 'right-0 translate-x-1/2' : 'left-0 -translate-x-1/2'}`}>{number}</span>
            </div>
          );
        })}
        <div className="absolute bottom-3 right-3 inline-flex items-center gap-2 border border-white/80 bg-[#183f32] px-3 py-2 text-[10px] font-bold uppercase tracking-wide text-white shadow-sm sm:bottom-4 sm:right-4 sm:px-4 sm:text-xs">
          <BadgeCheck aria-hidden="true" className="h-4 w-4" /> DrapixAI Ready
        </div>
      </div>
      <figcaption className="border border-t-0 border-black/10 bg-white px-4 py-3 text-xs font-semibold text-[#344038]">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-[#2b654f]">Illustrative SKU review and readiness badge</span>
        <ol className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 @min-[26rem]:sr-only">
          {details.map(({ label }, index) => (
            <li key={label} className="flex items-baseline gap-1.5">
              <span className="font-mono font-bold text-[#31725b]">{String(index + 1).padStart(2, '0')}</span>
              {label}
            </li>
          ))}
        </ol>
      </figcaption>
    </figure>
  );
}

export default function Home() {
  return (
    <div className="min-h-screen bg-[#f7f8f5] text-[#172019]">
      <HomeNavigation>
      <main id="main-content" tabIndex={-1}>
        <section className="relative overflow-hidden border-b border-black/10 bg-[#f2f4f1]">
          <div className="relative mx-auto grid max-w-[1440px] items-center gap-6 px-5 pb-32 pt-8 sm:gap-10 sm:px-8 sm:pt-16 md:min-h-[680px] md:grid-cols-[1.05fr_0.95fr] md:pb-28 lg:px-12">
            <div className="max-w-[760px]">
              <p className="mb-5 flex items-center gap-3 text-xs font-bold uppercase text-[#2b654f]">
                <span className="h-px w-10 bg-[#2b654f]" />
                For online fashion stores · Private preview
              </p>
              <h1 className="max-w-[620px] text-balance font-serif text-5xl font-normal leading-[0.98] text-[#101712] sm:text-6xl lg:text-[86px]">
                DrapixAI virtual try-on
              </h1>
              <p className="mt-5 sm:mt-7 max-w-[570px] text-lg leading-8 text-[#3f4a42] sm:text-xl">
                Help shoppers see how a garment could look on them. Explore two examples, then see how to test try-on in your store.
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:mt-9 sm:flex-row sm:flex-wrap">
                <HomeAction className="inline-flex h-14 items-center justify-center gap-2 bg-[#183f32] px-7 py-4 font-semibold text-white hover:bg-[#245a48]" signedIn="Open dashboard" guest="See before and after" guestHref="/demo#examples" />
                <Link href="/pricing#monthly-plans" className="inline-flex h-14 items-center justify-center border border-black/20 bg-white/75 px-7 py-4 font-semibold text-[#172019] hover:bg-white">
                  Compare plans
                </Link>
              </div>
              <p className="mt-4 flex items-center gap-2 text-sm font-medium text-[#4d5a50]">
                <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-[#26725a]" />
                View the example without signing in or uploading a photo.
              </p>

            </div>
            <SkuPhoto sku="SH-2071" details={blouseDetails}>
              <Image src="/hero-female-tryon-v2.webp" alt="Woman wearing a teal blouse in an illustrative virtual try-on" width={583} height={777} sizes="(max-width: 768px) 100vw, (max-width: 1200px) 48vw, 42vw" className="h-auto w-full" loading="eager" fetchPriority="high" />
            </SkuPhoto>
          </div>
          <div className="absolute inset-x-0 bottom-0 border-t border-black/10 bg-[rgba(247,248,245,0.96)] backdrop-blur-md">
            <div className="mx-auto grid max-w-[1440px] grid-cols-3 divide-x divide-black/10 px-5 sm:px-8 lg:px-12">
              {capabilityRows.map(([value, label]) => (
                <div key={value} className="py-4 text-center sm:py-5">
                  <p className="text-lg font-bold text-[#172019] sm:text-2xl">{value}</p>
                  <p className="mt-1 text-[10px] uppercase text-[#5d6961] sm:text-xs">{label}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="border-b border-black/10 bg-white">
          <div className="mx-auto grid max-w-[1440px] lg:grid-cols-[0.75fr_1.25fr]">
            <div className="border-b border-black/10 px-5 py-16 sm:px-8 lg:border-b-0 lg:border-r lg:px-12 lg:py-24">
              <p className="text-xs font-bold uppercase text-[#2b654f]">How it works</p>
              <h2 className="mt-5 max-w-md font-serif text-4xl font-normal leading-tight sm:text-5xl">What shoppers see.</h2>
              <p className="mt-6 max-w-lg text-lg leading-8 text-[#59645c]">A shopper can explore a new look before choosing a size.</p>
            </div>
            <div className="grid sm:grid-cols-3">
              {[
                ['01', 'Choose a top', 'The shopper opens try-on from an eligible product page.'],
                ['02', 'Add a photo', 'They choose a front-facing photo and give permission to use it for the preview.'],
                ['03', 'See the look', 'They can compare the AI preview with the product photo and keep shopping.'],
              ].map(([number, title, body]) => (
                <article key={number} className="border-b border-black/10 px-5 py-10 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0 sm:px-7 lg:py-24">
                  <p className="font-mono text-sm text-[#26725a]">{number}</p>
                  <h3 className="mt-10 text-2xl font-bold">{title}</h3>
                  <p className="mt-4 leading-7 text-[#647068]">{body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="border-b border-black/10 bg-[#eef2ec] py-16 lg:py-20" aria-labelledby="product-review-heading">
          <div className="mx-auto grid max-w-[1440px] gap-10 px-5 sm:px-8 lg:grid-cols-[1.1fr_0.9fr] lg:items-center lg:px-12">
            <div>
              <p className="text-xs font-bold uppercase text-[#2b654f]">Product review</p>
              <h2 id="product-review-heading" className="mt-5 font-serif text-4xl leading-tight">Check the preview before publishing.</h2>
              <p className="mt-6 text-lg leading-8 text-[#59645c]">Compare the result with both original photos. If a cuff disappears, a print changes or the shopper’s face looks different, hold the product for review.</p>
              <p className="mt-4 leading-7 text-[#59645c]">AI previews illustrate appearance. They can miss details and cannot predict size or physical fit. Keep your size chart available.</p>
            </div>
            <ul className="divide-y divide-black/10 border-y border-black/10">
              {['Color and fabric texture', 'Print, logo and embroidery', 'Sleeves, collar and hem', 'Face, pose and background'].map((label) => (
                <li key={label} className="flex items-center gap-3 py-4 font-semibold"><ScanLine aria-hidden="true" className="h-5 w-5 shrink-0 text-[#21634e]" />{label}</li>
              ))}
            </ul>
          </div>
        </section>

        <section className="border-b border-black/10 bg-[#172019] py-20 text-white lg:py-28">
          <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
            <div className="grid gap-12 lg:grid-cols-[0.85fr_1.15fr]">
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase text-[#8cd3b3]">Store controls</p>
                <h2 className="mt-5 max-w-lg font-serif text-4xl font-normal leading-tight sm:text-5xl">You decide which products go live.</h2>
                <p className="mt-6 max-w-lg text-lg leading-8 text-[#bdc7bf]">Start with a single product. Review its first preview in private before adding try-on to your store.</p>
                <Link href="/docs" className="mt-8 inline-flex items-center gap-2 border-b border-[#8cd3b3] pb-1 font-semibold text-[#a7dfc4]">Read the integration guide <ArrowRight className="h-4 w-4" /></Link>
              </div>
              <div className="grid border-t border-white/15 sm:grid-cols-2">
                {[
                  { Icon: ScanLine, title: 'Product matching', body: 'Check that each photo matches the exact style and color a shopper selects.' },
                  { Icon: ShieldCheck, title: 'Preview checks', body: 'Automated checks can flag or withhold a result when they detect a problem.' },
                  { Icon: Gauge, title: 'Response time', body: 'Test on your own product pages to see how long shoppers wait for a preview.' },
                  { Icon: Fingerprint, title: 'Shopper privacy', body: 'Shoppers give permission for temporary photo processing. Their photos are never used to train our models.' },
                  { Icon: Globe2, title: 'Storefront styling', body: 'Adapt the try-on widget to your store’s theme and keep checkout on your site.' },
                  { Icon: BarChart3, title: 'Usage tracking', body: 'Check your dashboard for successful try-ons and the remaining monthly allowance.' },
                ].map(({ Icon, title, body }, index) => (
                  <article key={title} className={`border-b border-white/15 py-8 sm:px-7 ${index % 2 === 1 ? 'sm:border-l' : ''}`}>
                    <Icon className="h-5 w-5 text-[#8cd3b3]" />
                    <h3 className="mt-5 text-xl font-bold">{title}</h3>
                    <p className="mt-3 leading-7 text-[#aeb9b1]">{body}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="border-b border-black/10 bg-white py-20 lg:py-28">
          <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
            <div className="grid gap-10 lg:grid-cols-[0.82fr_1.18fr] lg:items-center lg:gap-12">
              <SkuPhoto sku="SH-1042" details={shirtDetails} className="order-2 lg:order-1">
                <Image src="/hero-standard-tryon.webp" alt="Man wearing a green shirt in an illustrative virtual try-on" width={583} height={777} loading="lazy" fetchPriority="low" sizes="(max-width: 1024px) 100vw, 42vw" className="h-auto w-full" />
              </SkuPhoto>
              <div className="order-1 lg:order-2">
                <p className="text-xs font-bold uppercase text-[#2b654f]">Catalog checklist</p>
                <h2 className="mt-5 font-serif text-4xl font-normal leading-tight sm:text-5xl">Which tops should you test first?</h2>
                <p className="mt-6 text-lg leading-8 text-[#59645c]">Pick a bestseller with a distinctive feature, like a folded cuff or stitched logo. These eight details are worth a closer look.</p>
                <div className="mt-8 grid grid-cols-2 border-l border-t border-black/10">
                  {supportedDetails.map((detail, index) => (
                    <div key={detail} className="flex min-h-28 flex-col justify-between gap-5 border-b border-r border-black/10 p-3 sm:p-5">
                      <span className="font-mono text-xs text-[#5d6961]">{String(index + 1).padStart(2, '0')}</span>
                      <span className="text-sm font-bold sm:text-lg">{detail}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="border-b border-black/10 bg-[#f7f8f5] py-20 lg:py-28">
          <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
            <div className="grid gap-12 lg:grid-cols-[0.7fr_1.3fr] lg:items-start">
              <div>
                <p className="text-xs font-bold uppercase text-[#2b654f]">Integration</p>
                <h2 className="mt-5 font-serif text-4xl font-normal leading-tight sm:text-5xl">Add try-on to your store.</h2>
                <h3 className="mt-6 text-lg font-bold">Shopify · Private testing</h3>
                <p className="mt-2 leading-7 text-[#48594e]">{shopifySync} {shopifyCatalogOnly}</p>
                <p className="mt-3 leading-7 text-[#48594e]">When available, setup checks and caches the first eligible tops for reuse. You review the match and approve the preview before publishing.</p>
                <p className="mt-3 text-sm leading-6">{garmentCredits}</p>
                <Link className="mt-2 inline-flex min-h-11 items-center font-semibold underline underline-offset-4" href="/docs#shopify-test">See the three Shopify steps</Link>
              </div>
              <div className="min-w-0">
                <h3 className="mb-2 text-lg font-bold">Not on Shopify? Upload garments manually</h3>
                <p className="mb-4 leading-7 text-[#48594e]">Follow these steps for a custom storefront or app. Use the web SDK or REST API to connect your store.</p>
                <div className="border-t border-black/15">
                  {[
                    ['01', 'Add a product', 'Choose a garment family, enter your store SKU and upload a clear photo of the garment on its own.'],
                    ['02', 'Check the match', 'Guided setup matches an approved photo to your SKU. Check the color and style before a private preview.'],
                    ['03', 'Connect your store', 'Verify your domain. Have your server issue a short-lived token for each approved product. Keep the API key on the server.'],
                  ].map(([number, title, body]) => (
                    <div key={number} className="grid gap-3 border-b border-black/15 py-7 sm:grid-cols-[70px_1fr_1.2fr] sm:gap-6">
                      <span className="font-mono text-sm text-[#26725a]">{number}</span>
                      <h3 className="text-lg font-bold">{title}</h3>
                      <p className="leading-7 text-[#647068]">{body}</p>
                    </div>
                  ))}
                </div>
                <details className="mt-8 bg-[#111713] px-5 text-sm text-[#d8e2da]">
                  <summary className="cursor-pointer py-5 font-semibold text-white">
                    <Code2 aria-hidden="true" className="mx-2 inline-block h-4 w-4 text-[#8cd3b3]" />Storefront SDK example
                  </summary>
                  <pre className="overflow-x-auto border-t border-white/15 py-5" tabIndex={0} role="region" aria-label="SDK installation example">{'<script src="'}<HomeSdkScriptUrl />{`"></script>

<div id="drapixai-container"></div>

<script>
  DrapixAI.init({
    tokenProvider: async function (productId) {
      const response = await fetch('/api/drapixai-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }), credentials: 'same-origin', cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || !payload.token) throw new Error('TOKEN_UNAVAILABLE');
      return payload.token;
    },
    productId: 'confirmed-product-id',
    quality: 'standard',
    garmentType: 'upper'
  });
</script>`}</pre>
                </details>
              </div>
            </div>
          </div>
        </section>

        <section className="bg-[#b8d8c7] py-20 lg:py-24">
          <div className="mx-auto flex max-w-[1440px] flex-col justify-between gap-10 px-5 sm:px-8 lg:flex-row lg:items-end lg:px-12">
            <div className="max-w-3xl">
              <p className="text-xs font-bold uppercase text-[#1f5e46]">Free pilot · By invitation</p>
              <h2 className="mt-5 font-serif text-4xl font-normal leading-tight text-[#102018] sm:text-6xl">Test try-on in your store for {pilot.days} days.</h2>
              <p className="mt-6 max-w-2xl text-lg leading-8 text-[#385345]">{pilotSummary} Waitlisted brands get first consideration.</p>
              <p className="mt-4 max-w-2xl leading-7 text-[#294b3a]">{trialSummary} Enrollment is closed.</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row lg:flex-col">
              <HomeAction className="inline-flex h-14 min-w-56 items-center justify-center gap-2 bg-[#172019] px-7 font-semibold text-white hover:bg-[#26352a]" signedIn="Open dashboard" guest="Compare pilot and trial" guestHref="/pricing#pilot" />
              <a href="https://drapixai.com/" rel="noreferrer" className="inline-flex h-14 min-w-56 items-center justify-center border border-[#172019]/30 px-7 font-semibold text-[#172019] hover:bg-white/30">Join the waitlist</a>
            </div>
          </div>
        </section>
      </main>

      </HomeNavigation>
      <MarketingFooter />
    </div>
  );
}
