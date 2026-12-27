import { garmentSummary, garmentReview, singleSetup, shopifySetup, garmentCredits } from '../lib/product-info';
import Link from 'next/link';
import MarketingNav from '../components/MarketingNav';
import MarketingFooter from '../components/MarketingFooter';
import StructuredData from '../components/StructuredData';
import discoveryPolicy from '../lib/discovery-policy.cjs';

const questions = [
  { id: 'examples', question: 'Can I see a preview without uploading a photo?', answer: 'Yes. The demo includes a green shirt comparison and a teal blouse result. The gallery works even when live try-on is unavailable and uses no credits.' },
  { id: 'costs', question: 'Do rejected previews count toward my limit?', answer: 'No. An approved preview counts once after delivery is confirmed. Invalid photos, failed generations and quality rejections do not count. Reuse the same idempotency key when retrying an API request.' },
  { id: 'what-is-virtual-try-on', question: 'What is virtual try-on?', answer: 'A shopper selects a product and supplies a photo. AI generates a preview of the person wearing the item. Shoppers still need your size chart to choose a size.' },
  { id: 'supported-garments', question: 'Which garments can my store evaluate?', answer: garmentSummary + ' ' + garmentReview },
  { id: 'first-product', question: 'How do I add my first product?', answer: singleSetup },
  { id: 'shopify', question: 'How does Shopify sync my catalog?', answer: shopifySetup + ' ' + garmentCredits },
  { id: 'custom-store', question: 'Can a custom website integrate DrapixAI?', answer: 'Yes. Verify the domain and confirm each product photo. Your server keeps the API key and gives the web widget a short-lived token for the selected product.' },
  { id: 'garment-images', question: 'How should a brand prepare its garment images?', answer: 'Use a photo you have permission to publish. Show the entire garment on a plain background without a model or other items.' },
  { id: 'quality', question: 'Does a quality score guarantee an accurate result?', answer: 'No. A check can miss a changed print or a missing cuff. Compare the preview with both photos and check the wearer’s face, hands and pose.' },
  { id: 'photos', question: 'What should shoppers know before uploading a photo?', answer: 'Explain how the photo will be used, link to the privacy notice and get permission before upload. Keep photos out of analytics and support messages.' },
  { id: 'pilot', question: 'How do I join and prepare for the pilot?', answer: 'Join the waitlist for an invitation. Signing up does not reserve a founder discount. Choose a few garments, confirm image rights and assign a reviewer. Contact support before connecting a live store. Your staff tests first. Shoppers can participate only after approval.' },
] as const;

export default function MerchantGuide() {
  const origin = discoveryPolicy.PUBLIC_ORIGIN;
  return (
    <div className="min-h-screen bg-[#fbfcf9] text-[#172019]">
      <MarketingNav />
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-5 py-12 sm:px-8 sm:py-20">
        <StructuredData data={{ '@context': 'https://schema.org', '@graph': [
          { '@type': 'WebPage', '@id': `${origin}/virtual-try-on#page`, url: `${origin}/virtual-try-on`,
            name: 'Virtual Try-On: Merchant Guide', inLanguage: 'en',
            description: 'A guide to garment categories, product evaluation, storefront integration and pilot preparation.',
            isPartOf: { '@id': `${origin}/#website` } },
          { '@type': 'BreadcrumbList', itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'DrapixAI', item: origin },
            { '@type': 'ListItem', position: 2, name: 'Merchant guide', item: `${origin}/virtual-try-on` },
          ] },
        ] }} />
        <nav aria-label="Breadcrumb" className="text-sm text-[#344f40]">
          <Link href="/" className="inline-flex min-h-11 items-center underline underline-offset-4">DrapixAI</Link>
          <span aria-hidden="true"> / </span><span aria-current="page">Merchant guide</span>
        </nav>
        <p className="mt-8 text-sm font-semibold text-[#31725b]">For Shopify and custom fashion stores</p>
        <h1 className="mt-4 font-serif text-4xl leading-tight sm:text-6xl">Virtual try-on: a merchant guide</h1>
        <p className="mt-6 max-w-3xl text-lg leading-8 text-[#48594e]">Use this guide to choose a garment for your first preview, connect your storefront and decide when a product is ready for shoppers.</p>
        <p className="mt-4 text-sm text-[#48594e]">Prepared by DrapixAI · Updated <time dateTime="2026-12-14">14 December 2026</time></p>
        <nav aria-label="Guide questions" className="my-10 border-y border-black/15 py-6">
          <ul className="grid gap-1 sm:grid-cols-2">
            {questions.map(({ id, question }) => <li key={id}><a href={`#${id}`} className="inline-flex min-h-11 items-center py-2 text-sm font-semibold text-[#245b45] underline underline-offset-4">{question}</a></li>)}
          </ul>
        </nav>
        <article>
          {questions.map(({ id, question, answer }) => (
            <section id={id} key={id} className="border-b border-black/15 py-8">
              <h2 className="text-2xl font-semibold leading-snug">{question}</h2>
              <p className="mt-4 max-w-3xl leading-8 text-[#48594e]">{answer}</p>
              {id === 'shopify' && <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/docs#shopify-test">See Shopify setup and caching steps</Link>}
              {id === 'supported-garments' && <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/docs#garment-guide">Check product types and CSV examples</Link>}
              {id === 'first-product' && <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/onboarding">Open guided setup</Link>}
              {id === 'examples' && <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/demo#examples">Compare saved examples</Link>}
              {id === 'costs' && <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/pricing#calculator">Estimate monthly cost</Link>}
              {id === 'photos' && <Link className="inline-flex min-h-11 items-center font-semibold underline" href="/trust">Visit the Trust Center</Link>}
              {id === 'custom-store' && <p className="mt-4"><Link href="/docs" className="inline-flex min-h-11 items-center font-semibold text-[#245b45] underline underline-offset-4">Read the developer quickstart</Link></p>}
              {id === 'photos' && <p className="mt-4"><Link href="/privacy" className="inline-flex min-h-11 items-center font-semibold text-[#245b45] underline underline-offset-4">Read the privacy policy</Link></p>}
            </section>
          ))}
        </article>
        <aside aria-label="Next steps" className="mt-10 border border-black/15 bg-[#f0f4ee] p-6 sm:p-8">
          <h2 className="text-2xl font-semibold">Prepare your store evaluation</h2>
          <p className="mt-3 leading-7 text-[#48594e]">Tell us your storefront platform and the garment categories you want to evaluate. Keep passwords, keys and shopper photos out of the enquiry.</p>
          <div className="mt-5 flex flex-wrap gap-4">
            <Link href="/contact" className="inline-flex min-h-11 items-center bg-[#183f32] px-5 py-3 font-semibold text-white">Contact merchant support</Link>
            <Link href="/help" className="inline-flex min-h-11 items-center px-2 font-semibold text-[#245b45] underline underline-offset-4">Read setup guidance</Link>
            <Link href="/pricing" className="inline-flex min-h-11 items-center px-2 font-semibold text-[#245b45] underline underline-offset-4">Review plans and terms</Link>
          </div>
        </aside>
      </main>
      <MarketingFooter />
    </div>
  );
}
