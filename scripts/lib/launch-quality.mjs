import fs from 'node:fs';

// This evidence check cannot enable a route or authorize a deployment.
const families = ['tops', 'bottoms', 'one-piece'];
const variants = families.flatMap(family => ['standard', 'hd'].map(mode => `${family}-${mode}`));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const requireProof = (ok, reason) => {
  if (!ok) throw new Error(reason);
};

export function reviewQuality(scope, evidence, commit) {
  const packages = scope?.fineTunedPackageSha256;
  requireProof(packages && Object.keys(packages).length === variants.length
    && variants.every(key => packages[key] === null || hash(packages[key])), 'INVALID_RELEASE_MATRIX');
  const selected = variants.filter(key => packages[key] !== null);
  requireProof(selected.length > 0, 'NO_FINE_TUNED_PACKAGE_SELECTED');
  requireProof(evidence?.releaseCommit === commit && /^[a-f0-9]{40}$/.test(commit), 'WRONG_RELEASE');
  const reviews = evidence.reviews;
  requireProof(reviews && Object.keys(reviews).length === selected.length
    && selected.every(key => Object.hasOwn(reviews, key)), 'SCOPE_MISMATCH');

  // A public decision needs the comparison even when a mode stays closed.
  // Never treat an excluded benchmark as permission to serve that model.
  const excluded = evidence.excludedReviews ?? {};
  const disabled = variants.filter(key => packages[key] === null);
  requireProof(typeof excluded === 'object' && !Array.isArray(excluded)
    && Object.keys(excluded).every(key => disabled.includes(key)), 'SCOPE_MISMATCH');
  if (scope.stage === 'public') {
    requireProof(disabled.every(key => Object.hasOwn(excluded,key)), 'INCOMPLETE_300_ATTEMPTS');
  }
  const panels = { ...excluded, ...reviews };
  const previousCases = new Set();
  for (const family of families) {
    let panel;
    for (const mode of ['standard', 'hd']) {
      const key = `${family}-${mode}`;
      if (!Object.hasOwn(panels, key)) continue;
      const enabled = packages[key] !== null;
      const review = panels[key];
      requireProof(hash(review?.packageSha256) && review.model === 'fine-tuned'
        && (!enabled || review.packageSha256 === packages[key]), 'WRONG_MODEL');
      requireProof(review.rightsCleared === true && review.unseen === true
        && typeof review.humanReviewer === 'string' && review.humanReviewer.trim(), 'REVIEW_REQUIRED');
      const outcomes = review.outcomes;
      requireProof(outcomes && typeof outcomes === 'object' && !Array.isArray(outcomes), 'MISSING_OUTCOMES');
      const cases = Object.keys(outcomes).sort();
      requireProof(cases.length === 50 && cases.every(hash), 'INVALID_PANEL');
      requireProof(!panel || panel.every((id, index) => id === cases[index]), 'UNMATCHED_PANELS');
      requireProof(cases.every(id=>!previousCases.has(id)), 'DUPLICATE_CATEGORY_PANEL');
      panel = cases;
      const values = Object.values(outcomes);
      requireProof(values.every(value => ['approved', 'withheld', 'technical-failure'].includes(value)
        || (!enabled && value === 'unsafe')), 'UNSAFE_OUTCOME');
      if (enabled) requireProof(values.filter(value => value === 'approved').length >= 45, 'BELOW_45_OF_50');
    }
    for (const id of panel || []) previousCases.add(id);
  }

  for (const {outcomes, checks} of Object.values(panels)) {
    requireProof(checks && Object.keys(checks).length===50 && !Array.isArray(checks), 'MISSING_CASE_REVIEW');
    for (const [id,outcome] of Object.entries(outcomes)) {
      const row = checks[id];
      requireProof(row && typeof row.shown==='boolean' && row.shown===(outcome==='approved'||outcome==='unsafe'), 'DELIVERY_MISMATCH');
      if (outcome === 'unsafe') requireProof(hash(row.resultSha256), 'MISSING_UNSAFE_RESULT');
      if (outcome === 'approved') {
        requireProof(row.garment===true && row.wearer===true && row.background===true &&
          hash(row.resultSha256), 'UNAPPROVED_PREVIEW');
      }
    }
  }
}

export function validatePublicQuality(root, bytes, commit) {
  const scope = JSON.parse(fs.readFileSync(root + '/deploy/release/launch-scope.json', 'utf8'));
  requireProof(scope.stage === 'public', 'PUBLIC_SCOPE_CLOSED');
  for (const key of ['markets', 'audiences', 'integrations', 'billing']) {
    const list = scope[key];
    requireProof(Array.isArray(list) && list.length && list.every(x => typeof x === 'string' && x.trim()), 'INCOMPLETE_PUBLIC_SCOPE');
  }
  requireProof(scope.markets.includes('IN') && scope.markets.every(code => /^[A-Z]{2}$/.test(code))
    && scope.markets.some(code => code !== 'IN'), 'INCOMPLETE_GLOBAL_MARKETS');
  reviewQuality(scope, JSON.parse(bytes.toString('utf8')), commit);
}
