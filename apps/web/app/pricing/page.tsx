import { trialAvailability, trialPrice, trialTerms } from '@/app/lib/trial-offer';
import planCatalog from '../../../api/src/lib/public-plan-catalog.json';
import Link from 'next/link';
import { Check, Mail } from 'lucide-react';
import MarketingFooter from '../components/MarketingFooter';
import MarketingNav from '../components/MarketingNav';

const paidPlans = [
  {
    name: 'Starter',
    ...planCatalog.starter,
    description: 'For small brands validating demand on a focused group of live product pages.',
    features: ['Upper-body only', 'Shared SDK + REST API quota', 'Standard quality mode', 'Usage API + quality headers', '1 production domain', 'Email support'],
  },
  {
    name: 'Growth',
    ...planCatalog.growth,
    description: 'For growing stores that have proven shopper usage and need stronger unit economics.',
    features: ['Upper-body only', 'Shared SDK + REST API quota', 'Standard quality mode', 'Usage API + quality headers', 'Advanced analytics', 'Priority email support'],
  },
];

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-[#f7f8f5] text-[#172019]">
      <MarketingNav active="pricing" />

      <main>
        <section className="border-b border-black/10 bg-white">
          <div className="mx-auto grid max-w-[1440px] lg:grid-cols-[1.15fr_0.85fr]">
            <div className="px-5 py-16 sm:px-8 lg:border-r lg:border-black/10 lg:px-12 lg:py-24">
              <p className="text-xs font-bold uppercase text-[#2b654f]">Pricing</p>
              <h1 className="mt-5 max-w-4xl font-serif text-5xl font-normal leading-[1.02] sm:text-6xl lg:text-7xl">Try DrapixAI on your own products.</h1>
              <p className="mt-7 max-w-2xl text-lg leading-8 text-[#59645c]">Choose a monthly storefront plan or pay per successful try-on in your app. Starter and Growth offer a 10-day paid trial before monthly renewal.</p>
            </div>
            <div id="paid-trial" className="scroll-mt-24 flex flex-col justify-between border-t border-black/10 bg-[#b8d8c7] px-5 py-10 sm:px-8 lg:border-t-0 lg:px-12 lg:py-16">
              <p className="text-sm font-bold uppercase text-[#1e5b44]">10-day paid trial</p>
              <div className="mt-12">
                <p className="font-serif text-7xl leading-none text-[#102018]">{trialPrice}</p>
                <p className="mt-3 text-xl font-bold">One invoice for the full 10 days</p>
                <p className="mt-4 max-w-md leading-7 text-[#385345]">{trialTerms}</p>
              </div>
              <p className="mt-8 font-semibold text-[#183f32]">{trialAvailability}</p>
              <Link href="/subscription#secure-billing-heading" prefetch={false} className="mt-3 inline-flex min-h-11 w-fit items-center font-semibold text-[#183f32] underline underline-offset-4">View Razorpay test billing options</Link>
            </div>
          </div>
        </section>

        <section className="border-b border-black/10 py-16 lg:py-24">
          <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
            <div className="flex flex-col justify-between gap-5 border-b border-black/15 pb-8 md:flex-row md:items-end">
              <div>
                <p className="text-xs font-bold uppercase text-[#2b654f]">Storefront + API plans</p>
                <h2 className="mt-4 font-serif text-4xl font-normal sm:text-5xl">One quota. Two integration paths.</h2>
              </div>
              <p className="max-w-lg text-sm leading-6 text-[#667168]">The storefront SDK and REST API draw from the same monthly quota. Every plan uses the same Standard generation pipeline.</p>
            </div>

            <div className="mt-8 grid gap-5 md:grid-cols-2">
              {paidPlans.map((plan) => (
                <article key={plan.name} className="flex flex-col border border-black/12 bg-white">
                  <div className="flex items-center justify-between border-b border-black/10 px-6 py-5 sm:px-8">
                    <div>
                      <h3 className="text-2xl font-bold">{plan.name}</h3>
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col p-6 sm:p-8">
                    <p className="text-2xl font-bold text-[#183f32]">₹{(plan.monthlyAmountMinor.INR / 100).toLocaleString('en-IN')} or US${(plan.monthlyAmountMinor.USD / 100).toLocaleString('en-US')} <span className="whitespace-nowrap text-sm font-normal">per month</span></p>
                    <p className="mt-2 font-bold text-[#1f684e]">{plan.quota.toLocaleString('en-US')} successful try-ons / month</p>
                    <p className="mt-6 min-h-20 text-sm leading-6 text-[#68736b]">{plan.description}</p>
                    <ul className="mt-6 flex-1 space-y-4 border-t border-black/10 pt-6">
                      {plan.features.map((feature) => (
                        <li key={feature} className="flex items-start gap-3 text-sm leading-6 text-[#4e5a51]"><Check className="mt-1 h-4 w-4 flex-none text-[#26725a]" />{feature}</li>
                      ))}
                    </ul>
                  </div>
                </article>
              ))}
            </div>

            <article id="pay-as-you-go-api" className="mt-6 border border-black/15 bg-white p-6 sm:p-8">
              <h3 className="text-2xl font-bold">Pay-as-you-go API</h3>
              <p className="mt-2 text-2xl font-bold text-[#183f32]">₹{planCatalog.apiMetered.unitAmountMinor / 100} per successful try-on</p>
              <p className="mt-3 max-w-3xl leading-7">For third-party apps using approved upper-body garments. No subscription or prepaid pack required. Your bill is issued on the 1st of each month (India time) for the previous month’s successful results. Zero usage costs ₹0.</p>
              <Link href="/subscription#metered-api" className="mt-3 inline-flex min-h-11 items-center font-semibold underline">View API billing</Link>
            </article>
            <div className="mt-12 border-y border-black/15">
              <div className="grid lg:grid-cols-[0.8fr_1.2fr]">
                <div className="border-b border-black/10 py-8 lg:border-b-0 lg:border-r lg:pr-10">
                  <p className="text-xs font-bold uppercase text-[#2b654f]">API usage rules</p>
                  <h3 className="mt-4 font-serif text-3xl">Pay for results, not rejected attempts.</h3>
                  <p className="mt-4 text-sm leading-7 text-[#667168]">At launch, monthly quota is prepaid and stops cleanly when exhausted. DrapixAI does not add automatic overage charges.</p>
                </div>
                <dl className="grid sm:grid-cols-2">
                  {[
                    ['Counted once', 'The first successful, publishable HTTP 200 try-on result.'],
                    ['Not counted', 'HTTP 422 quality rejection, validation error, or failed generation.'],
                    ['Privacy-safe retries', 'A duplicate idempotency key never regenerates or consumes quota; shopper preview bytes are not retained.'],
                    ['Free API operations', 'Token exchange, usage reads, webhooks, and OpenAPI access.'],
                  ].map(([title, body]) => (
                    <div key={title} className="border-b border-black/10 py-6 sm:px-7 sm:odd:border-r sm:[&:nth-last-child(-n+2)]:border-b-0">
                      <dt className="font-bold">{title}</dt>
                      <dd className="mt-2 text-sm leading-6 text-[#667168]">{body}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </div>
          </div>
        </section>

        <section className="border-b border-black/10 bg-white">
          <div className="mx-auto grid max-w-[1440px] lg:grid-cols-2">
            <div className="border-b border-black/10 px-5 py-14 sm:px-8 lg:border-b-0 lg:border-r lg:px-12 lg:py-20">
              <h2 className="font-serif text-4xl font-normal">Which garments can I try?</h2>
              <p className="mt-5 max-w-xl text-lg leading-8 text-[#59645c]">Standard previews use approved tops. Selected bottoms are available for private testing when the beta is enabled. Dresses and other one-piece garments are in development.</p>
            </div>
            <div className="bg-[#172019] px-5 py-14 text-white sm:px-8 lg:px-12 lg:py-20">
              <p className="text-xs font-bold uppercase text-[#8cd3b3]">Enterprise</p>
              <h2 className="mt-5 font-serif text-4xl font-normal">Custom volume and onboarding.</h2>
              <p className="mt-5 max-w-xl text-lg leading-8 text-[#bdc7bf]">Talk to sales about upper-body, lower-body, and full-body customization for your catalog. We can also help plan multi-store rollouts and dedicated capacity for 100,000+ monthly try-ons.</p>
              <div className="mt-8 grid gap-3 sm:grid-cols-2">
                {['Custom usage allocation', 'Commercial onboarding', 'Priority solution design', 'Private support workflow'].map((feature) => (
                  <span key={feature} className="flex items-center gap-2 border-t border-white/15 py-3 text-sm text-[#d4ddd6]"><Check className="h-4 w-4 text-[#8cd3b3]" />{feature}</span>
                ))}
              </div>
              <a href="mailto:support@drapixai.com?subject=DrapixAI%20Enterprise%20Sales%20Inquiry" className="mt-8 inline-flex h-12 items-center gap-2 border border-white/30 px-5 font-semibold hover:bg-white/10"><Mail className="h-4 w-4" />Contact sales</a>
            </div>
          </div>
        </section>

        <section className="bg-[#eef2ec] py-16 lg:py-20">
          <div className="mx-auto grid max-w-[1440px] gap-px border border-black/10 bg-black/10 sm:grid-cols-3">
            {[
              ['Trial allowance', `Up to ${planCatalog.trial.quota} successful try-ons during the 10-day trial, shared across your storefront and API.`],
              ['One quality mode', 'Starter and Growth both use Standard quality.'],
              ['Monthly renewal', 'Cancel before the trial ends to avoid the first monthly charge.'],
            ].map(([title, body]) => (
              <div key={title} className="bg-[#eef2ec] p-6 sm:p-8"><h3 className="text-lg font-bold">{title}</h3><p className="mt-3 leading-7 text-[#647068]">{body}</p></div>
            ))}
          </div>
        </section>
      </main>

      <MarketingFooter />
    </div>
  );
}
