import Link from 'next/link';
import { garmentCredits, shopifyApproval, shopifyCache, shopifyCatalogOnly, shopifySync } from '../lib/product-info';

const steps = [
  ['Connect Shopify', 'Install the app and confirm your store. In the Shopify Theme Editor, open a draft product template and choose Add block → Apps → DrapixAI Try-On.'],
  ['Auto-sync eligible garments', shopifySync + ' ' + shopifyCatalogOnly],
  ['Auto-cache for try-on', shopifyCache + ' Choose “Prepare next batch” for more tops.'],
];

const link = 'inline-flex min-h-11 items-center font-semibold underline underline-offset-4';

export default function ShopifySetupSteps({ page }: { page: 'dashboard' | 'onboarding' | 'setup' | 'connect' | 'docs' }) {
  return (
    <div className="@container my-5 text-sm leading-6">
      <ol role="list" aria-label="From Shopify to storefront try-on" className="grid gap-5 border-y py-5 @3xl:grid-cols-3">
        {steps.map(([title, body], index) => (
          <li key={title}>
            <span aria-hidden="true" className="mr-2 inline-flex size-6 items-center justify-center rounded-full bg-[#183f32] text-xs font-bold text-white">{index + 1}</span>
            <strong>{title}</strong>
            <p className="mt-2">{body}</p>
          </li>
        ))}
      </ol>
      <p className="mt-4">{shopifyApproval}</p>
      <p className="mt-2">{garmentCredits}</p>
      {page !== 'connect' && <div className="mt-2 flex flex-wrap gap-x-5">
        {page === 'dashboard' && <Link prefetch={false} href="/sdk-install" className={link}>Open Shopify setup</Link>}
        <Link prefetch={false} href="/shopify/connect" className={link}>Shopify connection guide</Link>
      </div>}
      <p className="mt-2 font-bold">Not on Shopify? Upload garments manually</p>
      <div className="flex flex-wrap gap-x-5">
        {page === 'onboarding' ? <span className="py-2">Add one product below</span> :
          <Link prefetch={false} href="/onboarding" className={link}>Add one product</Link>}
        <Link prefetch={false} href="/dashboard#catalog-import" className={link}>Import a CSV in the dashboard</Link>
      </div>
    </div>
  );
}
