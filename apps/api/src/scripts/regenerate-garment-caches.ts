import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import fs from 'fs';
import { createHash } from 'crypto';
import path from 'path';
import { createStorageClient } from '../lib/storage';
import { safeFetchBuffer } from '../lib/remote-fetch';
import { formatLogError, readLocalUploadFile } from '../lib/security';
import { aiFetch } from '../lib/ai-client';
import { stockPreparationKey, STOCK_UPPER_CACHE, STOCK_LOWER_CACHE } from '../lib/stock-fashn-receipt';

type GarmentPreprocessResponse = {
  cache_key?: string;
  reason?: string;
  profile_label?: string;
};

const prisma = new PrismaClient();
const s3 = createStorageClient();
const AI_URL = process.env.DRAPIXAI_AI_URL || 'http://localhost:8080';
const CACHE_VERSION = STOCK_UPPER_CACHE;
const LOWER_BODY_CACHE_VERSION = STOCK_LOWER_CACHE;
const ADMIN_TOKEN = process.env.DRAPIXAI_ADMIN_TOKEN || '';
const ADMIN_BYPASS = (process.env.DRAPIXAI_CACHE_REGEN_ADMIN_BYPASS || '0') === '1';
const AI_SERVICE_TOKEN = process.env.DRAPIXAI_AI_SERVICE_TOKEN || '';
const getAiHeaders = (headers: Record<string, string> = {}) => ({
  ...headers,
  ...(AI_SERVICE_TOKEN ? { 'x-drapixai-service-token': AI_SERVICE_TOKEN } : {}),
});

const normalizeGarmentType = (value: string | null | undefined) => {
  const normalized = String(value || 'upper').trim().toLowerCase().replace(/-/g, '_');
  if (normalized === 'lower' || normalized === 'lower_body') return 'lower';
  if (normalized === 'upper' || normalized === 'upper_body') return 'upper';
  return null;
};

const expectedCacheVersionFor = (garmentType: string) =>
  garmentType === 'lower' ? LOWER_BODY_CACHE_VERSION : CACHE_VERSION;

const isDatabaseConnectionError = (error: unknown) => {
  const value = error as { code?: string; message?: string };
  const message = String(value?.message || '');
  return value?.code === 'P1001'
    || message.includes("Can't reach database server")
    || message.includes('ECONNREFUSED')
    || message.includes('Connection refused');
};

const redactSensitiveText = (input: unknown) => {
  return String(input || '')
    .replace(/(postgres(?:ql)?:\/\/)([^:@\s/]+):([^@\s]+)@/gi, '$1[redacted]:[redacted]@')
    .replace(/(DATABASE_URL=)([^\s]+)/gi, '$1[redacted]');
};

const printDatabaseHelp = (error: unknown) => {
  const value = error as { message?: string };
  console.error('Cache regeneration cannot reach the DrapixAI database.');
  console.error('Start Postgres before running this command, then retry:');
  console.error('  docker-compose up -d postgres redis minio');
  console.error('  npm --prefix apps/api run prisma:generate');
  console.error('  npm --prefix apps/api run garments:regenerate-cache -- --dry-run');
  console.error('');
  console.error(`DATABASE_URL configured: ${process.env.DATABASE_URL ? 'yes' : 'no'}`);
  console.error(`Original error: ${redactSensitiveText(value?.message || error).split('\n')[0]}`);
};

