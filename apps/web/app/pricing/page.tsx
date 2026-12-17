import { trialAvailability, trialDays, trialPrice, trialTerms } from '@/app/lib/trial-offer';
import { catalog as planCatalog, monthlyPlans, monthlyNames, storefrontScope, qualityName, garmentSummary, pricePair, inr } from '../lib/product-info';
import Link from 'next/link';
import { Check, Mail } from 'lucide-react';
import MarketingFooter from '../components/MarketingFooter';
import MarketingNav from '../components/MarketingNav';
import QualityComparison from './QualityComparison';
import MonthlyEstimate from './MonthlyEstimate';

const exampleTryOns = 100;
const apiRate = planCatalog.apiMetered.unitAmountMinor;

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-[#f7f8f5] text-[#172019]">
      <MarketingNav active="pricing" />

      <main>
        <section className="border-b border-black/10 bg-white">
          <div className="mx-auto grid max-w-[1440px] lg:grid-cols-[1.15fr_0.85fr]">
            <div className="px-5 py-16 sm:px-8 lg:border-r lg:border-black/10 lg:px-12 lg:py-24">
              <p className="text-xs font-bold uppercase text-[#2b654f]">Pricing</p>
              <h1 className="mt-5 max-w-4xl font-serif text-5xl font-normal leading-[1.02] sm:text-6xl lg:text-7xl">Virtual try-on pricing.</h1>
              <p className="mt-7 max-w-2xl text-lg leading-8 text-[#59645c]">Choose a monthly plan for your storefront or pay per successful try-on in your app without a subscription.</p>
            </div>
            <div id="paid-trial" className="scroll-mt-24 flex flex-col justify-between border-t border-black/10 bg-[#b8d8c7] px-5 py-10 sm:px-8 lg:border-t-0 lg:px-12 lg:py-16">
              <p className="text-sm font-bold uppercase text-[#1e5b44]">{trialDays}-day paid trial</p>
              <div className="mt-12">
                <p className="font-serif text-7xl leading-none text-[#102018]">{trialPrice}</p>
                <p className="mt-3 text-xl font-bold">One invoice for up to {planCatalog.trial.quota} successful try-ons</p>
                <p className="mt-4 max-w-md leading-7 text-[#385345]">{trialTerms}</p>
              </div>
              <p className="mt-8 font-semibold text-[#183f32]">{trialAvailability}</p>
              <Link href="/refund-policy" className="mt-3 inline-flex min-h-11 w-fit items-center font-semibold text-[#183f32] underline underline-offset-4">Cancellation and refund policy</Link>
            </div>
          </div>
        </section>

        <section id="monthly-plans" aria-labelledby="monthly-plans-title" className="scroll-mt-20 border-b border-black/10 py-10 lg:py-16">
          <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
            <div className="flex flex-col justify-between gap-5 border-b border-black/15 pb-8 md:flex-row md:items-end">
              <div>
                <p className="text-xs font-bold uppercase text-[#2b654f]">Storefront + API</p>
                <h2 id="monthly-plans-title" className="mt-4 font-serif text-4xl font-normal sm:text-5xl">Compare monthly plans.</h2>
              </div>
              <div className="max-w-lg text-sm leading-6 text-[#4d5a50]">
                <p>Your storefront and API share one monthly allowance. Each successful {qualityName} try-on counts once.</p>
                <p className="mt-2">{trialAvailability} <Link className="font-semibold text-[#183f32] underline underline-offset-4" href="#paid-trial">Read trial terms</Link></p>
                <a className="mt-2 inline-block font-semibold text-[#183f32] underline underline-offset-4" href="#calculator">Estimate your monthly cost</a>
              </div>
            </div>

            <QualityComparison>
            <div className="mt-8 grid gap-5 md:grid-cols-2">
              {monthlyPlans.map((plan) => (
                <article key={plan.key} className="flex flex-col border border-black/12 bg-white">
                  <div className="flex items-center justify-between border-b border-black/10 px-6 py-5 sm:px-8">
                    <div>
                      <h3 className="text-2xl font-bold">{plan.name}</h3>
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col p-6 sm:p-8">
                    <p className="text-2xl font-bold text-[#183f32]">{pricePair(plan.monthlyAmountMinor)} <span className="whitespace-nowrap text-sm font-normal">per month</span></p>
                    <p className="mt-2 font-bold text-[#1f684e]">{plan.quota.toLocaleString('en-US')} successful try-ons / month</p>
                    <p className="mt-6 min-h-20 text-sm leading-6 text-[#68736b]">{plan.description}</p>
                    <ul className="mt-6 flex-1 space-y-4 border-t border-black/10 pt-6">
                      {[storefrontScope + ' only', ...plan.features].map((feature) => (
                        <li key={feature} className="flex items-start gap-3 text-sm leading-6 text-[#4e5a51]"><Check className="mt-1 h-4 w-4 flex-none text-[#26725a]" />{feature}</li>
                      ))}
                    </ul>
                    <Link href={`/auth/register?plan=${plan.key}`} className="mt-7 inline-flex min-h-12 items-center justify-center bg-[#183f32] px-5 py-3 text-sm font-bold text-white hover:bg-[#245a48]">Continue with {plan.name}</Link>
                  </div>
                </article>
              ))}
            </div>

            <p className="mt-5 text-sm leading-6 text-[#4d5a50]">
              Choosing a plan sets a preference only. No payment or trial starts at signup.{' '}
              <Link href="/auth/register" className="font-semibold text-[#183f32] underline underline-offset-4">Create a workspace without choosing a plan</Link>
            </p>
            </QualityComparison>
            <MonthlyEstimate />
            <article id="pay-as-you-go-api" className="mt-6 border border-black/15 bg-white p-6 sm:p-8">
              <h3 className="text-2xl font-bold">{planCatalog.apiMetered.name}</h3>
              <p className="mt-2 text-2xl font-bold text-[#183f32]">{inr(apiRate)} per successful try-on</p>
              <p className="mt-3 max-w-3xl leading-7">For apps using approved tops. No subscription or prepayment. On the first of each month (India time), we bill for the previous month’s successful results. If none succeed, you pay ₹0.</p>
              <Link prefetch={false} href="/subscription#metered-api" className="mt-3 inline-flex min-h-11 items-center font-semibold underline">View API billing</Link> <span className="text-sm text-[#4d5a50]">(sign-in required)</span>
            </article>
            <div className="mt-12 border-y border-black/15">
              <div className="grid lg:grid-cols-[0.8fr_1.2fr]">
                <div className="border-b border-black/10 py-8 lg:border-b-0 lg:border-r lg:pr-10">
                  <p className="text-xs font-bold uppercase text-[#2b654f]">Usage rules</p>
                  <h3 className="mt-4 font-serif text-3xl">What counts as a try-on?</h3>
                  <p className="mt-4 text-sm leading-7 text-[#667168]">{monthlyNames} are prepaid. When you reach your monthly limit, try-ons pause without automatic overage charges.</p>
                </div>
                <dl className="grid sm:grid-cols-2">
                  {[
                    ['Counted once', 'The first successful, publishable HTTP 200 try-on result.'],
                    ['Not counted', 'Invalid uploads, failed generations and results rejected by quality checks (HTTP 422).'],
                    ['Duplicate requests', 'Retries with the same idempotency key are free. They cannot replay the image because shopper preview bytes are not retained.'],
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
              <p className="mt-5 max-w-xl text-lg leading-8 text-[#59645c]">{garmentSummary}</p>
            </div>
            <div className="bg-[#172019] px-5 py-14 text-white sm:px-8 lg:px-12 lg:py-20">
              <p className="text-xs font-bold uppercase text-[#8cd3b3]">{planCatalog.enterprise.name}</p>
              <h2 className="mt-5 font-serif text-4xl font-normal">Need a custom plan?</h2>
              <p className="mt-5 max-w-xl text-lg leading-8 text-[#bdc7bf]">{planCatalog.enterprise.description}</p>
              <div className="mt-8 grid gap-3 sm:grid-cols-2">
                {planCatalog.enterprise.features.map((feature) => (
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
              ['Trial allowance', 'Storefront and API previews share the trial allowance.'],
              [planCatalog.apiMetered.name + ' example', `${exampleTryOns} successful API try-ons cost ${inr(exampleTryOns * apiRate)} without a subscription.`],
              ['Cancellation', 'Cancel before the trial ends to avoid the first monthly charge.'],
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
