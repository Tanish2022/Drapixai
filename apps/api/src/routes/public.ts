import { Router } from 'express';
import { aiFetch, aiTransportFailure } from '../lib/ai-client';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import multer from 'multer';
import { limitShopperBuffers, shopperByteLimit } from '../lib/shopper-upload';
import crypto from 'crypto';
import { createRateLimitMiddleware } from '../lib/rate-limit';
import { appendSecurityAudit } from '../lib/audit-log';
import { formatLogError, isAllowedImageFileContent, isAllowedImageUpload, removeUploadedFile, sanitizeUpstreamError } from '../lib/security';
import {
  SHOPPER_MEDIA_RETENTION,
  SHOPPER_PRIVACY_POLICY_VERSION,
  SHOPPER_TRAINING_USE,
} from '../lib/privacy';
import { acceptPublicDemoOutput } from '../lib/public-demo-result';
import { validateMultipartFields } from '../lib/input-validation';
import { queueEnabled, queueReference, cancelQueue, pollQueue, acquireTryOnSlot, dispatchTryOnSlot, observeTryOnTerminalResponse, releaseTryOnSlot } from '../lib/tryon-concurrency';
import { aiRequestSignal } from '../lib/ai-request-signal';
import { requireTryOnIntake } from '../lib/tryon-intake';
import { STOCK_UPPER_CACHE, stockFashnReceipt } from '../lib/stock-fashn-receipt';
import { recordHomeVital } from '../lib/operational-metrics';
import { parseWebsiteAnalytics } from '../lib/website-analytics';

const router = Router();

const AI_URL = process.env.DRAPIXAI_AI_URL || 'http://localhost:8080';
const AI_SERVICE_TOKEN = process.env.DRAPIXAI_AI_SERVICE_TOKEN || '';
const getAiHeaders = (headers: Record<string, string> = {}) => ({
  ...headers,
  ...(AI_SERVICE_TOKEN ? { 'x-drapixai-service-token': AI_SERVICE_TOKEN } : {}),
});
const PUBLIC_GARMENT_VALIDATION_CODES = new Set([
  'MODEL_WORN_GARMENT',
  'GARMENT_TOO_LONG',
  'LOW_RESOLUTION',
  'IMAGE_BLURRY',
  'GARMENT_CATEGORY_UNSUPPORTED',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: shopperByteLimit, files: 2, parts: 15, fieldSize: 8 * 1024, fields: 12 },
  fileFilter: (_req, file, callback) => {
    callback(null, isAllowedImageUpload(file));
  },
});



const parseJsonSafe = <T>(value: string): T | null => {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
};

const getGarmentValidationCode = (raw: string) => {
  const parsed = parseJsonSafe<{ detail?: string; error?: string }>(raw);
  const detail = parsed?.detail || parsed?.error || '';
  const normalized = detail.startsWith('GARMENT_INVALID:')
    ? detail.replace('GARMENT_INVALID:', '')
    : detail;
  return PUBLIC_GARMENT_VALIDATION_CODES.has(normalized) ? normalized : 'GARMENT_PREPROCESS_FAILED';
};

const getGarmentValidationMessage = (code: string) => {
  switch (code) {
    case 'MODEL_WORN_GARMENT':
      return 'Use a garment-only product image. Photos with a person wearing the garment are rejected in the public demo.';
    case 'GARMENT_TOO_LONG':
      return 'This garment is outside the current upper-body demo scope. Use a shorter upper-body garment.';
    case 'LOW_RESOLUTION':
      return 'Use a higher-resolution garment image for the demo.';
    case 'IMAGE_BLURRY':
      return 'The garment image is too blurry. Use a sharper product photo.';
    case 'GARMENT_CATEGORY_UNSUPPORTED':
      return 'That garment category is outside the current realism-focused demo scope. Try a shirt, t-shirt, polo, blouse, top, or short upper-body kurti.';
    default:
      return 'Garment preprocessing failed. Use one isolated upper-body garment on a plain background.';
  }
};

const trackWebsiteEvent = async (
  event: string,
  path: string | null,
  visitorId: string | null,
  referrer: string | null,
  metadata: Record<string, unknown> = {}
) => {
  await prisma.websiteEvent.create({
    data: {
      event,
      path: path || null,
      visitorId: visitorId || null,
      // Operational demo events also discard raw HTTP referrers.
      referrer: null,
      metadata: metadata as Prisma.InputJsonValue,
    },
  });
};

router.post('/performance/home', createRateLimitMiddleware(60, 15 * 60 * 1000), (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.sendStatus(recordHomeVital(req.body) ? 204 : 400);
});

