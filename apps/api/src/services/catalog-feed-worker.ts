import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { parseCatalogFeed } from '../lib/catalog-feed';
import { upsertCatalogProductsForUser, recomputeGarmentMatchesForUser } from '../lib/catalog-matching';
import { safeFetchText } from '../lib/remote-fetch';

const prefix = 'FEED_QUEUED:';

const normalizeCatalogSyncFailure = (error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  if (message.startsWith('Feed request failed with status ')) return 'CATALOG_FEED_REQUEST_FAILED';
  if (message.includes('timeout') || message.includes('aborted')) return 'CATALOG_FEED_TIMEOUT';
  if (message.includes('redirect')) return 'CATALOG_FEED_REDIRECT_BLOCKED';
  if (message.includes('protocol')) return 'CATALOG_FEED_PROTOCOL_BLOCKED';
  if (message.includes('parse') || message.includes('CSV') || message.includes('JSON')) return 'CATALOG_FEED_PARSE_FAILED';
  return 'CATALOG_SYNC_FAILED';
};

export async function queueFeedImport(db: PrismaClient, userId: number, feedUrl: string) {
  const updated = await db.user.updateMany({
    where: { id: userId, catalogFeedUrl: feedUrl, OR: [
      { catalogLastSyncStatus: null }, { NOT: { catalogLastSyncStatus: { startsWith: prefix } } },
    ] },
    data: { catalogLastSyncStatus: prefix + randomUUID() },
  });
  if (!updated.count && !await db.user.count({ where: { id: userId, catalogFeedUrl: feedUrl, catalogLastSyncStatus: { startsWith: prefix } } })) {
    throw new Error('CATALOG_SETTINGS_CHANGED');
  }
}

export async function processFeedImports(db: PrismaClient) {
  const jobs = await db.user.findMany({
    where: { catalogLastSyncStatus: { startsWith: prefix }, catalogFeedUrl: { not: null } },
    orderBy: { id: 'asc' }, take: 4,
    select: { id: true, catalogLastSyncStatus: true, catalogFeedUrl: true, catalogSyncSource: true },
  });
  for (const job of jobs) {
    try {
      const { response, text } = await safeFetchText(job.catalogFeedUrl!, {
        allowedProtocols: ['https:'], maxBytes: Number(process.env.DRAPIXAI_CATALOG_FEED_MAX_BYTES || 2 * 1024 * 1024), timeoutMs: 10000,
      });
      if (!response.ok) throw new Error(`Feed request failed with status ${response.status}`);
      const source = job.catalogSyncSource || 'feed_url';
      const items = parseCatalogFeed(text, response.headers.get('content-type') || '', source);
      // This compare-and-lock is inside the import transaction. A crashed worker
      // leaves the request queued. A second worker or a changed feed cannot publish stale results.
      await db.$transaction(async tx => {
        const claimed = await tx.user.updateMany({ where: job, data: { catalogLastSyncStatus: 'FEED_IMPORTING' } });
        if (!claimed.count) return;
        const { discovered, skipped } = await upsertCatalogProductsForUser(tx, job.id, items, source, false);
        await recomputeGarmentMatchesForUser(tx, job.id);
        await tx.user.update({ where: { id: job.id }, data: {
          catalogLastSyncedAt: new Date(), catalogLastSyncStatus: `SYNCED_${discovered.length}_SKIPPED_${skipped.length}`,
        } });
      }, { timeout: 60000 });
    } catch (error) {
      await db.user.updateMany({ where: job, data: { catalogLastSyncStatus: 'FAILED:' + normalizeCatalogSyncFailure(error) } });
    }
  }
}
