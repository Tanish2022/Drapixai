import type { RequestHandler } from 'express';

// A declaration is not identity or guardian proof. No client-provided
// "guardian approved" flag grants access. Check before buffering multipart data.
let active = 0;
export const limitShopperBuffers: RequestHandler = (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.headers['x-drapixai-eligibility'] !== 'adult') {
    res.status(403).json({error: 'ADULT_DECLARATION_REQUIRED'});
    return;
  }
  if (active >= 4) {
    res.status(429).set('Retry-After', '3').json({error: 'UPLOAD_BUSY'});
    return;
  }
  active++;
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    active--;
  };
  res.once('finish', release);
  res.once('close', release);
  next();
};

const configured = Number(process.env.DRAPIXAI_MAX_UPLOAD_BYTES);
export const shopperByteLimit = Number.isSafeInteger(configured) && configured > 0
  ? Math.min(configured, 10 * 1024 * 1024) : 10 * 1024 * 1024;
