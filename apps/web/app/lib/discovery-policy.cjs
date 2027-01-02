// Server-side opt-in. A production build alone must never publish staging.
const PUBLIC_ORIGIN = 'https://drapixai.com';

// Read every request so the waitlist switch needs no web/API restart.
function waitlistActive(env = process.env) {
  const dir = env.DRAPIXAI_EDGE_CONTROL_DIR;
  if (dir === undefined) return false;
  if (!dir) return true;
  try { return require('node:fs').readFileSync(require('node:path').join(dir, 'mode'), 'utf8') !== 'normal\n'; }
  catch { return true; }
}

function publicIndexingEnabled(env = process.env) {
  return env.NODE_ENV === 'production'
    && env.DRAPIXAI_PUBLIC_INDEXING === '1'
    && env.NEXT_PUBLIC_WEB_BASE_URL === PUBLIC_ORIGIN && !waitlistActive(env);
}

module.exports = { PUBLIC_ORIGIN, publicIndexingEnabled, waitlistActive };