router.post(
  '/events',
  createRateLimitMiddleware(120, 15 * 60 * 1000),
  async (req, res) => {
    try {
      const event = parseWebsiteAnalytics(req.body);
      if (!event) return res.status(400).json({ error: 'INVALID_EVENT' });
      await trackWebsiteEvent(event.event, event.path, event.visitorId, null, event.metadata);

      return res.json({ ok: true });
    } catch (error) {
      console.error('Website event tracking error:', formatLogError(error));
      return res.status(500).json({ error: 'EVENT_TRACK_FAILED' });
    }
  }
);

// The public demo shares one bounded tenant. Only an opaque random handle
// leaves the browser until the queue has room for this preview.
const demoRef = (nonce: unknown) => queueReference(0, 0, 'public-demo', nonce);
router.post('/demo/queue', createRateLimitMiddleware(150, 5 * 60 * 1000), requireTryOnIntake, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.headers['x-drapixai-eligibility'] !== 'adult') return res.sendStatus(403);
  const ref = demoRef(req.body?.queueNonce);
  if (!ref) return res.status(400).json({ error: 'INVALID_QUEUE_REFERENCE' });
  if (!queueEnabled()) return res.json({ enabled: false, ready: true });
  try {
    if (req.body.cancel === true) {
      await cancelQueue(0, ref);
      return res.sendStatus(204);
    }
    const place = await pollQueue(0, ref);
    if (!place) return res.status(429).json({ error: 'QUEUE_FULL' });
    return res.json({ enabled: true, ...place });
  } catch (error) {
    if (error instanceof Error && error.message === 'QUEUE_CLOSED') return res.sendStatus(410);
    return res.status(503).json({ error: 'QUEUE_UNAVAILABLE' });
  }
});

