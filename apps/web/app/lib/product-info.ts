import catalog, { bottomsBeta, monthlyPlans, standardQuality } from '../../../api/src/lib/product-catalog';
export { catalog, bottomsBeta, monthlyPlans };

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
export const topInstructions = `Choose a supported product type (${list(readyTops)}).`;
const status = (value: string) => value === 'private_beta' ? 'Private beta'
  : value === 'development' ? 'In development' : 'Unavailable';
export const capabilityRows = [
  ['Tops', `${qualityName} preview`],
  ['Bottoms', status(model.bottoms.status)],
  ['Dresses', status(model.dresses.status)],
];

export const bottomsSummary = bottomsBeta
  ? 'Selected bottoms require private beta access and individual approval.'
  : `Bottoms are ${status(model.bottoms.status).toLowerCase()}.`;
export const garmentSummary = `${qualityName} previews support approved tops. ${bottomsSummary} Dresses and other one-piece garments are ${status(model.dresses.status).toLowerCase()}.`;
export const garmentReview = [
  betaTops.length ? `Beta categories requiring extra review include ${list(betaTops)}.` : '',
  `Unsupported product types include ${list(Object.values(model.excluded))}.`,
].filter(Boolean).join(' ');

export function uploadCategories(type: 'upper' | 'lower', enabled: string[] = []) {
  const categories = type === 'upper'
    ? [...readyTops.map(value => ({ value, label: value })),
      ...betaTops.map(value => ({ value, label: value + ' (beta)' }))]
    : Object.entries(model.bottoms.categories)
      .filter(([key]) => bottomsBeta && enabled.includes(key))
      .map(([, value]) => ({ value, label: value + ' (private beta)' }));
  return [{ value: '', label: 'Auto-detect from file name' }, ...categories];
}
