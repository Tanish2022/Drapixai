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

  for (const family of families) {
    let panel;
    for (const mode of ['standard', 'hd']) {
      const key = `${family}-${mode}`;
      if (packages[key] === null) continue;
      const review = reviews[key];
      requireProof(review?.packageSha256 === packages[key] && review.model === 'fine-tuned', 'WRONG_MODEL');
      requireProof(review.rightsCleared === true && review.unseen === true
        && typeof review.humanReviewer === 'string' && review.humanReviewer.trim(), 'REVIEW_REQUIRED');
      const outcomes = review.outcomes;
      requireProof(outcomes && typeof outcomes === 'object' && !Array.isArray(outcomes), 'MISSING_OUTCOMES');
      const cases = Object.keys(outcomes).sort();
      requireProof(cases.length === 50 && cases.every(hash), 'INVALID_PANEL');
      requireProof(!panel || panel.every((id, index) => id === cases[index]), 'UNMATCHED_PANELS');
      panel = cases;
      // Shown but unacceptable, unreviewed and unknown outcomes all block this release.
      const values = Object.values(outcomes);
      requireProof(values.every(value => ['approved', 'withheld', 'technical-failure'].includes(value)), 'UNSAFE_OUTCOME');
      requireProof(values.filter(value => value === 'approved').length >= 45, 'BELOW_45_OF_50');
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
  reviewQuality(scope, JSON.parse(bytes.toString('utf8')), commit);
}
