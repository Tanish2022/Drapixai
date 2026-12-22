import path from 'path';
import fs from 'fs';
import type { Request } from 'express';
import sharp from 'sharp';
import { isPasswordInput } from './password-hash';

export const validatePasswordStrength = (value: unknown) => {
  if (typeof value !== 'string') return 'INVALID_PASSWORD';
  const password = value;
  if (password.length < 12) return 'PASSWORD_TOO_SHORT';
  if (password.length > 128) return 'PASSWORD_TOO_LONG';
  if (!isPasswordInput(password)) return 'INVALID_PASSWORD';
  if (!/[a-z]/.test(password)) return 'PASSWORD_REQUIRES_LOWERCASE';
  if (!/[A-Z]/.test(password)) return 'PASSWORD_REQUIRES_UPPERCASE';
  if (!/[0-9]/.test(password)) return 'PASSWORD_REQUIRES_NUMBER';
  if (!/[^A-Za-z0-9]/.test(password)) return 'PASSWORD_REQUIRES_SYMBOL';
  return null;
};

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export const isAllowedImageUpload = (file: Express.Multer.File) => {
  const mimetype = String(file.mimetype || '').toLowerCase();
  const extension = path.extname(file.originalname || '').toLowerCase();
  return ALLOWED_IMAGE_MIME_TYPES.has(mimetype) && ALLOWED_IMAGE_EXTENSIONS.has(extension);
};

const normalizeImageMimeType = (value: unknown) => {
  const mimetype = String(value || '').toLowerCase();
  return mimetype === 'image/jpg' ? 'image/jpeg' : mimetype;
};

export const detectImageMimeType = (buffer: Buffer) => {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
};

export const isAllowedImageFileContent = async (
  file: Express.Multer.File,
  limits: { maxPixels?: number; maxDimension?: number } = {},
) => {
  if (!file) return false;
  const source = file.path || file.buffer;
  if (!source) return false;
  let header: Buffer;
  if (typeof source === 'string') {
    if (!fs.existsSync(source)) return false;
    const fd = fs.openSync(source, 'r');
    try {
      header = Buffer.alloc(16);
      header = header.subarray(0, fs.readSync(fd, header, 0, header.length, 0));
    } finally { fs.closeSync(fd); }
  } else {
    header = source.subarray(0, 16);
  }
  const detected = detectImageMimeType(header);
  if (!detected || detected !== normalizeImageMimeType(file.mimetype)) return false;

  const inMemory = Buffer.isBuffer(source);
  const boundedLimit = (configured: number | string | undefined, ceiling: number) => {
    if (configured === undefined || configured === '') return ceiling;
    const value = Math.max(1, Math.floor(Number(configured)));
    return inMemory ? Math.min(value, ceiling) : value;
  };
  const maxPixels = boundedLimit(limits.maxPixels ?? process.env.DRAPIXAI_MAX_IMAGE_PIXELS, 40_000_000);
  const maxDimension = boundedLimit(limits.maxDimension ?? process.env.DRAPIXAI_MAX_IMAGE_DIMENSION, 10_000);
  try {
    const image = sharp(source, {
      animated: false,
      failOn: inMemory ? 'warning' : 'error',
      limitInputPixels: maxPixels,
    });
    const metadata = await image.metadata();
    const width = Number(metadata.width || 0);
    const height = Number(metadata.height || 0);
    const pages = Number(metadata.pages || 1);
    if (!(width > 0 && height > 0 && width <= maxDimension && height <= maxDimension
      && width * height <= maxPixels && pages === 1)) return false;
    // Headers can survive a truncated upload. Force a bounded decode without
    // retaining a second full-size copy or writing an intermediate file.
    if (inMemory) await image.resize(1, 1, { fit: 'fill' }).png().toBuffer();
    return true;
  } catch {
    return false;
  }
};

export const getUploadRoot = () => process.env.DRAPIXAI_UPLOAD_DIR || 'uploads';

const getResolvedUploadRoot = () => path.resolve(getUploadRoot());

const isPathInside = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

export const removeUploadedFile = (file: Express.Multer.File | undefined | null) => {
  if (file?.buffer) file.buffer.fill(0);
  if (!file?.path) return;
  const root = getResolvedUploadRoot();
  const localPath = path.resolve(file.path);
  if (isPathInside(root, localPath) && fs.existsSync(localPath)) {
    fs.unlinkSync(localPath);
  }
};

