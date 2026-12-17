import type { PrismaClient } from '@prisma/client';

type CatalogCounts = {
  uploadedGarmentCount: number;
  cacheReadyGarmentCount: number;
  discoveredProductCount: number;
  suggestedMatchCount: number;
  confirmedMatchCount: number;
  approvedTryOnResultCount: number;
};

// One parameterized statement instead of six trips through the shared pool.
// Aggregate each relationship separately so rows cannot multiply across joins.
export async function getCatalogCounts(prisma: Pick<PrismaClient, '$queryRaw'>, userId: number) {
  const [counts] = await prisma.$queryRaw<CatalogCounts[]>`
    SELECT garments.*, matches.*,
      (SELECT count(*)::int FROM "CatalogProduct" WHERE "userId" = ${userId}) AS "discoveredProductCount",
      (SELECT count(*)::int FROM "TryOnResult" WHERE "userId" = ${userId} AND status = 'approved') AS "approvedTryOnResultCount"
    FROM (
      SELECT
        (count(*) FILTER (WHERE "originalUrl" IS NOT NULL OR "cacheKey" IS NOT NULL OR "thumbnailUrl" IS NOT NULL))::int AS "uploadedGarmentCount",
        (count(*) FILTER (WHERE status = 'ready' AND "cacheKey" IS NOT NULL))::int AS "cacheReadyGarmentCount"
      FROM "Garment" WHERE "userId" = ${userId}
    ) AS garments
    CROSS JOIN (
      SELECT
        (count(*) FILTER (WHERE "suggestedProductId" IS NOT NULL))::int AS "suggestedMatchCount",
        (count(*) FILTER (WHERE status = 'confirmed' AND "confirmedProductId" IS NOT NULL))::int AS "confirmedMatchCount"
      FROM "GarmentMatch" WHERE "userId" = ${userId}
    ) AS matches
  `;
  return counts;
}
