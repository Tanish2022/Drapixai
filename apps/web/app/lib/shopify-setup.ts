// These flags only suppress duplicate work in a tab. Installation ownership,
// eligibility and approval always come from the authenticated server.
const attempts = new Set<string>();
type Step = 'sync' | 'prepare' | 'pending-sync';

export function shopifyStepRequested(id: number, step: Step) {
  const key = 'drapixai:shopify:' + id + ':' + step;
  if (attempts.has(key)) return true;
  try { return sessionStorage.getItem(key) === '1'; }
  catch { return false; }
}

export function claimShopifyStep(id: number, step: Step) {
  if (!Number.isSafeInteger(id) || id <= 0 || shopifyStepRequested(id, step)) return false;
  const key = 'drapixai:shopify:' + id + ':' + step;
  attempts.add(key);
  try {
    sessionStorage.setItem(key, '1');
  } catch { /* Storage blocked. Keep the in-memory guard across tab changes. */ }
  return true;
}
