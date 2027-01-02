import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Production Compose pins a read-only directory. Recheck on every admission.
// Missing or unreadable state must never open a configured edge.
export function waitlistActive(env: NodeJS.ProcessEnv = process.env): boolean {
  const dir = env.DRAPIXAI_EDGE_CONTROL_DIR;
  if (dir === undefined) return false; // local and staging profiles
  if (!dir) return true;
  try { return readFileSync(join(dir, 'mode'), 'utf8') !== 'normal\n'; }
  catch { return true; }
}

export const registrationClosed = (env: NodeJS.ProcessEnv = process.env) =>
  env.DRAPIXAI_PUBLIC_REGISTRATION_ENABLED !== '1' || waitlistActive(env);
