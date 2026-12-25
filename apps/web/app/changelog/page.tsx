import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Check, FileCode2, ShieldCheck } from 'lucide-react';
import MarketingFooter from '@/app/components/MarketingFooter';
import MarketingNav from '@/app/components/MarketingNav';

export const metadata: Metadata = {
  title: 'Changelog',
  description: 'DrapixAI product, SDK, quality, and platform updates.',
};

const releases = [
  {
    date: 'December 2026',
    title: 'Merchant preview and billing guide',
    status: 'Private preview',
    items: [
      'Pricing now explains the free brand pilot and the separate public trial. Enrollment remains closed.',
      'Compare Standard and HD credit usage before buying a top-up. HD prices and generation times still need testing.',
      'The developer guide shows how to confirm delivery and retry a confirmation without generating another preview.',
      'The Trust Center explains photo handling and the safeguards still required before shoppers can participate.',
    ],
  },
  {
    date: 'October 2026',
    title: 'Pre-launch preparation',
    status: 'Preparation',
    items: [
      'Merchant onboarding, account terms and review interfaces implemented locally.',
      'Local tests for Shopify sync recovery, uninstall boundaries and preparation queues.',
      'Privacy choices and private-by-default search indexing controls.',
      'Integration documentation and service-readiness interface prepared for testing.',
      'Target-workstation quality, direct/SDK parity and capacity verification remain pending.',
      'Live Shopify installation, staging operations, rights clearance and independent assessment remain pending.',
    ],
  },
  {
    date: 'Next',
    title: 'Shopify conversion attribution',
    status: 'Planned',
    items: [
      'Try-on to add-to-cart and order attribution.',
      'Variant-aware conversion reporting and merchant cohort analytics.',
    ],
  },
];

export default function ChangelogPage() {
  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[#fbfcf9] text-[#172019]">
      <MarketingNav />
      <section className="border-b border-black/10">
        <div className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 md:py-24 lg:px-12">
          <p className="text-xs font-bold uppercase text-[#31725b]">Product updates</p>
          <h1 className="mt-5 max-w-3xl font-serif text-5xl leading-[1.02] text-[#101712] sm:text-6xl">What changed, and why it matters.</h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-[#5d6961]">Preparation updates and planned work. A local implementation is not a public release or verified production performance.</p>
        </div>
      </section>

      <section className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12">
        <div className="space-y-14">
          {releases.map((release) => (
            <article key={release.title} className="grid gap-8 border-t border-black/10 pt-8 lg:grid-cols-[220px_1fr]">
              <div>
                <p className="text-sm font-semibold text-[#68736b]">{release.date}</p>
                <span className={`mt-4 inline-flex border px-3 py-1 text-xs font-bold ${release.status === 'Current' ? 'border-[#9bb6a8] bg-[#eaf0e9] text-[#183f32]' : 'border-black/15 text-[#68736b]'}`}>{release.status}</span>
              </div>
              <div>
                <h2 className="text-3xl font-semibold">{release.title}</h2>
                <ul className="mt-7 grid gap-x-10 gap-y-4 md:grid-cols-2">
                  {release.items.map((item) => <li key={item} className="flex gap-3 text-sm leading-6 text-[#5d6961]"><Check className="mt-1 h-4 w-4 shrink-0 text-[#31725b]" /><span>{item}</span></li>)}
                </ul>
              </div>
            </article>
          ))}
        </div>

        <div className="mt-16 grid border-y border-black/10 sm:grid-cols-2 sm:divide-x sm:divide-black/10">
          <Link href="/docs" className="flex items-center justify-between gap-3 border-b border-black/10 py-6 font-bold hover:text-[#31725b] sm:border-b-0 sm:pr-8"><span className="flex items-center gap-3"><FileCode2 className="h-5 w-5 text-[#31725b]" />Developer quickstart</span><ArrowRight className="h-4 w-4" /></Link>
          <Link href="/status" className="flex items-center justify-between gap-3 py-6 font-bold hover:text-[#31725b] sm:pl-8"><span className="flex items-center gap-3"><ShieldCheck className="h-5 w-5 text-[#31725b]" />Service status</span><ArrowRight className="h-4 w-4" /></Link>
        </div>
      </section>
      <MarketingFooter />
    </main>
  );
}
