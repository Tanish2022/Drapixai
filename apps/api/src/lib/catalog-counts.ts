import type { PrismaClient } from '@prisma/client';

type CatalogCounts = {
  uploadedGarmentCount: number;
  cacheReadyGarmentCount: number;
  discoveredProductCount: number;
  suggestedMatchCount: number;
  confirmedMatchCount: number;
  approvedTryOnResultCount: number;
  deliveredSetupResults: { garmentId: string; productId: string; reviewed: boolean }[];
};

// One parameterized statement instead of six trips through the shared pool.
// Aggregate each relationship separately so rows cannot multiply across joins.
export async function getCatalogCounts(prisma: Pick<PrismaClient, '$queryRaw'>, userId: number) {
  const [counts] = await prisma.$queryRaw<CatalogCounts[]>`
    SELECT garments.*, matches.*,
      -- Dashboard SDK deliveries are recorded in TryOnResult, not the legacy
      -- render queue. Use the latest confirmed preview of each specific pair.
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'productId', preview."productId", 'garmentId', preview."garmentId", 'reviewed', preview.reviewed
        ))
        FROM (
          SELECT * FROM (
            SELECT DISTINCT ON (r."productId", r."garmentId") r."productId", r."garmentId", r.id,
              (r.status = 'approved' AND r."approvedAt" IS NOT NULL AND r."rejectedAt" IS NULL
                AND (r.warnings IS NULL OR r.warnings = '[]'::jsonb)) AS reviewed
            FROM "TryOnResult" r
            JOIN "UsageReservation" u ON u."tryOnResultId" = r.id AND u."userId" = r."userId"
              AND u."apiKeyId" = r."apiKeyId" AND u."requestId" = r."requestId"
            JOIN "ApiKey" k ON k.id = u."apiKeyId" AND k."userId" = u."userId"
            WHERE r."userId" = ${userId} AND k.kind = 'dashboard' AND u.kind = 'tryon'
              AND u.status = 'committed' AND u."deliveryProof" IS NOT NULL
              AND r."productId" IS NOT NULL AND r."garmentId" IS NOT NULL
            ORDER BY r."productId", r."garmentId", r."createdAt" DESC, r.id DESC
          ) latest ORDER BY id DESC LIMIT 50
        ) preview
      ), '[]'::jsonb) AS "deliveredSetupResults",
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
