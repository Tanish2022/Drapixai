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
export const garmentSummary = `You can add ${catalogFamilies} to your catalog. ${qualityName} previews support approved tops. ${bottomsSummary} One-piece previews are ${status(model.dresses.status).toLowerCase()}.`;
export const garmentReview = [
  betaTops.length ? `Items that need extra review include ${list(betaTops)}.` : '',
  'Long kurtas are excluded.', unsupportedGarmentNotice,
].filter(Boolean).join(' ');
export const singleSetup = 'In Onboarding, enter the SKU and upload one photo. Keep the page open. We check for a minute and match the photo to that SKU as soon as it’s approved. If review takes longer, refresh progress. Confirm bulk matches yourself.';
export const shopifySetup = 'When you connect Shopify, DrapixAI syncs eligible tops. Open Shopify setup to prepare up to five eligible tops automatically when preparation is available. Review the matches before adding the button to your theme. Nothing is published automatically.';

export function uploadCategories(type: GarmentFamily) {
  return Object.entries(familyCategories[type]).map(([key, value]) => ({
    value, label: type === 'upper' && Object.hasOwn(model.tops.beta, key) ? value + ' (beta)' : value,
  }));
}
