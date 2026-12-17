import { monthlyNames, catalog } from './product-info';
// Explicit public discovery inventory. Never derive a sitemap from account routes.
export const DISCOVERY_PAGES = {
  '/trust': { title: 'Trust Center', description: 'How DrapixAI handles shopper photos, merchant account security, API credentials and privacy requests.' },
  '/': { title: 'Virtual Try-On for Fashion Brands', description: 'Explore virtual try-on for your fashion storefront. See which garments DrapixAI supports today and how to prepare your catalog for a preview.' },
  '/virtual-try-on': { title: 'Virtual Try-On: Merchant Guide', description: 'How virtual try-on works for Shopify and custom stores, which garments to evaluate, and what to check before a merchant pilot.' },
  '/pricing': { title: 'Plans and Pricing', description: 'Compare ' + monthlyNames + ' with ' + catalog.apiMetered.name + ' pricing for virtual try-on. Check trial terms, monthly limits and what counts as a billable result.' },
  '/docs': { title: 'Developer Quickstart', description: 'Prepare a product, request a scoped storefront token and review the DrapixAI Standard virtual try-on integration.' },
  '/help': { title: 'Merchant Help', description: 'Set up your first product, resolve photo upload errors, connect your store and check how DrapixAI counts try-ons.' },
  '/contact': { title: 'Contact', description: 'Contact DRAPIXAI SOFTWARE SOLUTIONS LLP in Ahmedabad, India for merchant enquiries, support, billing or privacy requests.' },
  '/privacy': { title: 'Privacy Policy', description: 'Read how DrapixAI handles account data, shopper photos, consent, retention and privacy requests.' },
  '/terms': { title: 'Terms of Service', description: 'Read the current terms governing access to and use of DrapixAI.' },
  '/cookies': { title: 'Cookie and Data Usage Notice', description: 'Understand DrapixAI session storage, optional analytics, external video and privacy controls.' },
  '/refund-policy': { title: 'Refund and Cancellation Policy', description: 'Review subscription cancellation, incorrect-charge refunds and applicable statutory rights for DrapixAI.' },
} as const;

export function discoveryPage(pathname: string) {
  return Object.hasOwn(DISCOVERY_PAGES, pathname)
    ? DISCOVERY_PAGES[pathname as keyof typeof DISCOVERY_PAGES] : undefined;
}
