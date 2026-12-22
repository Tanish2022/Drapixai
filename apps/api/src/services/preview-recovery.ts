import { createHash, createHmac } from 'node:crypto';
import type { createClient } from 'redis';
import type { PrismaClient, UsageReservation } from '@prisma/client';
import { DeletionAlerts } from '../lib/deletion-alerts';
import { fiveMinutes, halfHour, openPreview, sealPreview } from '../lib/temporary-preview';
import { deliveryDigest, type QuotaTicket } from '../lib/quota-reservations';

// One public policy identifier for consent, JSON metadata and recovery headers.
export const PREVIEW_RETENTION_POLICY = 'private-30m-v1';
const index = 'drapixai:{private-previews}:expiry';
const failures = 'drapixai:{private-previews}:failures';
const idFor = (ticket: Pick<QuotaTicket, 'id' | 'userId' | 'apiKeyId'>) =>
  createHash('sha256').update(JSON.stringify([ticket.userId, ticket.apiKeyId, ticket.id])).digest('hex');
const key = (id: string) => index + ':' + id;
const ttl = (row: UsageReservation) => row.status === 'committed' && row.settledAt
  ? +row.settledAt + halfHour : row.status === 'reserved' && row.deliveryDue ? +row.deliveryDue : 0;

// Inject only in an isolated, consented rehearsal. The cache must be dedicated,
// non-persistent and excluded from backups. The server key lives outside Redis.
// A restart needs neither a local map of jobs nor plaintext shopper data.
export class PreviewRecovery {
  constructor(private cache: ReturnType<typeof createClient>, private secret: Buffer,
    private alerts: DeletionAlerts, private now = Date.now) {
    if (secret.length !== 32) throw Error('INVALID_PREVIEW_KEY');
  }

  private sessionKey(id: string, session: string) {
    if (!/^[a-f0-9]{64}$/.test(session)) throw Error('INVALID_PREVIEW_SESSION');
    return createHmac('sha256', this.secret).update(id + ':' + session).digest();
  }

  async save(ticket: QuotaTicket, session: string, bytes: Buffer, nonce: string, disconnectedAt?: number) {
    const id = idFor(ticket), now = this.now();
    const due = Math.min(now, disconnectedAt ?? now) + fiveMinutes;
    if (!Number.isSafeInteger(due) || due <= now || !bytes.length || bytes.length > 16 * 1024 * 1024
        || !/^[a-f0-9]{64}$/.test(nonce)) throw Error('PREVIEW_UNAVAILABLE');
    const material = this.sessionKey(id, session);
    const plain = Buffer.concat([Buffer.from(nonce, 'hex'), bytes]);
    let sealed: Buffer;
    try { sealed = sealPreview(id, material, plain); }
    finally { material.fill(0); plain.fill(0); }
    const saved = await this.cache.eval(`
      if redis.call('ZCARD',KEYS[1])>=100 or redis.call('ZSCORE',KEYS[1],ARGV[1]) then return 0 end
      if not redis.call('SET',KEYS[2],ARGV[3],'NX','PXAT',ARGV[2]) then return 0 end
      redis.call('ZADD',KEYS[1],ARGV[2],ARGV[1])
      return 1`, { keys: [index, key(id)], arguments: [id, String(due), sealed.toString('base64')] });
    if (saved !== 1) throw Error('PREVIEW_UNAVAILABLE');
  }

  async confirm(db: PrismaClient, userId: number, apiKeyId: number, tryOnResultId: number) {
    const row = await db.usageReservation.findFirst({ where: {
      userId, apiKeyId, tryOnResultId, kind: 'tryon', status: 'committed',
    } });
    if (!row?.settledAt) return;
    const id = idFor(row);
    // Only the immutable first confirmation can extend the initial deadline.
    await this.cache.eval(`
      local due=redis.call('ZSCORE',KEYS[1],ARGV[1])
      if not due or tonumber(due)<=tonumber(ARGV[2]) or tonumber(due)<=tonumber(ARGV[3])
         or tonumber(due)>=tonumber(ARGV[4]) then return 0 end
      if redis.call('PEXPIREAT',KEYS[2],ARGV[4])==0 then return 0 end
      redis.call('ZADD',KEYS[1],ARGV[4],ARGV[1])
      return 1`, { keys: [index, key(id)], arguments: [id, String(this.now()), String(+row.settledAt), String(ttl(row))] });
  }

