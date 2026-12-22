import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { once } from 'node:events';
import { mock } from 'node:test';
import express from 'express';
import sharp from 'sharp';
import { isAllowedImageFileContent, removeUploadedFile, removeLocalStoredFile } from '../lib/security';

const asUpload = (filePath: string, mimetype: string): Express.Multer.File => ({
  fieldname: 'image',
  originalname: path.basename(filePath),
  encoding: '7bit',
  mimetype,
  size: fs.statSync(filePath).size,
  destination: path.dirname(filePath),
  filename: path.basename(filePath),
  path: filePath,
  buffer: Buffer.alloc(0),
  stream: Readable.from(Buffer.alloc(0)),
});

async function verifyShopperMultipart(directory: string, png: Buffer) {
  const root = path.join(directory, 'shopper-must-not-exist');
  const env = { DRAPIXAI_UPLOAD_DIR: root, DRAPIXAI_MAX_UPLOAD_BYTES: '1024', DRAPIXAI_MAX_IMAGE_PIXELS: '256' };
  const saved = Object.entries(env).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, env);
  const writes = mock.method(fs, 'createWriteStream');
  try {
    const { limitShopperBuffers, parseShopperUpload } = await import('../lib/shopper-upload');
    const app = express();
    // Exercise the SDK parser with a local validation sink in place of inference.
    app.post('/tryon', limitShopperBuffers, parseShopperUpload, async (req, res) => {
      const files = Object.values(req.files || {}).flat() as Express.Multer.File[];
      try {
        for (const file of files) {
          assert.ok(Buffer.isBuffer(file.buffer) && !file.path && !file.destination);
          if (!await isAllowedImageFileContent(file)) return res.sendStatus(400);
        }
        res.json({ count: files.length });
      } finally {
        files.forEach(removeUploadedFile);
      }
    });
    const server = app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const post = async (files: Array<[string, Buffer]>, status: number) => {
        const body = new FormData();
        for (const [field, bytes] of files) {
          body.append(field, new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'fixture.png');
        }
        const result = await fetch(`http://127.0.0.1:${address.port}/tryon`, {
          method: 'POST', headers: { 'x-drapixai-eligibility': 'adult' }, body,
        });
        assert.equal(result.status, status);
        if (status === 200) assert.deepEqual(await result.json(), { count: files.length });
        else await result.arrayBuffer();
        assert.equal(writes.mock.callCount(), 0, 'Even temporary disk writes are forbidden');
        assert.equal(fs.existsSync(root), false);
      };
      const person: [string, Buffer] = ['person_image', png];
      const cloth: [string, Buffer] = ['cloth_image', png];
      const tooManyPixels = await sharp(png).resize(17, 16).png().toBuffer();
      await post([person], 200);
      await post([person, cloth], 200);
      await post([person, person], 400);
      await post([person, cloth, cloth], 400);
      await post([['person_image', Buffer.alloc(1025)]], 413);
      await post([['person_image', Buffer.from('invalid')]], 400);
      await post([['person_image', png.subarray(0, 60)]], 400);
      await post([person, ['cloth_image', tooManyPixels]], 400);
      await post([['person_image', tooManyPixels]], 400);
      console.log('PASS shopper multipart stays in memory on 2 accepted and 7 rejected uploads');
    } finally {
      server.close();
    }
  } finally {
    writes.mock.restore();
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'drapixai-upload-security-'));
  const imagePath = path.join(directory, 'valid.png');
  const previousUploadRoot = process.env.DRAPIXAI_UPLOAD_DIR;
  try {
    await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#1f7a55' },
    }).png().toFile(imagePath);

    const memory = { ...asUpload(imagePath,'image/png'), path: '', buffer: fs.readFileSync(imagePath) };
    await verifyShopperMultipart(directory, memory.buffer);
    assert.equal(await isAllowedImageFileContent(memory), true);
    assert.equal(await isAllowedImageFileContent(memory, {maxPixels: 100}), false);
    assert.equal(await isAllowedImageFileContent({...memory,mimetype:'image/jpeg'}),false);
    removeUploadedFile(memory);
    assert.ok(memory.buffer.every(byte => byte === 0));
    assert.equal(await isAllowedImageFileContent(memory), false);
    console.log('PASS in-memory shopper file type, pixel cap and buffer wipe');
    assert.equal(await isAllowedImageFileContent(asUpload(imagePath, 'image/png')), true);
    assert.equal(await isAllowedImageFileContent(asUpload(imagePath, 'image/jpeg')), false, 'MIME/header mismatch must fail');
    assert.equal(
      await isAllowedImageFileContent(asUpload(imagePath, 'image/png'), { maxPixels: 100 }),
      false,
      'images above the configured decode pixel limit must fail',
    );
    assert.equal(
      await isAllowedImageFileContent(asUpload(imagePath, 'image/png'), { maxDimension: 8 }),
      false,
      'images above the configured dimension limit must fail',
    );
    const uploadRoot = path.join(directory, 'uploads');
    const reviewDirectory = path.join(uploadRoot, 'tryon-review');
    fs.mkdirSync(reviewDirectory, { recursive: true });
    process.env.DRAPIXAI_UPLOAD_DIR = uploadRoot;
    const reviewImage = path.join(reviewDirectory, 'expired.png');
    fs.copyFileSync(imagePath, reviewImage);
    assert.equal(removeLocalStoredFile(`local:${reviewImage}`, 'tryon-review/'), true);
    assert.equal(fs.existsSync(reviewImage), false);
    assert.equal(removeLocalStoredFile(`local:${reviewImage}`, 'tryon-review/'), true, 'already-deleted media must be safe to retry');
    assert.equal(removeLocalStoredFile(`local:${imagePath}`, 'tryon-review/'), false, 'outside-root files must be rejected');
    assert.equal(removeLocalStoredFile(`local:${path.join(directory, 'missing.png')}`, 'tryon-review/'), false, 'missing outside-root files must still be rejected');
    const merchantImage = path.join(uploadRoot, 'merchant.png');
    fs.copyFileSync(imagePath, merchantImage);
    assert.equal(removeLocalStoredFile(`local:${merchantImage}`, 'tryon-review/'), false, 'wrong-prefix files must be rejected');
    assert.equal(removeLocalStoredFile('s3://bucket/tryon-review/file.png', 'tryon-review/'), false);
    const notAFile = path.join(reviewDirectory, 'not-a-file');
    fs.mkdirSync(notAFile);
    assert.throws(() => removeLocalStoredFile(`local:${notAFile}`, 'tryon-review/'), 'non-ENOENT storage errors must propagate');
    assert.ok(fs.existsSync(imagePath) && fs.existsSync(merchantImage) && fs.existsSync(notAFile));
    console.log('Image upload security tests passed');
  } finally {
    if (previousUploadRoot === undefined) delete process.env.DRAPIXAI_UPLOAD_DIR;
    else process.env.DRAPIXAI_UPLOAD_DIR = previousUploadRoot;
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