const fetchStoredImage = async (storedUrl: string | null | undefined): Promise<Buffer | null> => {
  if (!storedUrl) return null;
  if (storedUrl.startsWith('local:')) {
    return readLocalUploadFile(storedUrl);
  }
  if (storedUrl.startsWith('s3://')) {
    const rest = storedUrl.replace('s3://', '');
    const [bucket, ...keyParts] = rest.split('/');
    const key = keyParts.join('/');
    const resp: any = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const chunks: Buffer[] = [];
    for await (const chunk of resp.Body) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
  if (/^https?:\/\//i.test(storedUrl)) {
    const { response, buffer } = await safeFetchBuffer(storedUrl, {
      allowedProtocols: ['https:'],
      maxBytes: Number(process.env.DRAPIXAI_GARMENT_SOURCE_MAX_BYTES || 12 * 1024 * 1024),
      timeoutMs: 10000,
    });
    if (!response.ok) return null;
    return buffer;
  }
  return null;
};

const getErrorCode = (raw: string) => {
  try {
    const parsed = JSON.parse(raw) as { detail?: string; error?: string; message?: string };
    const value = parsed.detail || parsed.error || parsed.message || raw;
    return value.startsWith('GARMENT_INVALID:') ? value.replace('GARMENT_INVALID:', '') : value;
  } catch {
    return raw.startsWith('GARMENT_INVALID:') ? raw.replace('GARMENT_INVALID:', '') : raw;
  }
};

const main = async () => {
  const dryRun = process.argv.includes('--dry-run');
  const onlyUserIdArg = process.argv.find((arg) => arg.startsWith('--user-id='));
  const onlyUserId = onlyUserIdArg ? Number(onlyUserIdArg.split('=')[1]) : null;

  let garments;
  try {
    garments = await prisma.garment.findMany({
      where: {
        ...(onlyUserId ? { userId: onlyUserId } : {}),
        originalUrl: { not: null },
      },
      orderBy: [{ userId: 'asc' }, { garmentId: 'asc' }],
    });
  } catch (error) {
    if (isDatabaseConnectionError(error)) {
      printDatabaseHelp(error);
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const summary = {
    cacheVersion: CACHE_VERSION,
    lowerBodyCacheVersion: LOWER_BODY_CACHE_VERSION,
    dryRun,
    total: garments.length,
    ready: 0,
    failed: 0,
    skipped: 0,
    items: [] as Array<{
      userId: number;
      garmentId: string;
      status: 'ready' | 'failed' | 'skipped';
      cacheKey?: string;
      storedStatus?: string;
      reason?: string;
    }>,
  };

  for (const garment of garments) {
    const label = `${garment.userId}/${garment.garmentId}`;
    const garmentType = normalizeGarmentType(garment.garmentType);
    if (!garmentType || (garmentType === 'lower' && process.env.DRAPIXAI_ENABLE_LOWER_BODY !== '1')) {
      summary.skipped += 1;
      summary.items.push({ userId: garment.userId, garmentId: garment.garmentId, status: 'skipped', reason: 'GARMENT_TYPE_UNAVAILABLE' });
      continue;
    }
    const storedStatus = 'pending';
    const originalBytes = await fetchStoredImage(garment.originalUrl);
    if (!originalBytes) {
      const reason = 'ORIGINAL_IMAGE_NOT_FOUND';
      summary.failed += 1;
      summary.items.push({ userId: garment.userId, garmentId: garment.garmentId, status: 'failed', reason });
      if (!dryRun) {
        await prisma.garment.update({
          where: { id: garment.id },
          data: { status: 'pending', rejectedReason: `CACHE_REGEN_FAILED:${reason}` },
        });
      }
      console.log(`[failed] ${label} ${reason}`);
      continue;
    }

    if (dryRun) {
      summary.skipped += 1;
      summary.items.push({ userId: garment.userId, garmentId: garment.garmentId, status: 'skipped', reason: 'DRY_RUN' });
      console.log(`[dry-run] ${label}`);
      continue;
    }

    try {
      const response = await aiFetch(`${AI_URL}/ai/garment/preprocess/base64`, {
        method: 'POST',
        headers: getAiHeaders({
          'Content-Type': 'application/json',
          ...(ADMIN_BYPASS && ADMIN_TOKEN ? { 'x-admin-token': ADMIN_TOKEN } : {}),
        }),
        body: JSON.stringify({
          cloth_image_base64: originalBytes.toString('base64'),
          brand_id: String(garment.userId),
          garment_id: garment.garmentId,
          category: garment.category || undefined,
          product_name: garment.productName || garment.displayName || garment.garmentId,
          garment_type: garmentType,
          admin_bypass: ADMIN_BYPASS,
        }),
      });

      if (!response.ok) {
        const raw = await response.text();
        throw new Error(getErrorCode(raw || 'AI_PREPROCESS_FAILED'));
      }

      const result = (await response.json()) as GarmentPreprocessResponse;
      if (!result.cache_key) {
        throw new Error('CACHE_KEY_MISSING');
      }
      if (!stockPreparationKey(result.cache_key, garmentType, garment.userId, garment.garmentId, createHash('sha256').update(originalBytes).digest('hex'))) {
        throw new Error(`CACHE_VERSION_MISMATCH:${expectedCacheVersionFor(garmentType)}`);
      }

      await prisma.garment.update({
        where: { id: garment.id },
        data: {
          cacheKey: result.cache_key,
          status: storedStatus,
          rejectedReason: null,
          category: garment.category || result.profile_label || (garmentType === 'lower' ? 'Lower-Body Garment' : 'Upper-Body Garment'),
          garmentType,
        },
      });

      summary.ready += 1;
      summary.items.push({
        userId: garment.userId,
        garmentId: garment.garmentId,
        status: 'ready',
        cacheKey: result.cache_key,
        storedStatus,
        reason: result.reason,
      });
      console.log(`[ready] ${label} ${result.cache_key}${storedStatus === 'pending' ? ' stored=pending-review' : ''}`);
    } catch (error: any) {
      const reason = String(error?.message || 'CACHE_REGEN_FAILED').slice(0, 180);
      summary.failed += 1;
      summary.items.push({ userId: garment.userId, garmentId: garment.garmentId, status: 'failed', reason });
      await prisma.garment.update({
        where: { id: garment.id },
        data: { status: 'pending', rejectedReason: `CACHE_REGEN_FAILED:${reason}` },
      });
      console.log(`[failed] ${label} ${reason}`);
    }
  }

  const reportDir = path.join('runtime', 'cache-regeneration');
  fs.mkdirSync(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, `garment-cache-${CACHE_VERSION}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2));

  console.log(`\nCache regeneration report: ${reportPath}`);
  console.log(`Ready: ${summary.ready} / Failed: ${summary.failed} / Skipped: ${summary.skipped} / Total: ${summary.total}`);

  if (summary.failed > 0) {
    process.exitCode = 1;
  }
};

main()
  .catch((error) => {
    console.error(formatLogError(error));
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
