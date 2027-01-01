// Local only. Reload the same modules with an in-memory catalog, never edit the
// source JSON or contact a payment provider, model worker or database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const api = createRequire(path.resolve(__dirname, '../apps/api/package.json'));
const web = createRequire(path.resolve(__dirname, '../apps/web/package.json'));
api('ts-node').register({
  project: api.resolve('./tsconfig.json'), transpileOnly: true,
  compilerOptions: { jsx: 'react-jsx' },
});
const React = web('react');
const { renderToStaticMarkup } = web('react-dom/server');
const source = api.resolve('./src/lib/public-plan-catalog.json');
const actual = structuredClone(require(source));
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8').replaceAll('\r\n', '\n');

for (const key of Object.keys(process.env)) {
  if (key.startsWith('DRAPIXAI_')) delete process.env[key];
}

function load(products) {
  for (const filename of Object.keys(require.cache)) {
    if (filename.startsWith(path.resolve(root, 'apps/api/src/lib') + path.sep)
      || filename.startsWith(path.resolve(root, 'apps/web/app') + path.sep)) delete require.cache[filename];
  }
  require(source);
  require.cache[source].exports = structuredClone(products);
  return {
    shared: api('./src/lib/product-catalog'),
    plans: api('./src/lib/plans'),
    metered: api('./src/lib/metered-api'),
    razorpay: api('./src/lib/razorpay'),
    access: api('./src/lib/garment-access'),
    feed: api('./src/lib/catalog-feed'),
    info: web('./app/lib/product-info'),
    offer: web('./app/lib/trial-offer'),
    calculator: renderToStaticMarkup(React.createElement(web('./app/pricing/MonthlyEstimate').default)),
  };
}

