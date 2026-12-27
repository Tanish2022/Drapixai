import { unsupportedGarmentNotice, type GarmentFamily } from './product-catalog';
import { stockSkuApproved } from './stock-fashn-receipt';
import { Prisma, PrismaClient } from '@prisma/client';
import crypto from 'crypto';
import { CatalogSyncInputItem, detectCatalogCategory, normalizeCatalogItem } from './catalog-feed';

type MatchCandidate = {
  productId: string;
  productName?: string | null;
  confidence: number;
  reason: string;
};

const normalizeText = (value: unknown) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const tokenize = (value: unknown) =>
  Array.from(new Set(normalizeText(value).split(/\s+/).filter((token) => token.length > 1)));

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');

export const humanizeIdentifier = (value: string) =>
  value
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());

export const buildGarmentAssetId = (rawLabel: string) => {
  const base = slugify(rawLabel) || 'garment';
  return `${base}-${crypto.randomBytes(6).toString('hex')}`;
};

const listActualGarments = async (prisma: Prisma.TransactionClient, userId: number) =>
  prisma.garment.findMany({
    where: {
      userId,
      status: { not: 'rejected' },
      OR: [
        { originalUrl: { not: null } },
        { cacheKey: { not: null } },
        { thumbnailUrl: { not: null } },
      ],
    },
    orderBy: { updatedAt: 'desc' },
  });

const scoreMatch = (
  garment: { garmentId: string; displayName?: string | null; productName?: string | null; category?: string | null; garmentType?: string | null },
  product: { productId: string; productName?: string | null; category?: string | null; garmentType?: string | null }
): MatchCandidate | null => {
  if ((garment.garmentType || 'upper') !== (product.garmentType || 'upper')) return null;
  const garmentId = normalizeText(garment.garmentId);
  const productId = normalizeText(product.productId);
  const garmentLabel = normalizeText(garment.displayName || garment.productName || garment.garmentId);
  const productLabel = normalizeText(product.productName || product.productId);
  const garmentCategory = normalizeText(`${garment.category || ''} ${garment.garmentType || ''}`);
  const productCategory = normalizeText(`${product.category || ''} ${product.garmentType || ''}`);

  let confidence = 0;
  const reasons: string[] = [];

  if (garmentId && productId && garmentId === productId) {
    confidence += 0.98;
    reasons.push('exact product id match');
  } else if (garmentId && productId && (garmentId.includes(productId) || productId.includes(garmentId))) {
    confidence += 0.65;
    reasons.push('similar asset and product ids');
  }

  if (garmentLabel && productLabel && garmentLabel === productLabel) {
    confidence += 0.9;
    reasons.push('matching garment and product names');
  }

  const garmentTokens = tokenize(`${garment.displayName || ''} ${garment.productName || ''} ${garment.garmentId}`);
  const productTokens = tokenize(`${product.productName || ''} ${product.productId} ${product.category || ''}`);
  const overlap = garmentTokens.filter((token) => productTokens.includes(token));
  if (overlap.length) {
    confidence += Math.min(0.55, overlap.length * 0.16);
    reasons.push(`shared terms: ${overlap.slice(0, 3).join(', ')}`);
  }

  if (garmentCategory && productCategory && (garmentCategory === productCategory || garmentCategory.includes(productCategory) || productCategory.includes(garmentCategory))) {
    confidence += 0.18;
    reasons.push('matching category context');
  }

  if (confidence < 0.24) {
    return null;
  }

  return {
    productId: product.productId,
    productName: product.productName,
    confidence: Math.min(0.99, Number(confidence.toFixed(2))),
    reason: reasons.join(' | '),
  };
};

export const recomputeGarmentMatchesForUser = async (prisma: Prisma.TransactionClient, userId: number) => {
  const [garments, products, existingMatches] = await Promise.all([
    listActualGarments(prisma, userId),
    prisma.catalogProduct.findMany({ where: { userId, status: { notIn: ['archived', 'catalog_only'] } }, orderBy: { updatedAt: 'desc' } }),
    prisma.garmentMatch.findMany({ where: { userId } }),
  ]);

  const existingByGarmentId = new Map(existingMatches.map((match) => [match.garmentId, match]));

  for (const garment of garments) {
    const current = existingByGarmentId.get(garment.garmentId);

    if (current?.status === 'confirmed' && current.confirmedProductId) {
      const stillExists = products.some((product) => product.productId === current.confirmedProductId
        && (product.garmentType || 'upper') === (garment.garmentType || 'upper'));
      if (!stillExists) {
        await prisma.garmentMatch.update({
          where: { userId_garmentId: { userId, garmentId: garment.garmentId } },
          data: {
            confirmedProductId: null,
            status: 'unmatched',
            confidence: null,
            matchReason: 'The product is missing or its garment family changed. Review the match.',
          },
        });
      }
      continue;
    }

    const best = products
      .map((product) => scoreMatch(garment, product))
      .filter((candidate): candidate is MatchCandidate => Boolean(candidate))
      .sort((left, right) => right.confidence - left.confidence)[0];

    const nextData = best
      ? {
          suggestedProductId: best.productId,
          confirmedProductId: null,
          status: 'suggested',
          confidence: best.confidence,
          matchReason: best.reason,
        }
      : {
          suggestedProductId: null,
          confirmedProductId: null,
          status: 'unmatched',
          confidence: null,
          matchReason: products.length ? 'No confident catalog match yet.' : 'Run catalog discovery first.',
        };

    await prisma.garmentMatch.upsert({
      where: { userId_garmentId: { userId, garmentId: garment.garmentId } },
      update: nextData,
      create: { userId, garmentId: garment.garmentId, ...nextData },
    });
  }
};

