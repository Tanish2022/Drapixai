// Shared with Next.js. This module and its JSON must stay public and side-effect free.
import catalog from './public-plan-catalog.json';

export const PUBLIC_PLAN_KEYS = ['starter', 'growth'] as const;
export type PublicPlanKey = typeof PUBLIC_PLAN_KEYS[number];
export const isPublicPlan = (value: unknown): value is PublicPlanKey =>
  PUBLIC_PLAN_KEYS.some(key => key === value);
export const currencies = ['INR', 'USD'] as const;
export type BillingCurrency = typeof currencies[number];

function check(valid: boolean, field: string): asserts valid {
  if (!valid) throw new Error('Invalid public product catalog: ' + field);
}

function exactKeys(value: object, keys: readonly string[], field: string) {
  check(Object.keys(value).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(value, k)), field);
}

const positive = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;
const label = (s: string) => typeof s === 'string' && !!s.trim() && s.length <= 160 && !/[\r\n|<>]/.test(s);
function price(amount: Record<BillingCurrency, number>) {
  exactKeys(amount, currencies, 'currencies');
  check(currencies.every(currency => positive(amount[currency])), 'minor units');
}

const { trial, apiMetered, enterprise, model } = catalog;
exactKeys(catalog, [...PUBLIC_PLAN_KEYS, 'trial', 'apiMetered', 'enterprise', 'model'], 'sections');
exactKeys(trial, ['name', 'quota', 'days', 'amountMinor', 'paymentMethods', 'publicEnrollment'], 'trial');
check(positive(trial.quota) && positive(trial.days) && trial.days <= 365, 'trial limits');
// Opening public enrollment requires a reviewed checkout release.
check(trial.publicEnrollment === 'closed', 'public enrollment');
price(trial.amountMinor);
exactKeys(trial.paymentMethods, currencies, 'payment currencies');
for (const currency of currencies) {
  const methods = trial.paymentMethods[currency];
  check(Array.isArray(methods) && methods.includes('card') && new Set(methods).size === methods.length
    && methods.every(method => method === 'card' || (currency === 'INR' && method === 'upi')), 'payment methods');
}
export const allowsPayment = (currency: string, method: string) =>
  (currency === 'INR' || currency === 'USD') && trial.paymentMethods[currency].includes(method);
exactKeys(apiMetered, ['name', 'currency', 'unitAmountMinor'], 'metered API');
check(apiMetered.currency === 'INR' && positive(apiMetered.unitAmountMinor)
  && Number.isSafeInteger(apiMetered.unitAmountMinor * 9999999), 'metered rate');
exactKeys(enterprise, ['name', 'description', 'features'], 'enterprise');
check(label(enterprise.description) && Array.isArray(enterprise.features)
  && enterprise.features.length > 0 && enterprise.features.every(label), 'enterprise');
const names = [trial.name, apiMetered.name, enterprise.name];
for (const key of PUBLIC_PLAN_KEYS) {
  const plan = catalog[key];
  exactKeys(plan, ['name', 'description', 'features', 'quota', 'monthlyAmountMinor'], key);
  check(positive(plan.quota) && plan.quota < 9999999 && label(plan.description)
    && Array.isArray(plan.features) && plan.features.length > 0 && plan.features.every(label), key);
  price(plan.monthlyAmountMinor);
  names.push(plan.name);
}
check(names.every(label) && new Set(names.map(s => s.trim().toLowerCase())).size === names.length, 'plan names');
check(catalog.growth.quota > catalog.starter.quota, 'monthly limits');

exactKeys(model, ['quality', 'storefront', 'tops', 'bottoms', 'dresses', 'excluded'], 'model');
exactKeys(model.tops, ['ready', 'beta'], 'tops');
exactKeys(model.bottoms, ['status', 'categories'], 'bottoms');
exactKeys(model.dresses, ['status', 'categories'], 'dresses');
check(model.storefront === 'upper', 'unsupported storefront scope');
check(model.quality === 'standard', 'unsupported quality');
check(['private_beta', 'development', 'unavailable'].includes(model.bottoms.status), 'bottoms status');
check(['development', 'unavailable'].includes(model.dresses.status), 'dresses status');
const keys = new Set<string>();
const labels = new Set<string>();
for (const group of [model.tops.ready, model.tops.beta, model.bottoms.categories, model.dresses.categories, model.excluded]) {
  for (const [key, name] of Object.entries(group)) {
    check(/^[a-z][a-z0-9_]*$/.test(key) && !keys.has(key) && label(name)
      && !labels.has(name.trim().toLowerCase()), 'garment categories');
    keys.add(key);
    labels.add(name.trim().toLowerCase());
  }
}
// Moving an approved top between ready and beta is editorial. A new family
// or a previously excluded category needs a corresponding runtime review.
check(Object.keys(model.tops.ready).length > 0, 'no eligible tops');
exactKeys({ ...model.tops.ready, ...model.tops.beta }, [
  'shirt', 'tshirt', 'polo', 'blouse', 'top', 'short_kurti', 'hoodie', 'sweatshirt',
], 'unreviewed top');
exactKeys(model.excluded, ['outerwear', 'long_kurta', 'sari', 'dupatta', 'shawl', 'multi_wrap', 'draped', 'complex_layers'], 'unsupported garments');
check(Object.keys(model.bottoms.categories).every(key =>
  ['jeans', 'pants', 'trousers', 'shorts', 'skirt', 'leggings', 'joggers'].includes(key)), 'unreviewed bottom');
exactKeys(model.dresses.categories, ['dress', 'jumpsuit', 'one_piece'], 'unreviewed one-piece');

// Inventory labels do not grant preparation, inference or storefront access.
export const garmentFamilies = { upper: 'Tops', lower: 'Bottoms', 'one-piece': 'Full Body / One-Pieces' } as const;
export type GarmentFamily = keyof typeof garmentFamilies;
export const familyCategories = {
  upper: { ...model.tops.ready, ...model.tops.beta },
  lower: model.bottoms.categories,
  'one-piece': model.dresses.categories,
} as const;
export const unsupportedGarmentNotice = 'Not supported in this version: Sarees, dupattas, shawls, and other draped or multi-wrap garments (as well as complex multi-layer outfits and outerwear).';
export const catalogOnlyMessage = 'Saved to your catalog. Photo preparation is unavailable for this type. Upload the photo again when preparation opens.';

export const bottomsBeta = model.bottoms.status === 'private_beta';
check(!bottomsBeta || Object.keys(model.bottoms.categories).length > 0, 'empty bottoms beta');
export const standardQuality: 'standard' = model.quality;
export const monthlyPlans = PUBLIC_PLAN_KEYS.map(key => ({ ...catalog[key], key }));
export const trialLineFor = (days: number) => `DrapixAI ${days}-day paid trial`;
export const trialLine = trialLineFor(trial.days);
export function trialAmount(currency: string | null) {
  if (currency !== 'INR' && currency !== 'USD') throw new Error('Unsupported trial currency');
  return trial.amountMinor[currency];
}
export default catalog;
