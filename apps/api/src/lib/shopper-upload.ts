import type { RequestHandler } from 'express';
import multer from 'multer';
import { isAllowedImageUpload } from './security';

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

const storage = multer.memoryStorage();
// Multer handles parser failures before the route's finally block can run.
const discard = storage._removeFile.bind(storage);
storage._removeFile = (req, file, done) => {
  file.buffer?.fill(0);
  discard(req, file, done);
};

const parse = multer({
  storage,
  limits: { fileSize: shopperByteLimit, files: 2, fieldSize: 8192, fields: 20, parts: 22 },
  fileFilter: (_req, file, done) => {
    if (!isAllowedImageUpload(file)) return done(new multer.MulterError('LIMIT_UNEXPECTED_FILE'));
    done(null, true);
  },
}).fields([
  { name: 'person_image', maxCount: 1 },
  { name: 'cloth_image', maxCount: 1 },
]);

export const parseShopperUpload: RequestHandler = (req, res, next) => {
  parse(req, res, error => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'IMAGE_TOO_LARGE' });
    }
    return res.status(400).json({ error: 'INVALID_IMAGE_UPLOAD' });
  });
};