const base = load(actual);
assert.equal(base.access.storefrontFamily(), 'upper');
assert.equal(base.access.storefrontFamily('upper'), 'upper');
for (const family of ['lower','bottoms','one-piece','one_piece','full body','sari','saree','dupatta','shawl','multi-wrap','unknown',null]) {
  assert.equal(base.access.storefrontFamily(family),null);
}
assert.match(base.info.garmentSummary, /Bottoms and one-pieces are catalog only for shoppers/);
console.log('PASS catalog, private qualification and storefront publication remain separate');
{
  const { validStandardQuote } = api('./src/lib/trial-terms');
  for (const plan of ['starter','growth']) for (const currency of ['INR','USD']) {
    const full = actual[plan].monthlyAmountMinor[currency];
    const standard = {plan,currency,quality:'standard',planId:'plan_Regular',monthlyAmountMinor:full,totalCount:24};
    assert(validStandardQuote(full,full,24));
    for (const rate of [20,25]) {
      const name = ('DRAPIXAI_RAZORPAY_FOUNDER_PLAN_'+plan+'_'+currency+'_STANDARD_'+rate).toUpperCase();
      process.env[name] = 'plan_Fixture'+rate;
      const offer = base.razorpay.founderOffer(standard,rate);
      delete process.env[name];
      const amount = full - Math.round(full * rate / 100);
      assert.equal(offer.monthlyAmountMinor,amount);
      assert(validStandardQuote(full,amount,offer.totalCount,offer.founderPercent));
      for (const bad of [amount+1,amount-1,full,String(amount),null]) assert(!validStandardQuote(full,bad,12,rate));
      for (const bad of [undefined,0,15,30,String(rate),null]) assert(!validStandardQuote(full,amount,12,bad));
      assert(!validStandardQuote(full,amount,13,rate));
    }
  }
  console.log('PASS Standard founder quotes match both cohorts and reject changed prices, discounts and terms');
}
const { plans, shared, info, offer, feed, access } = base;
{
  const launch = web('./app/lib/launch-info');
  const { publicTrialQuote } = api('./src/lib/launch-pricing');
  const { creditValue } = api('./src/lib/subscription-credits');
  assert.deepEqual(launch.pilot, { brands: 5, days: 14, quota: 120, inviteHours: 72 });
  assert.deepEqual(launch.founders, {
    slots: 20, months: 12, original: 25, standard: 20, hd: 15, inviteHours: 72, graceHours: 72,
  });
  assert.deepEqual(launch.developer, { activeKeys: 10, minimumMinor: { INR: 100000, USD: 1000 } });
  assert.deepEqual(launch.publicTrial, {
    days: 10, quota: 50, amountMinor: { INR: 1000, USD: 100 }, reminderHours: 48,
  });
  for (const [market, currency] of [['IN', 'INR'], ['US', 'USD']]) {
    const quote = publicTrialQuote(market, currency);
    assert.equal(quote.feeMinor, launch.publicTrial.amountMinor[currency]);
    assert.equal(quote.days, launch.publicTrial.days);
    assert.equal(quote.quota, launch.publicTrial.quota);
    assert.equal(quote.quality, 'standard');
  }
  assert.deepEqual(launch.topUp, { minimum: 80, days: 90, standard: 1, hd: 2 });
  for (const quality of ['standard', 'hd']) {
    assert.throws(() => creditValue(launch.topUp.minimum - 1, quality), /INVALID_CREDIT_COUNT/);
    for (const count of [launch.topUp.minimum, 100, 101]) {
      const units = launch.topUp[quality];
      assert.deepEqual(creditValue(count, quality), { deliveries: Math.floor(count / units), remainder: count % units });
    }
  }
  console.log('PASS Website pilot, future trial quotes and top-up estimates agree with launch rules');
}
assert.equal(access.ENABLE_LOWER_BODY, false);
const families = {
  upper: {...actual.model.tops.ready, ...actual.model.tops.beta},
  lower: actual.model.bottoms.categories,
  'one-piece': actual.model.dresses.categories,
};
for (const [family, categories] of Object.entries(families)) {
  assert.deepEqual(info.uploadCategories(family).map(option => option.value), Object.values(categories));
  for (const [category, label] of Object.entries(categories)) {
    const [row] = feed.parseCatalogFeed(`productId,category,garment_type\nSKU-1,${category},${family}`,'text/csv');
    const item = feed.normalizeCatalogItem(row);
    assert.equal(item.garmentType, family);
    assert.equal(item.category, label);
    assert.equal(feed.uploadRule(family, label, 'Sample', 'photo')?.key, category);
    assert.equal(feed.isSupportedUpperBodyItem(row), family === 'upper');
    for (const other of Object.keys(families).filter(other => other !== family)) {
      assert.equal(feed.uploadRule(other, category, '', 'photo'), null);
    }
  }
}
for (const name of ['sari', 'sarees', 'dupatta', 'shawls', 'draped', 'multi_wrap', 'multi-wrap', 'outerwear', 'complex_layers', 'multi-layer']) {
  for (const [family, categories] of Object.entries(families)) {
    const category = Object.keys(categories)[0];
    const item = {productId:'SKU-1',garmentType:family,category,productName:'Blue ' + name};
    assert.equal(feed.detectCatalogCategory(feed.normalizeCatalogItem(item)).supportLevel, 'unsupported');
    assert.equal(feed.uploadRule(family, category, '', 'blue_' + name), null);
    assert.equal(feed.uploadRule(family, category, name, 'photo'), null);
    assert.equal(feed.uploadRule(family, name, '', 'photo'), null);
  }
}
assert.equal(feed.detectCatalogCategory({category:'Dress shirt'}).family, 'upper');
assert.equal(feed.detectCatalogCategory({category:'Dress pants'}).family, 'lower');
assert.equal(feed.detectCatalogCategory({productName:'Hoodie dress'}).family, 'one-piece');
assert.equal(feed.isSupportedUpperBodyItem({category:'Shirt',productName:'T-shirt dress'}), false);
assert.equal(feed.isSupportedUpperBodyItem({garmentType:'upper',productName:'Denim pant'}), false);
assert.equal(feed.isSupportedUpperBodyItem({category:'Jumpsuit'}), false);
assert.equal(feed.isSupportedUpperBodyItem({category:'Jeans'}), false);
console.log('PASS All 18 garment types, CSV round trips, family mismatches and excluded uploads');
for (const [level, group] of Object.entries({
  launch_ready: actual.model.tops.ready, beta: actual.model.tops.beta, unsupported: actual.model.excluded,
})) {
  for (const [key, label] of Object.entries(group)) {
    const match = feed.detectCatalogCategory({ category: label });
    assert.equal(match?.key, key, label);
    assert.equal(match?.supportLevel, level, label);
    assert.equal(info.readyTops.includes(label), level === 'launch_ready');
  }
}
for (const category of ['Saree blouse', 'Multi-layer top', 'Long kurta shirt', 'Shirt dress']) {
  assert.equal(feed.detectCatalogCategory({ category })?.supportLevel, 'unsupported');
}
assert.equal(plans.normalizeSelectedPlan('pro'), null);
assert.equal(plans.normalizeSelectedPlan('api_metered'), null);
assert.equal(plans.getPlanAccessContext({ planType: 'api_metered' }).active, false);
assert.equal(base.razorpay.getRazorpayOffers().length, 0);
for (const key of plans.PUBLIC_PLAN_KEYS) {
  assert.equal(plans.getPlanName(key), actual[key].name);
  assert.equal(plans.getPlanQuota(key), actual[key].quota);
  assert.equal(plans.getPlanConfig(key).quality, actual.model.quality);
  for (const currency of shared.currencies) {
    assert.equal(plans.getMonthlyPriceMinor(key, currency), actual[key].monthlyAmountMinor[currency]);
  }
}
console.log('PASS Public plans, retired tier, default access, excluded garments and category labels');

