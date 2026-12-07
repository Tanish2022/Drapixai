import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import catalog from './public-plan-catalog.json';
import { getPlanAccessContext, type PlanAccessInput } from './plans';

export const meteredRate = catalog.apiMetered.unitAmountMinor;
export const meteredEnabled = () => process.env.DRAPIXAI_METERED_API_ENABLED === '1';

// Dashboard and support report REST access as well as subscription access.
export function getAccountAccessContext(input: PlanAccessInput) {
  const plan = getPlanAccessContext(input);
  if (plan.normalizedPlan !== 'api_metered' || !meteredEnabled()) return plan;
  return { ...plan, active: true, inactive: false, blockedReason: null };
}

// India has a fixed UTC offset. Store both boundaries as UTC instants.
export function meteredPeriod(at = new Date()) {
  const offset = 330 * 60_000;
  const local = new Date(at.getTime() + offset);
  const boundary = (month: number) => new Date(Date.UTC(local.getUTCFullYear(), month, 1) - offset);
  return { periodStart: boundary(local.getUTCMonth()), periodEnd: boundary(local.getUTCMonth() + 1) };
}

export async function accrueMeteredResult(db: Prisma.TransactionClient, userId: number, rate: number) {
  // Select the month at settlement, even when the request crossed midnight.
  // An issued bill is immutable. A close racing the upsert retries in the new month.
  for (let attempt = 0; attempt < 2; attempt++) {
    const [{ at }] = await db.$queryRaw<{ at: Date }[]>`SELECT clock_timestamp() AS at`;
    const { periodStart, periodEnd } = meteredPeriod(at);
    const [bill] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "ApiUsageBill" ("id", "userId", "periodStart", "periodEnd", "units", "amountMinor")
      VALUES (${randomUUID()}, ${userId}, ${periodStart}, ${periodEnd}, 1, ${rate})
      ON CONFLICT ("userId", "periodStart") DO UPDATE
      SET "units" = "ApiUsageBill"."units" + 1, "amountMinor" = "ApiUsageBill"."amountMinor" + EXCLUDED."amountMinor"
      WHERE "ApiUsageBill"."issuedAt" IS NULL RETURNING "id"`;
    if (bill) return bill.id;
  }
  throw new Error('METERED_PERIOD_CLOSED');
}

export const issueMonthlyApiBills = (db: PrismaClient) => db.$executeRaw`
  UPDATE "ApiUsageBill" SET "issuedAt" = "periodEnd"
  WHERE "issuedAt" IS NULL AND "periodEnd" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')`;