export const upsertCatalogProductsForUser = async (
  prisma: Prisma.TransactionClient,
  userId: number,
  sourceItems: CatalogSyncInputItem[],
  source = 'manual',
  recompute = true,
) => {
  const normalizedItems = sourceItems
    .map((item) => normalizeCatalogItem(item))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const uniqueItems = Array.from(new Map(normalizedItems.map((item) => [item.productId, item])).values());
  const discovered: Array<{ productId: string; status: string; category?: string; garmentType: GarmentFamily }> = [];
  const skipped: Array<{ productId: string; reason: string; message: string }> = [];
  const snapshotRows: Prisma.Sql[] = [];

  for (const item of uniqueItems) {
    const detectedCategory = detectCatalogCategory(item);
    const garmentType = detectedCategory?.family;
    if (!garmentType) {
      skipped.push({ productId: item.productId, reason: 'UNSUPPORTED_GARMENT_CATEGORY',
        message: unsupportedGarmentNotice });
      continue;
    }

    // Shopify commits a complete snapshot in one short transaction. Batch its
    // parameterized writes instead of one database round trip per catalog row.
    if (!recompute || source.startsWith('shopify:')) {
      // Keep gated Shopify families as metadata only, even for variants.
      const catalogOnly = source.startsWith('shopify:') && garmentType !== 'upper';
      const status = catalogOnly ? 'catalog_only' : 'discovered';
      snapshotRows.push(Prisma.sql`(${userId}, ${item.productId}, ${item.parentProductId}, ${item.isVariant}, ${item.productName}, ${detectedCategory.label}, ${garmentType}, ${catalogOnly ? null : item.imageUrl}, ${source}, ${status}, ${catalogOnly ? 'catalog_only' : 'not_queued'}, CURRENT_TIMESTAMP)`);
      discovered.push({productId: item.productId, status, category: detectedCategory.label, garmentType});
      continue;
    }

    const record = await prisma.catalogProduct.upsert({
      where: { userId_productId: { userId, productId: item.productId } },
      update: {
        parentProductId: item.parentProductId,
        isVariant: item.isVariant,
        productName: item.productName,
        category: detectedCategory.label,
        garmentType,
        imageUrl: item.imageUrl,
        source,
        status: 'discovered',
      },
      create: {
        userId,
        productId: item.productId,
        parentProductId: item.parentProductId,
        isVariant: item.isVariant,
        productName: item.productName,
        category: detectedCategory.label,
        garmentType,
        imageUrl: item.imageUrl,
        source,
        status: 'discovered',
      },
    });

    discovered.push({ productId: record.productId, status: record.status, category: detectedCategory.label, garmentType });
  }

  for (let start = 0; start < snapshotRows.length; start += 200) {
    await prisma.$executeRaw(Prisma.sql`INSERT INTO "CatalogProduct"
      ("userId", "productId", "parentProductId", "isVariant", "productName", "category", "garmentType", "imageUrl", "source", "status", "preparationStatus", "updatedAt")
      VALUES ${Prisma.join(snapshotRows.slice(start, start + 200))}
      ON CONFLICT ("userId", "productId") DO UPDATE SET "parentProductId" = EXCLUDED."parentProductId",
        "isVariant" = EXCLUDED."isVariant", "productName" = EXCLUDED."productName", "category" = EXCLUDED."category",
        "garmentType" = EXCLUDED."garmentType", "imageUrl" = EXCLUDED."imageUrl", "source" = EXCLUDED."source",
        "status" = EXCLUDED."status", "updatedAt" = EXCLUDED."updatedAt",
        "preparationStatus" = CASE
          WHEN "CatalogProduct"."preparationStatus" IN ('processing', 'reconciliation_required') THEN "CatalogProduct"."preparationStatus"
          WHEN EXCLUDED."status" = 'catalog_only' OR "CatalogProduct"."preparationStatus" = 'catalog_only' THEN EXCLUDED."preparationStatus"
          ELSE "CatalogProduct"."preparationStatus" END`);
  }
  if (recompute) await recomputeGarmentMatchesForUser(prisma, userId);
  return { discovered, skipped };
};

