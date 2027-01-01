import catalog, { familyCategories, garmentFamilies, unsupportedGarmentNotice, type GarmentFamily, bottomsBeta, monthlyPlans, standardQuality } from '../../../api/src/lib/product-catalog';
export { catalog, bottomsBeta, monthlyPlans, garmentFamilies, unsupportedGarmentNotice, type GarmentFamily };
export { catalogOnlyMessage } from '../../../api/src/lib/product-catalog';

export function inr(minor: number) {
  return (minor / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: minor % 100 ? 2 : 0 });
}

export function pricePair(amount: { INR: number; USD: number }) {
  return `${inr(amount.INR)} or US$${(amount.USD / 100).toLocaleString('en-US', { minimumFractionDigits: amount.USD % 100 ? 2 : 0 })}`;
}

const { model } = catalog;
export const storefrontScope = { upper: 'Upper-body' }[model.storefront];
export const monthlyNames = monthlyPlans.map(plan => plan.name).join(' and ');
export const qualityName = standardQuality[0].toUpperCase() + standardQuality.slice(1);
export const readyTops = Object.values(model.tops.ready);
const betaTops = Object.values(model.tops.beta);
const list = (names: string[]) => names.map(name => name.toLowerCase()).join(', ');
export const topInstructions = 'Choose a matching garment family and product type. ' + unsupportedGarmentNotice;
const status = (value: string) => value === 'private_beta' ? 'Private beta'
  : value === 'development' ? 'In development' : 'Unavailable';
export const capabilityRows = [
  ['Tops', `${qualityName} preview`],
  ['Bottoms', status(model.bottoms.status)],
  ['Full Body / One-Pieces', status(model.dresses.status)],
];

export const bottomsSummary = bottomsBeta
  ? 'Selected bottoms require private beta access and individual approval.'
  : `Bottoms are ${status(model.bottoms.status).toLowerCase()}.`;
export const catalogFamilies = Object.values(garmentFamilies).join(', ');
export const garmentSummary = `You can add ${catalogFamilies} to your catalog. ${qualityName} previews support approved tops. Bottoms and one-pieces are catalog only for shoppers. Private tests won’t turn on the try-on button in your store.${bottomsBeta ? '' : ' ' + bottomsSummary}`;
export const garmentReview = [
  betaTops.length ? `Items that need extra review include ${list(betaTops)}.` : '',
  'Long kurtas are excluded.', unsupportedGarmentNotice,
].filter(Boolean).join(' ');
export const singleSetup = 'In Onboarding, enter the SKU and upload one photo. Keep the page open. We check for a minute and match the photo to that SKU as soon as it’s approved. If review takes longer, refresh progress. Confirm bulk matches yourself.';
export const garmentCredits = 'Syncing and caching garments does not use try-on credits. Private previews and shopper try-ons share your allowance. A successful result counts once delivery is confirmed.';
export const shopifySync = `DrapixAI automatically imports eligible ${catalogFamilies}. We skip sarees, dupattas, shawls and other draped or multi-wrap items.`;
export const shopifyCatalogOnly = 'Shopify bottoms and one-pieces stay catalog only until they pass preparation and quality checks.';
export const shopifyCache = 'If preparation is open and no tops are ready, setup checks up to five queued tops automatically when you connect. We save prepared photos in an encrypted garment cache for reuse.';
export const shopifyApproval = 'After photo review, confirm the match and preview it privately. You must approve it before publishing. Nothing goes live automatically.';
export const canMatchProduct = (item: { status?: string }) => item.status !== 'catalog_only' && item.status !== 'archived';
export const shopifySetup = ['Shopify is in private testing. Install the app and confirm your store.', shopifySync, shopifyCatalogOnly, shopifyCache, 'Add the DrapixAI Try-On app block to a draft product template.', shopifyApproval].join(' ');

export function uploadCategories(type: GarmentFamily) {
  return Object.entries(familyCategories[type]).map(([key, value]) => ({
    value, label: type === 'upper' && Object.hasOwn(model.tops.beta, key) ? value + ' (beta)' : value,
  }));
}
