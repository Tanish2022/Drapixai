// Browser round trip on synthetic solid colours only. No model or storage service.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { crc32 } = require('node:zlib');
const path = require('node:path');
const sharp = require('../apps/api/node_modules/sharp');
const label = 'AI-Generated Virtual Try-On';
const sha = value => createHash('sha256').update(value).digest('hex');

function verifyFields(bytes, format) {
  if (format === 'png') {
    const text = [];
    for (let i = 8; i < bytes.length;) {
      const end = i + 8 + bytes.readUInt32BE(i);
      assert.equal(crc32(bytes.subarray(i + 4, end)), bytes.readUInt32BE(end));
      if (bytes.toString('ascii', i + 4, i + 8) === 'tEXt') text.push(bytes.toString('ascii', i + 8, end));
      i = end + 4;
    }
    assert.ok(text.includes('Software\0DrapixAI'));
    assert.ok(text.includes('Description\0' + label));
  } else {
    assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
    assert.equal(bytes[20] & 0x0c, 0x0c);
    let exif;
    for (let i = 12; i < bytes.length;) {
      const size = bytes.readUInt32LE(i + 4);
      if (bytes.toString('ascii', i, i + 4) === 'EXIF') exif = bytes.subarray(i + 8, i + 8 + size);
      i += 8 + size + (size & 1);
    }
    assert.ok(exif);
    const fields = new Map();
    const start = exif.readUInt32LE(4);
    for (let i = 0; i < exif.readUInt16LE(start); i++) {
      const entry = start + 2 + 12 * i, value = exif.readUInt32LE(entry + 8);
      fields.set(exif.readUInt16LE(entry), exif.toString('ascii', value, value + exif.readUInt32LE(entry + 4) - 1));
    }
    assert.equal(fields.get(0x010e), label);
    assert.equal(fields.get(0x0131), 'DrapixAI');
  }
}

module.exports = async function checkExports(browser) {
  const ids = new Set();
  for (const format of ['png', 'webp']) {
    const page = await browser.newPage();
    page.setDefaultTimeout(7000);
    const width = format === 'png' ? 576 : 320, height = 480;
    const raw = await sharp({create:{width,height,channels:3,background:'#ef7051'}})
      .withExif({IFD0:{Artist:'private-source-sentinel'}}).png().toBuffer();
    const origin = 'https://store.example.test';
    const proofs = [];
    const nonce = 'a'.repeat(64);
    await page.route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><main id="drapixai-container"></main>'});
      if (url.pathname === '/sdk/validate') return route.fulfill({json:{valid:true}});
      if (url.pathname === '/sdk/tryon') return route.fulfill({body:raw, contentType:'image/png',
        headers:{'x-drapixai-tryon-result-id':'42','x-drapixai-delivery-nonce':nonce}});
      if (url.pathname === '/sdk/delivery') {
        proofs.push(req.postDataJSON());
        return route.fulfill({status:204});
      }
      return route.abort();
    });
    await page.goto(origin);
    await page.addScriptTag({path:path.join(__dirname, '../apps/web/public/sdk.js')});
    await page.evaluate(async format => {
      window.exportsForTest = [];
      window.drawnText = [];
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (...args) {
        window.drawnText.push(args[0]);
        return draw.apply(this, args);
      };
      const capture = async (name, file) => {
        window.exportsForTest.push({name,type:file.type,bytes:Array.from(new Uint8Array(await file.arrayBuffer()))});
      };
      HTMLAnchorElement.prototype.click = async function () {
        await capture(this.download, await (await fetch(this.href)).blob());
      };
      Object.defineProperties(navigator, {
        canShare:{value:() => true},
        share:{value:({files}) => capture(files[0].name,files[0])}
      });
      await window.DrapixAI.init({storefrontToken:'synthetic-token',productId:'test-product',
        ...(format === 'webp' ? {exportFormat:format} : {})});
    }, format);
    await page.getByRole('button',{name:'Try On',exact:true}).click();
    await page.getByLabel('Choose your photo').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:raw});
    await page.locator('#drapix-consent').check();
    const received = page.waitForResponse(origin + '/sdk/delivery');
    await page.getByRole('button',{name:'Generate try-on'}).click();
    await received;
    const readPreview = () => page.locator('#drapix-result').evaluate(async el =>
      Array.from(new Uint8Array(await (await fetch(el.src)).arrayBuffer())));
    assert.equal(sha(Buffer.from(await readPreview())),sha(raw));
    for (const [index,action] of ['Download','Share'].entries()) {
      await page.getByRole('button',{name:action,exact:true}).click();
      await page.waitForFunction(i => window.exportsForTest.length > i,index);
      const file = await page.evaluate(i => window.exportsForTest[i],index);
      assert.equal(file.name,'drapixai-tryon.' + format);
      assert.equal(file.type,'image/' + format);
      const bytes = Buffer.from(file.bytes);
      verifyFields(bytes,format);
      const metadata = await sharp(bytes).metadata();
      assert.deepEqual([metadata.format,metadata.width,metadata.height],[format,width,height]);
      const xml = metadata.xmp.toString();
      assert.ok(xml.includes('Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"'));
      assert.ok(xml.includes(label) && xml.includes('xmp:CreatorTool="DrapixAI"'));
      ids.add(xml.match(/urn:drapixai:virtual-try-on:sdk:[a-f0-9]{32}/)[0]);
      assert.equal(bytes.includes('private-source-sentinel'),false);
      const bar = await sharp(bytes).extract({left:0,top:height-32,width,height:32}).removeAlpha().raw().toBuffer();
      assert.ok(bar.includes(255) && bar.some(channel => channel < 35), 'visible contrast missing');
      assert.ok(await page.evaluate(text => window.drawnText.some(line => line.includes(text)),label));
      assert.equal(sha(Buffer.from(await readPreview())),sha(raw));
    }
    // A failed encoder must never fall back to sharing the raw preview.
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.toBlob = callback => callback(new Blob(['bad'],{type:'image/png'}));
    });
    await page.getByRole('button',{name:'Download',exact:true}).click();
    await page.getByRole('status').filter({hasText:'Unable to prepare the download'}).waitFor();
    assert.equal(await page.evaluate(() => window.exportsForTest.length),2);
    assert.deepEqual(proofs,[{resultId:42,proof:sha(nonce + ':' + sha(raw))}]);
    await page.close();
    console.log('PASS ' + format + ' Download and Share retain disclosure and provenance with unchanged preview and one receipt');
  }
  assert.equal(ids.size,4);
};