router.post(
  '/demo/tryon',
  createRateLimitMiddleware(3, 24 * 60 * 60 * 1000),
  requireTryOnIntake,
  limitShopperBuffers,
  upload.fields([
    { name: 'person_image', maxCount: 1 },
    { name: 'cloth_image', maxCount: 1 },
  ]),
  async (req: any, res) => {
    const inputFailure = validateMultipartFields(req.body);
    if (inputFailure || (req.body?.quality !== undefined && req.body.quality !== 'standard')) {
      const uploaded = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
      for (const files of Object.values(uploaded || {})) files.forEach(removeUploadedFile);
      return res.status(400).json({ error: inputFailure?.code ?? 'INVALID_QUALITY' });
    }
    const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
    const personFile = files?.person_image?.[0];
    const clothFile = files?.cloth_image?.[0];
    const requestId = crypto.randomUUID();
    let transientCacheKey: string | null = null;
    let publicDemoLease: Parameters<typeof releaseTryOnSlot>[0] | null = null;
    let consentRecorded = false;
    let cacheCleanupOutcome: 'not_created' | 'deleted' | 'failed' = 'not_created';

    if (!personFile || !clothFile) {
      removeUploadedFile(personFile);
      removeUploadedFile(clothFile);
      return res.status(400).json({ error: 'PERSON_AND_CLOTH_REQUIRED' });
    }

    const shopperConsent = String(req.body?.shopper_consent || '').trim().toLowerCase();
    const privacyPolicyVersion = String(req.body?.privacy_policy_version || '').trim();
    if (shopperConsent !== 'true' || privacyPolicyVersion !== SHOPPER_PRIVACY_POLICY_VERSION) {
      removeUploadedFile(personFile);
      removeUploadedFile(clothFile);
      return res.status(400).json({
        error: 'SHOPPER_CONSENT_REQUIRED',
        message: 'Explicit consent to transient try-on processing is required.',
        privacyPolicyVersion: SHOPPER_PRIVACY_POLICY_VERSION,
      });
    }
    res.setHeader('x-drapixai-media-retention', SHOPPER_MEDIA_RETENTION);
    res.setHeader('x-drapixai-training-use', SHOPPER_TRAINING_USE);

    if (!(await isAllowedImageFileContent(personFile)) || !(await isAllowedImageFileContent(clothFile))) {
      removeUploadedFile(personFile);
      removeUploadedFile(clothFile);
      return res.status(400).json({
        error: 'INVALID_IMAGE_CONTENT',
        message: 'Uploaded image content must match a supported JPEG, PNG, or WebP file.'
      });
    }

    const slot = await acquireTryOnSlot(0, aiRequestSignal(req, res), demoRef(req.body?.queueNonce));
    if (!slot.ok) {
      removeUploadedFile(personFile);
      removeUploadedFile(clothFile);
      const unavailable = slot.reason === 'CONCURRENCY_CONTROL_UNAVAILABLE';
      res.setHeader('Retry-After', '2');
      return res.status(unavailable ? 503 : 429).json({
        error: slot.reason,
        message: unavailable
          ? 'Try-on capacity control is temporarily unavailable.'
          : 'DrapixAI is processing the current GPU capacity. Please retry shortly.',
      });
    }
    publicDemoLease = slot.lease;

    try {
      await appendSecurityAudit(prisma, {
        actorUserId: null,
        actorRole: 'public_shopper',
        action: 'privacy.public_demo_consent.accepted',
        targetType: 'tryon_request',
        targetId: requestId,
        requestId,
        ip: req.ip,
        metadata: {
          privacyPolicyVersion,
          eligibility: 'adult_declaration',
          mediaRetention: SHOPPER_MEDIA_RETENTION,
          modelTrainingUse: SHOPPER_TRAINING_USE,
        },
      });
      consentRecorded = true;

      await trackWebsiteEvent('demo_tryon_started', '/demo', null, req.headers.referer || null, {
        source: 'public_demo',
      });

      const personBytes = personFile.buffer;
      const clothBytes = clothFile.buffer;

      const demoGarmentId = `demo-${crypto.randomUUID()}`;
      const preprocessResponse = await aiFetch(`${AI_URL}/ai/garment/preprocess/base64`, {
        method: 'POST',
        signal: AbortSignal.any([slot.lease.signal, aiRequestSignal(req, res)]),
        headers: getAiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          cloth_image_base64: clothBytes.toString('base64'),
          brand_id: 'public-demo',
          garment_id: demoGarmentId,
          admin_bypass: false,
        }),
      });

      if (!preprocessResponse.ok) {
        const errorText = await preprocessResponse.text();
        const error = getGarmentValidationCode(errorText || 'GARMENT_PREPROCESS_FAILED');
        return res.status(preprocessResponse.status).json({
          error,
          message: getGarmentValidationMessage(error),
        });
      }

      const preprocessResult = await preprocessResponse.json() as { cache_key?: string };
      const key = preprocessResult.cache_key;
      const parts = typeof key === 'string' ? key.split(':') : [];
      const clothHash = crypto.createHash('sha256').update(clothBytes).digest('hex');
      // An old worker can prepare a disposable garment. Only delete keys bound to this request.
      if (typeof key === 'string' && parts.length === 5 && /^[A-Za-z0-9_-]{1,100}$/.test(parts[0]) && parts[1] === 'public-demo'
        && parts[2] === demoGarmentId && /^[A-Za-z0-9_-]{1,80}$/.test(parts[3]) && parts[4] === clothHash) {
        transientCacheKey = key;
      }
      if (!transientCacheKey || parts[0] !== STOCK_UPPER_CACHE) {
        return res.status(502).json({ error: 'GARMENT_CACHE_MISMATCH' });
      }

      try { await dispatchTryOnSlot(slot.lease); }
      catch (error) { slot.lease.phase = 'terminal'; throw error; }
      const tryOnResponse = await aiFetch(`${AI_URL}/ai/tryon/demo/base64`, {
        method: 'POST',
        signal: AbortSignal.any([slot.lease.signal, aiRequestSignal(req, res)]),
        headers: getAiHeaders({ 'Content-Type': 'application/json', 'X-Request-ID': slot.lease.token }),
        body: JSON.stringify({
          user_id: 'public-demo',
          person_image_base64: personBytes.toString('base64'),
          cloth_image_base64: '',
          cloth_cache_key: transientCacheKey,
          quality: 'standard',
          garment_type: 'upper',
        }),
      });

      observeTryOnTerminalResponse(slot.lease, tryOnResponse);
      if (slot.lease.phase !== 'terminal') throw new Error(tryOnResponse.status === 504 ? 'AI_REQUEST_TIMEOUT' : 'AI_WORK_OUTCOME_UNCONFIRMED');
      if (!tryOnResponse.ok) {
        const errorText = await tryOnResponse.text();
        return res.status(tryOnResponse.status).json({
          error: sanitizeUpstreamError('DEMO_TRY_ON_FAILED', errorText),
          message: 'DrapixAI could not complete this demo try-on. Please retry with clearer front-facing inputs.',
        });
      }

      const modelReceipt = stockFashnReceipt(tryOnResponse.headers);
      if (!modelReceipt) return res.status(502).json({ error: 'TRYON_MODEL_IDENTITY_MISMATCH' });
      const engine = tryOnResponse.headers.get('x-drapixai-engine') || '';
      const qualityScore = tryOnResponse.headers.get('x-drapixai-quality-score') || '';
      const candidateCount = tryOnResponse.headers.get('x-drapixai-candidate-count') || '';
      const warnings = tryOnResponse.headers.get('x-drapixai-warnings') || '';
      const processingMs = tryOnResponse.headers.get('x-drapixai-processing-ms') || '';
      const timingJson = tryOnResponse.headers.get('x-drapixai-timing-json') || '';
      const parsedQualityScore = Number(qualityScore);
      const parsedWarnings = warnings.split(',').map((warning) => warning.trim()).filter(Boolean);
      const parsedTimingJson = timingJson ? parseJsonSafe<Record<string, unknown>>(timingJson) : null;
      const result = await acceptPublicDemoOutput({
        qualityScore: Number.isFinite(parsedQualityScore) ? parsedQualityScore : null,
        warnings: parsedWarnings,
        timingJson: parsedTimingJson,
      }, tryOnResponse, receipt => aiFetch(`${AI_URL}/ai/tryon/demo/settle`, {
        method: 'POST',
        signal: AbortSignal.any([aiRequestSignal(req, res), AbortSignal.timeout(5000)]),
        headers: getAiHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ receipt }),
      }));
      if (result.state === 'rejected') {
        await trackWebsiteEvent('demo_tryon_rejected', '/demo', null, req.headers.referer || null, {
          source: 'public_demo',
          qualityScore,
          candidateCount,
          warnings,
        });
        return res.status(422).json({
          error: 'TRYON_RESULT_NOT_PUBLISHABLE',
          message: 'DrapixAI could not produce a storefront-safe try-on for these inputs. Please retry with a clearer front-facing photo.',
        });
      }

      if (result.state === 'limited') {
        return res.status(429).json({ error: 'TRY_ON_LIMIT_EXCEEDED', message: 'The monthly public demo allowance has been reached.' });
      }
      if (result.state === 'unavailable') {
        return res.status(503).json({ error: 'DEMO_RESULT_UNAVAILABLE', message: 'The demo result is temporarily unavailable.' });
      }
      await trackWebsiteEvent('demo_tryon_succeeded', '/demo', null, req.headers.referer || null, {
        source: 'public_demo',
        engine,
        qualityScore,
        candidateCount,
        warnings,
        processingMs,
      }).catch(error => console.error('Demo success tracking failed:', formatLogError(error)));
      res.setHeader('Content-Type', result.mime);
      res.set(modelReceipt);
      res.setHeader('Cache-Control', 'no-store, private');
      if (engine) res.setHeader('x-drapixai-engine', engine);
      if (qualityScore) res.setHeader('x-drapixai-quality-score', qualityScore);
      if (candidateCount) res.setHeader('x-drapixai-candidate-count', candidateCount);
      if (warnings) res.setHeader('x-drapixai-warnings', warnings);
      if (processingMs) res.setHeader('x-drapixai-processing-ms', processingMs);
      if (timingJson) res.setHeader('x-drapixai-timing-json', timingJson);
      return res.send(result.bytes);
    } catch (error) {
      console.error('Public demo try-on error:', formatLogError(error));
      await trackWebsiteEvent('demo_tryon_failed', '/demo', null, req.headers.referer || null, {
        source: 'public_demo',
      }).catch(() => undefined);
      const failure = aiTransportFailure(error);
      if (failure) return res.status(failure.status).json(failure.body);
      return res.status(500).json({ error: 'DEMO_TRY_ON_FAILED' });
    } finally {
      if (publicDemoLease) await releaseTryOnSlot(publicDemoLease);
      if (transientCacheKey) {
        try {
          const cleanupResponse = await aiFetch(`${AI_URL}/ai/garment/cache/delete`, {
            method: 'POST',
            signal: AbortSignal.timeout(10_000),
            headers: getAiHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ cache_key: transientCacheKey }),
          });
          cacheCleanupOutcome = cleanupResponse.ok ? 'deleted' : 'failed';
          if (!cleanupResponse.ok) {
            console.error('Public demo transient garment cache cleanup failed:', `HTTP_${cleanupResponse.status}`);
          }
        } catch (error) {
          cacheCleanupOutcome = 'failed';
          console.error('Public demo transient garment cache cleanup failed:', formatLogError(error));
        }
      }
      removeUploadedFile(personFile);
      removeUploadedFile(clothFile);
      if (consentRecorded) {
        await appendSecurityAudit(prisma, {
          actorUserId: null,
          actorRole: 'public_shopper',
          action: 'privacy.public_demo_media.cleanup',
          targetType: 'tryon_request',
          targetId: requestId,
          outcome: cacheCleanupOutcome === 'failed' ? 'failure' : 'success',
          requestId,
          ip: req.ip,
          metadata: {
            uploadFilesDeleted: true,
            transientGarmentCache: cacheCleanupOutcome,
            personImageRetained: false,
            resultImageRetained: false,
            modelTrainingUse: SHOPPER_TRAINING_USE,
          },
        }).catch((error) => {
          console.error('Public demo privacy cleanup audit failed:', formatLogError(error));
        });
      }
    }
  }
);

export default router;