const { getMerchantSetup } = web('./app/lib/merchant-onboarding');
const readyShirt = [{ garmentId: 'photo', status: 'ready', cacheKey: 'prepared', confirmedProductId: 'shirt' }];
const reviewed = {
  selectedPlan: 'growth', quotaRemaining: 1, storeVerified: true,
  approvedTryOnResultCount: 1, warningFreeTryOnCount: 1,
  deliveredSetupResults: [{ garmentId: 'photo', productId: 'shirt', reviewed: true }],
  recentRenders: [{ status: 'complete', productId: 'shirt' }],
};
for (const planAccessActive of [undefined, false, true]) {
  const setup = getMerchantSetup({ ...reviewed, planAccessActive }, readyShirt);
  assert.equal(setup.hasAllowance, planAccessActive === true);
  assert.equal(setup.canInstall, planAccessActive === true);
}
assert.equal(getMerchantSetup({ ...reviewed, planAccessActive: true, quotaRemaining: 0 }, readyShirt).canInstall, false);
console.log('PASS A preference or leftover quota alone cannot unlock setup');

const { trial, apiMetered } = actual;
const terms = api('./src/legal/terms-metadata.json');
assert.ok(read('apps/api/src/legal/terms-' + terms.version + '.json').includes(
  trial.days + '-day trial has a separate one-time fee of ' + offer.trialPrice
), 'Current legal terms disagree with trial pricing. Review and version the terms before release.');
const docPath = 'docs/public-api-v1.md';
const doc = read(docPath);
const launch = web('./app/lib/launch-info');
const { pilot, publicTrial, topUp, developer } = launch;
const block = [
  '<!-- product-catalog:start -->',
  '### Planned offers · enrollment closed',
  '',
  launch.pilotSummary + ' Pilot invitations last ' + pilot.inviteHours + ' hours. The free pilot has no automatic conversion.',
  '',
  launch.trialSummary + ' The merchant selects a paid plan and authorizes AutoPay at checkout. '
    + 'Send the amount and conversion date ' + publicTrial.reminderHours + ' hours before charging. '
    + 'Hitting the allowance early pauses try-ons until a voluntary upgrade or scheduled conversion.',
  '',
  'One subscription covers one quality at a time. Changes apply at renewal. Manual top-ups start at '
    + topUp.minimum + ' credits and last ' + topUp.days + ' days from purchase while subscribed. '
    + 'Each confirmed Standard delivery costs ' + topUp.standard + ' top-up credit and HD costs ' + topUp.hd + '.',
  '',
  'Developer accounts require two-factor authentication before the first production key. Up to '
    + developer.activeKeys + ' active keys can each have a tax-inclusive spending limit. '
    + 'Prepaid keys share a wallet with manual funding from ' + info.inr(developer.minimumMinor.INR)
    + ' in India or US$' + developer.minimumMinor.USD / 100 + ' internationally. Postpaid keys require active AutoPay.',
  '',
  launch.launchScope,
  '',
  '### Closed sandbox and earlier agreements',
  '',
  'Use these values only for the existing test configuration and reconciliation. Preserve each signed agreement. '
    + 'The older trial requires a recurring card mandate' + (offer.upiAvailable ? ' or eligible INR UPI AutoPay.' : '.')
    + ' ' + offer.trialAvailability,
  '',
  '| Sandbox plan | Price | Included confirmed deliveries |',
  '| --- | --- | ---: |',
  '| ' + trial.name + ' | ' + offer.trialPrice + ' for ' + trial.days + ' days | ' + trial.quota + ' |',
  ...info.monthlyPlans.map(plan => '| ' + plan.name + ' | ' + info.pricePair(plan.monthlyAmountMinor)
    + ' per month | ' + plan.quota.toLocaleString('en-US') + ' |'),
  '| ' + apiMetered.name + ' | ' + info.inr(apiMetered.unitAmountMinor)
    + ' per confirmed REST delivery, billed monthly in INR | Metered, no subscription or base fee |',
  '| ' + actual.enterprise.name + ' | Custom | By agreement |',
  '',
  info.garmentSummary + ' ' + info.garmentReview,
  '<!-- product-catalog:end -->',
].join('\n');
const section = /<!-- product-catalog:start -->[\s\S]*?<!-- product-catalog:end -->/;
assert.match(doc, section);
if (process.argv[2] === '--write-docs') fs.writeFileSync(path.join(root, docPath), doc.replace(section, () => block));
else assert.equal(doc.match(section)[0], block, 'Run npm run sync:product-docs and review the offer.');
console.log('PASS API guide separates planned offers from the closed checkout catalog and its versioned terms');