export const confirmGarmentMatch = async (
  prisma: PrismaClient,
  userId: number,
  garmentId: string,
  productId: string
) => {
  return prisma.$transaction(async (transaction) => {
    // Serialize confirmation with a sync that can reclassify this SKU.
    const [product] = await transaction.$queryRaw<Array<{garmentType: string | null; status: string}>>`
      SELECT "garmentType", "status" FROM "CatalogProduct"
      WHERE "userId" = ${userId} AND "productId" = ${productId} FOR UPDATE`;
    if (!product || product.status === 'archived') throw new Error('PRODUCT_NOT_FOUND');
    if (product.status === 'catalog_only') throw new Error('PRODUCT_CATALOG_ONLY');
    const garment = await transaction.garment.findUnique({ where: { userId_garmentId: { userId, garmentId } } });
    if (!garment) throw new Error('GARMENT_NOT_FOUND');
    if ((garment.garmentType || 'upper') !== (product.garmentType || 'upper')) {
      throw new Error('GARMENT_PRODUCT_TYPE_MISMATCH');
    }
    if (!stockSkuApproved(garment)) throw new Error('GARMENT_NOT_APPROVED');
    await transaction.garmentMatch.updateMany({
      where: { userId, confirmedProductId: productId, NOT: { garmentId } },
      data: { confirmedProductId: null, status: 'suggested' },
    });
    const match = await transaction.garmentMatch.upsert({
      where: { userId_garmentId: { userId, garmentId } },
      update: {
        suggestedProductId: productId,
        confirmedProductId: productId,
        status: 'confirmed',
        confidence: 1,
        matchReason: 'Confirmed by brand operator.',
      },
      create: {
        userId,
        garmentId,
        suggestedProductId: productId,
        confirmedProductId: productId,
        status: 'confirmed',
        confidence: 1,
        matchReason: 'Confirmed by brand operator.',
      },
    });
    await transaction.catalogProduct.updateMany({
      where: { userId, productId, preparedGarmentId: garmentId },
      data: { preparationStatus: 'ready' },
    });
    return match;
  });
};

export const clearConfirmedGarmentMatch = async (prisma: PrismaClient, userId: number, garmentId: string) => {
  const match = await prisma.garmentMatch.findUnique({
    where: { userId_garmentId: { userId, garmentId } },
  });

  if (!match) {
    return null;
  }

  await prisma.garmentMatch.update({
    where: { userId_garmentId: { userId, garmentId } },
    data: { confirmedProductId: null },
  });
  await prisma.catalogProduct.updateMany({
    where: { userId, preparedGarmentId: garmentId, preparationStatus: 'ready' },
    data: { preparationStatus: 'prepared' },
  });

  await recomputeGarmentMatchesForUser(prisma, userId);
  return prisma.garmentMatch.findUnique({
    where: { userId_garmentId: { userId, garmentId } },
  });
};

// Token issuance authorizes up to 50 products. Treat ambiguous mappings as unavailable.
export async function unavailableStorefrontProducts(prisma: PrismaClient, userId: number, productIds: string[]) {
  const matches = await prisma.garmentMatch.findMany({
    where: { userId, status: 'confirmed', confirmedProductId: { in: productIds } },
    select: { confirmedProductId: true, garmentId: true },
  });
  if (!matches.length) return productIds;
  const garments = await prisma.garment.findMany({
    where: { userId, garmentId: { in: matches.map(match => match.garmentId) } },
    select: { garmentId: true, status: true, cacheKey: true, garmentType: true },
  });
  const approved = new Set(garments.filter(stockSkuApproved).map(garment => garment.garmentId));
  const eligible = new Map<string, boolean>();
  for (const match of matches) {
    if (match.confirmedProductId) {
      eligible.set(match.confirmedProductId, !eligible.has(match.confirmedProductId) && approved.has(match.garmentId));
    }
  }
  return productIds.filter(id => !eligible.get(id));
}

export const resolveConfirmedGarmentForProduct = async (
  prisma: PrismaClient,
  userId: number,
  productIdOrGarmentId: string
) => {
  const match = await prisma.garmentMatch.findFirst({
    where: {
      userId,
      confirmedProductId: productIdOrGarmentId,
      status: 'confirmed',
    },
  });

  if (!match) {
    return null;
  }

  const garment = await prisma.garment.findUnique({
    where: { userId_garmentId: { userId, garmentId: match.garmentId } },
  });
  return garment && stockSkuApproved(garment) ? garment : null;
};
