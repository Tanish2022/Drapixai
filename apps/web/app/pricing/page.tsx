import { trialAvailability } from '@/app/lib/trial-offer';
import { deliveryRule, developer, founders, pilot, pilotSummary, publicTrial, topUp } from '../lib/launch-info';
import { catalog as planCatalog, monthlyPlans, monthlyNames, qualityName, pricePair, inr, garmentSummary, unsupportedGarmentNotice, singleSetup, shopifySetup, garmentCredits } from '../lib/product-info';
import Link from 'next/link';
import { Check, Mail } from 'lucide-react';
import MarketingFooter from '../components/MarketingFooter';
import MarketingNav from '../components/MarketingNav';
import QualityComparison from './QualityComparison';
import MonthlyEstimate, { TopUpEstimate } from './MonthlyEstimate';

const exampleTryOns = 100;
const apiRate = planCatalog.apiMetered.unitAmountMinor;

export default function PricingPage() {
  return (
    <div className="min-h-screen bg-[#f7f8f5] text-[#172019]">
      <MarketingNav active="pricing" />

      <main id="main-content" tabIndex={-1}>
        <section id="pilot" className="scroll-mt-24 border-b border-black/10 bg-white">
          <div className="mx-auto grid max-w-[1440px] lg:grid-cols-[1.15fr_0.85fr]">
            <div className="px-5 py-16 sm:px-8 lg:border-r lg:border-black/10 lg:px-12 lg:py-24">
              <p className="text-xs font-bold uppercase text-[#2b654f]">Private preview · Pricing</p>
              <h1 className="mt-5 max-w-4xl font-serif text-5xl font-normal leading-[1.02] sm:text-6xl lg:text-7xl">Virtual try-on pricing.</h1>
              <p className="mt-7 max-w-2xl text-lg leading-8 text-[#59645c]">{pilotSummary}</p>
              <p className="mt-4 max-w-xl leading-7 text-[#425347]">Waitlisted brands get priority. Accept your invitation within {pilot.inviteHours} hours. The pilot starts when your store is ready and never converts to a paid plan automatically.</p>
              <div className="mt-7 flex flex-wrap items-center gap-5">
                <a href="https://drapixai.com/" rel="noreferrer" className="inline-flex min-h-12 items-center bg-[#183f32] px-6 font-semibold text-white hover:bg-[#245a48]">Join the waitlist</a>
                <a href="#monthly-plans" className="inline-flex min-h-11 items-center font-semibold text-[#183f32] underline underline-offset-4">Compare monthly plans</a>
              </div>
            </div>
            <div id="paid-trial" className="scroll-mt-24 flex flex-col justify-between border-t border-black/10 bg-[#b8d8c7] px-5 py-10 sm:px-8 lg:border-t-0 lg:px-12 lg:py-16">
              <p className="text-sm font-bold uppercase text-[#1e5b44]">Planned public trial · {publicTrial.days} days</p>
              <div className="mt-12">
                <p className="font-serif text-7xl leading-none text-[#102018]">{inr(publicTrial.amountMinor.INR)} <span className="font-sans text-xl font-semibold">in India</span></p>
                <p className="mt-2 text-base font-semibold">US${publicTrial.amountMinor.USD / 100} in other supported markets</p>
                <p className="mt-2 text-sm leading-6">Choose from the plans shown at checkout. Each offer lists its billing currency, either INR or USD. Check the currency and renewal amount before you authorize AutoPay.</p>
                <p className="mt-3 text-xl font-bold">Up to {publicTrial.quota} confirmed Standard try-ons</p>
                <p className="mt-4 max-w-md leading-7 text-[#385345]">Choose a plan and authorize AutoPay at checkout. We’ll send the amount and billing date {publicTrial.reminderHours} hours before renewal. Cancel before that date to avoid the monthly charge.</p>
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
                <p className="mt-3 text-sm text-[#4d5a50]">{qualityName} estimates for planning. Final prices and allowances depend on testing.</p>
              </div>
              <div className="max-w-lg text-sm leading-6 text-[#4d5a50]">
                <p>Your storefront and subscription API share one allowance. Choose one quality per subscription. Changes take effect at your next successful renewal.</p>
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
                      {['Approved garments only', ...plan.features].map((feature) => (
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
            <div className="mt-5 divide-y divide-black/15 border-y border-black/15">
              <details id="top-ups" className="scroll-mt-24">
                <summary className="cursor-pointer py-5 text-lg font-semibold text-[#183f32]">What if I run out before renewal?</summary>
                <div className="max-w-3xl space-y-3 pb-6 leading-7 text-[#425347]">
                  <p>Monthly plans renew on their anniversary. When you run out, try-ons pause. Your store stays open. There are no automatic overage charges or early renewals.</p>
                  <p>Planned manual top-ups start at {topUp.minimum} credits. Each confirmed Standard result uses {topUp.standard} credit and HD uses {topUp.hd}. Try a credit amount below.</p>
                  <TopUpEstimate />
                  <p>Credits expire {topUp.days} days after purchase. The earliest expiring allowance is used first. Unused credits carry through renewals and quality changes, but expire permanently when cancelled service ends.</p>
                </div>
              </details>
              <details id="founder-offer" className="scroll-mt-24">
                <summary className="cursor-pointer py-5 text-lg font-semibold text-[#183f32]">Who qualifies for founder pricing?</summary>
                <div className="max-w-3xl space-y-3 pb-6 leading-7 text-[#425347]">
                  <p>At public registration, {founders.slots} places will be offered to verified stores, with waitlisted brands first. Invitations last {founders.inviteHours} hours. Joining a pilot or the waitlist doesn’t reserve a place.</p>
                  <p>The first {founders.slots} eligible waitlist registrations with verified email and a valid store URL qualify for the original {founders.original}% rate in either quality. Later eligible applicants get {founders.standard}% for Standard or {founders.hd}% for HD if a place opens. Your invitation confirms the rate. Discounts last {founders.months} months and exclude top-ups.</p>
                  <p>For Enterprise, the founder rate applies to the whole bundle when it includes GPU rental. On an itemized quote, the discount covers software and management only.</p>
                  <p>Switching quality keeps the original expiry date. Changing plan tiers ends the discount. If you cancel, the discount ends permanently when your paid service ends. A missed renewal has a {founders.graceHours}-hour payment window.</p>
                </div>
              </details>
            </div>
            <article id="pay-as-you-go-api" className="mt-6 border border-black/15 bg-white p-6 sm:p-8">
              <h3 className="text-2xl font-bold">{planCatalog.apiMetered.name}</h3>
              <p className="mt-2 text-2xl font-bold text-[#183f32]">{inr(apiRate)} per successful try-on</p>
              <p className="mt-3 max-w-3xl leading-7">Estimated Standard rate for independent developers and apps. No store or subscription required. Only confirmed deliveries count. Production access is closed.</p>
              <details className="mt-4 max-w-3xl border-t border-black/10">
                <summary className="cursor-pointer py-3 font-semibold text-[#183f32]">How will prepaid and postpaid API keys work?</summary>
                <div className="space-y-3 leading-7 text-[#425347]">
                  <p>Enable two-factor authentication before creating production keys. Choose Standard or HD and a billing method per key, with up to {developer.activeKeys} active keys. Set a monthly spending cap including taxes. Changing billing method requires a new key.</p>
                  <p><strong>Prepaid.</strong> All prepaid keys share one wallet. Add at least {inr(developer.minimumMinor.INR)} in India or US${developer.minimumMinor.USD / 100} internationally. No AutoPay is required. Funds never expire. Eligible refunds are available only on permanent account closure.</p>
                  <p><strong>Postpaid.</strong> Active AutoPay is required. One bill covers all postpaid keys on the first of each month, India time. A failed payment blocks further spending. Limits reset after successful payment and can grow with paid billing history.</p>
                </div>
              </details>
              <Link prefetch={false} href="/subscription" className="mt-3 inline-flex min-h-11 items-center font-semibold underline">View account billing</Link> <span className="text-sm text-[#4d5a50]">(sign-in required)</span>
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
                    ['Counted once', deliveryRule],
                    ['Awaiting confirmation', 'We may hold one try-on from your allowance while we wait for delivery confirmation. An HTTP 200 response alone does not use a credit.'],
                    ['Duplicate requests', 'If your store retries the same API request within 24 hours using the same request ID (idempotency key), you won’t be charged twice. A retry cannot resend the image because shopper preview bytes are not retained.'],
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
              <p className="mt-4 max-w-xl text-sm leading-6">{unsupportedGarmentNotice}</p>
              <p className="mt-4 max-w-xl text-sm font-semibold leading-6">{garmentCredits}</p>
              <details className="mt-5 max-w-xl text-sm leading-6">
                <summary className="cursor-pointer font-semibold underline">How do I add my first product?</summary>
                <p className="mt-3">{shopifySetup}</p>
                <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/docs#shopify-test">See Shopify setup steps</Link>
                <p className="mt-3">{singleSetup}</p>
                <Link className="mt-2 inline-flex min-h-11 items-center font-semibold underline" href="/docs#garment-guide">See the garment guide</Link>
              </details>
            </div>
            <div className="bg-[#172019] px-5 py-14 text-white sm:px-8 lg:px-12 lg:py-20">
              <p className="text-xs font-bold uppercase text-[#8cd3b3]">{planCatalog.enterprise.name}</p>
              <h2 className="mt-5 font-serif text-4xl font-normal">Need a custom plan?</h2>
              <p className="mt-5 max-w-xl text-lg leading-8 text-[#bdc7bf]">{planCatalog.enterprise.description} Your quote will show whether dedicated GPU rental is bundled or billed separately.</p>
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
              ['Trial eligibility', 'One trial per verified store. Subdomains of the same brand share eligibility. Independent Shopify stores can use their own myshopify.com address.'],
              [planCatalog.apiMetered.name + ' example', `${exampleTryOns} successful API try-ons cost ${inr(exampleTryOns * apiRate)} without a subscription.`],
              ['At the trial limit', `After ${publicTrial.quota} confirmed deliveries, try-ons pause. Upgrade early by choice or wait for the scheduled date. Running out never triggers an early charge.`],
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