export const cleanupExpiredUploadFiles = (maxAgeMs = 15 * 60 * 1000) => {
  const root = getResolvedUploadRoot();
  if (!fs.existsSync(root)) return 0;
  const cutoff = Date.now() - Math.max(60_000, maxAgeMs);
  let removed = 0;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    // Multer request bodies are direct files. Nested directories contain
    // merchant-owned assets and are governed by their separate lifecycle.
    if (!entry.isFile()) continue;
    const candidate = path.resolve(root, entry.name);
    if (path.dirname(candidate) !== root) continue;
    try {
      if (fs.statSync(candidate).mtimeMs < cutoff) {
        fs.unlinkSync(candidate);
        removed += 1;
      }
    } catch (error: any) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  return removed;
};

export const sanitizePathSegment = (value: unknown, fallback = 'item') => {
  const sanitized = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+$/, '')
    .slice(0, 120);
  return sanitized || fallback;
};

export const buildUploadPath = (...segments: unknown[]) => {
  const root = getResolvedUploadRoot();
  const safeSegments = segments.map((segment) => sanitizePathSegment(segment));
  const resolved = path.resolve(root, ...safeSegments);
  if (!isPathInside(root, resolved)) {
    throw new Error('UPLOAD_PATH_OUTSIDE_ROOT');
  }
  return resolved;
};

export const readLocalUploadFile = (storedUrl: string) => {
  if (!storedUrl.startsWith('local:')) return null;
  const root = getResolvedUploadRoot();
  const localPath = path.resolve(storedUrl.replace('local:', ''));
  if (!isPathInside(root, localPath) || !fs.existsSync(localPath)) {
    return null;
  }
  return fs.readFileSync(localPath);
};

export const removeLocalStoredFile = (storedUrl: string | null | undefined, requiredRelativePrefix?: string) => {
  if (!storedUrl?.startsWith('local:')) return false;
  const root = getResolvedUploadRoot();
  const localPath = path.resolve(storedUrl.replace('local:', ''));
  if (!isPathInside(root, localPath)) return false;

  if (requiredRelativePrefix) {
    const normalizedRelative = path.relative(root, localPath).replace(/\\/g, '/');
    const normalizedPrefix = requiredRelativePrefix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!normalizedRelative.startsWith(`${normalizedPrefix}/`)) return false;
  }

  try {
    fs.unlinkSync(localPath);
  } catch (error: any) {
    // A prior attempt may have removed the file before its database update.
    // Only absence is success; permission and other storage errors must retry.
    if (error?.code !== 'ENOENT') throw error;
  }
  return true;
};

export const sanitizeUpstreamError = (fallback: string, raw: string) => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return fallback;

  try {
    const parsed = JSON.parse(trimmed) as { detail?: unknown; error?: unknown };
    const detail = typeof parsed.detail === 'string' ? parsed.detail : undefined;
    const error = typeof parsed.error === 'string' ? parsed.error : undefined;
    return detail || error || fallback;
  } catch {
    return fallback;
  }
};

export const redactSensitiveText = (value: unknown) =>
  String(value ?? '')
    .replace(/scrypt\$v\d+\$\d+\$\d+\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+/g, '[redacted-password-hash]')
    .replace(/\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/g, '[redacted-password-hash]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]')
    .replace(/\b(dpx(?:st|sf|pv|api)?_[A-Za-z0-9_-]{12,})\b/g, '[redacted-api-key]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
    .replace(/(cookie|set-cookie)(\s*:\s*)[^\r\n]+/gi, '$1$2[redacted]')
    .replace(/("?(?:(?:person|cloth|garment|result|image)[_-]?)?image[_-]?base64"?\s*[:=]\s*"?)[A-Za-z0-9+/_=-]{32,}/gi, '$1[redacted]')
    .replace(/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, 'data:image/[redacted]')
    .replace(/\b(?:postgresql|postgres|redis|smtp|https?):\/\/[^\s]+/gi, (match) => {
      const scheme = match.split('://')[0];
      return `${scheme}://[redacted]`;
    })
    .replace(/([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASS|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*=)([^\s]+)/gi, '$1[redacted]');

export const formatLogError = (error: unknown) => {
  if (error instanceof Error) {
    const errorWithCode = error as Error & { code?: unknown };
    const code = typeof errorWithCode.code === 'string' ? errorWithCode.code.trim() : '';
    const message = error.message.trim();
    const fallback = error.name && error.name !== 'Error' ? error.name : 'UNKNOWN_ERROR';
    return redactSensitiveText([code, message || fallback].filter(Boolean).join(': '));
  }
  return redactSensitiveText(error || 'UNKNOWN_ERROR');
};

export const getRequestOrigin = (req: Request) => {
  const origin = req.headers.origin;
  return typeof origin === 'string' ? origin : null;
};