for (const invalidate of [
  p => p.starter.quota = -1, p => p.growth.monthlyAmountMinor.INR = 0.2,
  p => delete p.trial.amountMinor.USD, p => p.apiMetered.currency = 'USD', p => p.trial.paymentMethods.USD.push('upi'),
  p => p.model.quality = 'hd', p => p.model.storefront = 'full', p => p.model.dresses.status = 'available',
  p => p.model.tops.ready.saree = 'Silk saree', p => p.model.tops.beta.shirt = 'Hidden', p => p.trial.publicEnrollment = 'open',
  p => p.extra = 'not public', p => p.apiMetered.unitAmountMinor = 0,
]) {
  const broken = structuredClone(actual);
  invalidate(broken);
  assert.throws(() => load(broken), /Invalid public product catalog/);
}
console.log('PASS Invalid amounts, unknown fields, unsupported releases and invalid model states fail closed');

Object.assign(process.env, {
  DRAPIXAI_ENABLE_LOWER_BODY: '1', DRAPIXAI_LOWER_BODY_ALLOWED_CATEGORIES: 'jeans,unknown',
  DRAPIXAI_API_ENVIRONMENT: 'sandbox', DRAPIXAI_RAZORPAY_BILLING_ENABLED: '1',
  DRAPIXAI_RAZORPAY_KEY_ID: 'rzp_test_Fixture', DRAPIXAI_RAZORPAY_TOTAL_COUNT: '12',
  DRAPIXAI_RAZORPAY_PLAN_STARTER_INR: 'plan_Fixture',
});
const fixture = structuredClone(actual);
Object.assign(fixture.starter, { name: 'Small Store', quota: 385, monthlyAmountMinor: { INR: 123450, USD: 1550 } });
Object.assign(fixture.growth, { name: 'Large Store', quota: 1490 });
Object.assign(fixture.trial, { days: 7, quota: 53, amountMinor: { INR: 275, USD: 350 } });
fixture.trial.paymentMethods.INR = ['card'];
fixture.apiMetered.unitAmountMinor = 625;
fixture.model.bottoms.status = 'private_beta';
fixture.model.tops.beta.polo = fixture.model.tops.ready.polo;
delete fixture.model.tops.ready.polo;
const changed = load(fixture);
assert.equal(changed.shared.allowsPayment('USD', 'upi'), false);
assert.equal(changed.shared.allowsPayment('INR', 'upi'), false);
assert.doesNotMatch(changed.offer.trialTerms, /UPI/);
assert.equal(changed.plans.getPlanQuota('starter'), 385);
assert.equal(changed.plans.getPlanQuota('growth'), 1490);
assert.equal(changed.plans.TRIAL_TRYONS, 53);
assert.equal(changed.plans.TRIAL_DAYS, 7);
assert.equal(changed.plans.getPlanName('starter'), 'Small Store');
assert.deepEqual(changed.info.monthlyPlans.map(plan => plan.key), ['starter', 'growth']);
assert.ok(changed.calculator.includes('/auth/register?plan=starter'));
assert.equal(changed.plans.getMonthlyPriceMinor('starter', 'USD'), 1550);
assert.equal(changed.razorpay.getRazorpayOffers()[0].monthlyAmountMinor, 123450);
assert.equal(changed.shared.trialAmount('INR'), 275);
assert.equal(changed.shared.trialAmount('USD'), 350);
assert.equal(changed.razorpay.RAZORPAY_TRIAL_LINE, 'DrapixAI 7-day paid trial');
assert.equal(changed.offer.trialPrice, '₹2.75 or US$3.50');
assert.match(changed.offer.trialTerms, /Small Store and Large Store.*day 7/);
assert.equal(changed.metered.meteredRate, 625);
for (const value of ['Small Store', 'Large Store', 'value="385"', '₹1,234.50', '₹2,406.25']) {
  assert.ok(changed.calculator.includes(value), 'Calculator missing ' + value);
}
assert.equal(changed.feed.detectCatalogCategory({ category: 'Polo' }).supportLevel, 'beta');
assert.ok(!changed.info.readyTops.includes('Polo'));
assert.equal(changed.feed.detectCatalogCategory({ category: 'Jeans' }).supportLevel, 'future_lower_beta');
assert.equal(changed.feed.detectCatalogCategory({ category: 'Shorts' }).family, 'lower');
assert.ok(!changed.access.LOWER_BODY_ALLOWED_CATEGORIES.has('shorts'));
assert.deepEqual([...changed.access.LOWER_BODY_ALLOWED_CATEGORIES], ['jeans']);
assert.equal(changed.info.uploadCategories('lower').length, 7);
assert.equal(changed.access.storefrontFamily('lower'), null);
assert.equal(changed.access.storefrontFamily('one-piece'), null);
process.env.DRAPIXAI_RAZORPAY_AMOUNT_STARTER_INR = '123451';
assert.throws(() => changed.razorpay.getRazorpayOffers(), /CATALOG_PRICE_MISMATCH/);
fixture.model.bottoms.status = 'development';
const restricted = load(fixture);
assert.equal(restricted.access.ENABLE_LOWER_BODY, false);
assert.equal(restricted.feed.detectCatalogCategory({ category: 'Jeans' }).family, 'lower');
assert.equal(restricted.info.uploadCategories('lower').length, 7);
assert.match(restricted.info.garmentSummary, /Bottoms are in development/);
assert.deepEqual(JSON.parse(fs.readFileSync(source, 'utf8')), actual);
console.log('PASS In-memory price, quota, trial, plan name, calculator and access changes propagate together');

