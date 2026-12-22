import crypto from 'node:crypto';
import type { Prisma, User } from '@prisma/client';
import { matchingTotpCounters } from './admin-mfa';

type Identity = Pick<User, 'id' | 'authVersion' | 'merchantMfaEnabled'>;
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const key = () => process.env.DRAPIXAI_MERCHANT_MFA_KEY || '';
export const merchantMfaConfigured = () => /^[0-9a-f]{64}$/i.test(key());

function seal(value: string, context: string) {
  if (!merchantMfaConfigured()) throw Error('MERCHANT_MFA_UNAVAILABLE');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key(), 'hex'), iv);
  cipher.setAAD(Buffer.from(context));
  const content = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), content]).toString('base64url');
}

function open(token: string, context: string) {
  const bytes = Buffer.from(token, 'base64url');
  for (const hex of [key(), process.env.DRAPIXAI_MERCHANT_MFA_PREVIOUS_KEY || '']) {
    if (!/^[0-9a-f]{64}$/i.test(hex)) continue;
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(hex, 'hex'), bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    } catch { /* Try the previous key during rotation. */ }
  }
  throw Error('INVALID_MFA_ENVELOPE');
}

const digest = (code: string) => crypto.createHash('sha256').update(code).digest('hex');
const setupContext = (u: Identity) => `merchant-mfa-setup:${u.id}:${u.authVersion}`;
const storedContext = (id: number) => 'merchant-mfa-secret:' + id;

// Operator preflight only. Never generate a code or advance the replay counter.
export function merchantFactorReadable(userId: number, secretCipher: string): boolean {
  try {
    return /^[A-Z2-7]{32}$/.test(open(secretCipher, storedContext(userId)));
  } catch {
    return false;
  }
}

export function beginMerchantMfa(user: Identity) {
  // 32 independent base32 symbols encode a 160-bit authenticator seed.
  const secret = Array.from(crypto.randomBytes(32), b => alphabet[b & 31]).join('');
  const recoveryCodes = Array.from({ length: 6 }, () => crypto.randomBytes(16).toString('hex').toUpperCase().match(/.{4}/g)!.join('-'));
  const ticket = seal(JSON.stringify({ secret, recoveryHash: recoveryCodes.map(code => digest(code.replace(/-/g, ''))).join(','),
    expires: Date.now() + 10 * 60_000 }), setupContext(user));
  return { secret, recoveryCodes, ticket };
}

export function confirmMerchantSetup(user: Identity, ticket: unknown, code: unknown) {
  if (typeof ticket !== 'string' || ticket.length > 1024 || typeof code !== 'string') return null;
  try {
    const setup = JSON.parse(open(ticket, setupContext(user)));
    if (Date.now() >= setup.expires) return null;
    const counters = matchingTotpCounters(code, Date.now(), setup.secret);
    if (!counters.length) return null;
    return { secretCipher: seal(setup.secret, storedContext(user.id)), recoveryHash: String(setup.recoveryHash),
      lastCounter: BigInt(counters[counters.length - 1]) };
  } catch { return null; }
}

export async function consumeMerchantFactor(db: Pick<Prisma.TransactionClient, 'merchantAuthenticator'>, user: Identity, raw: unknown) {
  if (!user.merchantMfaEnabled) return true;
  if (typeof raw !== 'string' || raw.length > 48) return false;
  const code = raw.trim().toUpperCase().replace(/-/g, '');
  if (/^[A-F0-9]{32}$/.test(code)) {
    const factor = await db.merchantAuthenticator.findUnique({ where: { userId: user.id } });
    const hashes = factor?.recoveryHash?.split(',') || [];
    const hash = digest(code);
    if (!factor || !hashes.includes(hash)) return false;
    const used = await db.merchantAuthenticator.updateMany({ where: { userId: user.id, recoveryHash: factor.recoveryHash },
      data: { recoveryHash: hashes.filter(candidate => candidate !== hash).join(',') || null } });
    return used.count === 1;
  }
  if (!/^\d{6}$/.test(code)) return false;
  const factor = await db.merchantAuthenticator.findUnique({ where: { userId: user.id } });
  if (!factor) return false;
  const steps = matchingTotpCounters(code, Date.now(), open(factor.secretCipher, storedContext(user.id)));
  if (!steps.length) return false;
  const used = await db.merchantAuthenticator.updateMany({ where: { userId: user.id, secretCipher: factor.secretCipher,
    OR: [{ lastCounter: null }, { lastCounter: { lt: BigInt(steps[0]) } }] },
    data: { lastCounter: BigInt(steps[steps.length - 1]) } });
  return used.count === 1;
}
