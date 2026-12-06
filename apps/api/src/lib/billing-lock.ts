import { Prisma } from '@prisma/client';
import { DatabaseLockBusy } from './database-transaction';

export async function lockBillingAccount(db: Prisma.TransactionClient, userId: number) {
  const [lock] = await db.$queryRaw<Array<{ acquired: boolean }>>`SELECT pg_try_advisory_xact_lock(1730349238, ${userId}::integer) AS acquired`;
  if (!lock?.acquired) throw new DatabaseLockBusy();
}