async function checkTrialHistory() {
  // Run under the modified seven-day catalog. This merchant accepted an older offer.
  const { recordedTrial, getRazorpayEvidence } = api('./src/lib/razorpay-evidence');
  const provider = api('./src/lib/razorpay');
  assert.equal(provider.RAZORPAY_TRIAL_LINE, 'DrapixAI 7-day paid trial');
  const paidAt = Math.floor(Date.now() / 1000) - 3600;
  const attempt = {
    id: 'checkout-fixture', userId: 23, plan: 'starter', currency: 'INR', quality: 'standard',
    expiresAt: new Date(paidAt * 1000), recurringStartAt: new Date(paidAt * 1000 + 9 * 86400000),
  };
  const metadata = { plan: 'starter', currency: 'INR', trialAmountMinor: 155, trialDays: 9 };
  const db = { securityAuditLog: { findFirst: async ({ where }) => {
    assert.equal(where.actorUserId, 23);
    assert.equal(where.targetId, attempt.id);
    assert.equal(where.action, 'billing.razorpay.trial_consent');
    return { metadata };
  } } };
  const consent = await recordedTrial(db, attempt);
  assert.deepEqual(consent, { days: 9, fee: 155, upi: true });
  const invoice = { id: 'invoice1', subscription_id: 'sub1', status: 'paid', currency: 'INR',
    amount: 155, amount_paid: 155, paid_at: paidAt, payment_id: 'payment1',
    line_items: [{ name: 'DrapixAI 9-day paid trial', amount: 155, quantity: 1 }] };
  provider.fetchRazorpaySubscriptionInvoices = async () => [invoice];
  provider.fetchRazorpayPayment = async () => ({ id: 'payment1', invoice_id: 'invoice1', captured: true,
    status: 'captured', amount_refunded: 0, currency: 'INR', amount: invoice.amount, method: 'upi' });
  const evidence = () => getRazorpayEvidence({ id: 'sub1' }, attempt, consent);
  assert.equal((await evidence()).trial.invoiceId, invoice.id);
  invoice.amount = invoice.amount_paid = invoice.line_items[0].amount = fixture.trial.amountMinor.INR;
  assert.equal((await evidence()).trial, null);
  metadata.trialDays = 7;
  await assert.rejects(recordedTrial(db, attempt), /CONSENT_MISMATCH/);
  db.securityAuditLog.findFirst = async () => null;
  await assert.rejects(recordedTrial(db, attempt), /CONSENT_MISMATCH/);
  console.log('PASS Old trial evidence retains agreed fee and duration, missing or mismatched consent is rejected');
}

checkTrialHistory().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