  async read(row: UsageReservation, session: string, consent: () => Promise<boolean>) {
    const id = idFor(row);
    if (!row.deliveryProof || !row.tryOnResultId || ttl(row) <= this.now()) return null;
    const sealed = await this.cache.get(key(id));
    if (!sealed || !await consent()) return null;
    const due = await this.cache.zScore(index, id);
    if (due === null || Math.min(due, ttl(row)) <= this.now()) return null;
    const material = this.sessionKey(id, session);
    let plain: Buffer;
    try { plain = openPreview(id, material, Buffer.from(sealed, 'base64')); }
    catch { return null; }
    finally { material.fill(0); }
    const nonce = plain.subarray(0, 32).toString('hex'), bytes = plain.subarray(32);
    if (deliveryDigest(nonce, createHash('sha256').update(bytes).digest('hex')) !== row.deliveryProof
        || Math.min(due, ttl(row)) <= this.now()) {
      plain.fill(0);
      return null;
    }
    return { nonce, bytes };
  }

  async sweep() {
    const now = this.now();
    const records = await this.cache.zRangeByScoreWithScores(index, 0, now, { LIMIT: { offset: 0, count: 100 } });
    const outcomes = await Promise.allSettled(records.map(async ({ value: id, score: due }) => {
      // A concurrent confirmation must not be erased by an old sweep.
      const options = { keys: [index, key(id)], arguments: [id, String(due)] };
      let verified = false;
      try {
        const erased = await this.cache.eval(`
          if tonumber(redis.call('ZSCORE',KEYS[1],ARGV[1]))~=tonumber(ARGV[2]) then return -1 end
          redis.call('DEL',KEYS[2])
          return redis.call('EXISTS',KEYS[2])`, options);
        if (erased === -1) return;
        verified = erased === 0 && await this.cache.exists(key(id)) === 0;
      } catch { /* Keep the expiry record for the next pass. */ }
      const detected = this.now();
      if (!verified || detected > due + 60_000) {
        // A failed alert handoff must survive a successful deletion retry.
        await this.cache.hSetNX(failures, id, String(detected)).catch(() => false);
        await this.alerts.raise({ id, due, detected, reason: detected >= due + 60_000 ? 'deadline' : 'failed' });
      } else {
        const first = await this.cache.hGet(failures, id);
        if (first) await this.alerts.raise({ id, due, detected: Number(first), reason: 'failed' });
      }
      if (verified) await this.cache.multi().hDel(failures, id).zRem(index, id).exec();
    }));
    if (outcomes.some(result => result.status === 'rejected')) throw Error('PREVIEW_ERASURE_OR_ALERT_UNCONFIRMED');
  }

  start() {
    // Redis also expires the ciphertext independently while the API is down.
    const tick = () => {
      void this.sweep().catch(() => console.error('PREVIEW_SWEEP_UNAVAILABLE'));
      void this.alerts.tick().catch(() => console.error('PREVIEW_ALERT_RETRY_UNAVAILABLE'));
    };
    tick();
    const timer = setInterval(tick, 10_000);
    timer.unref();
    return () => clearInterval(timer);
  }
}

// Deliberately absent from public bootstrap until the retention notice is approved.
export function installPrivateRecovery(app: { locals: Record<string, unknown> }, service: PreviewRecovery) {
  if (process.env.DRAPIXAI_API_ENVIRONMENT !== 'sandbox' || app.locals.previewRecovery) {
    throw Error('PRIVATE_PREVIEW_INSTALL_REFUSED');
  }
  const stop = service.start();
  app.locals.previewRecovery = service;
  return () => { delete app.locals.previewRecovery; stop(); };
}

export function previewService(app: { locals: Record<string, unknown> }): PreviewRecovery | undefined {
  const service = app.locals.previewRecovery;
  return process.env.DRAPIXAI_API_ENVIRONMENT === 'sandbox' && service instanceof PreviewRecovery ? service : undefined;
}
