(function () {
  var mounts = new WeakMap();
  var sdkScriptElement = document.currentScript;
  var sdkAssetBaseUrl = sdkScriptElement && sdkScriptElement.src
    ? new URL('.', sdkScriptElement.src).toString().replace(/\/$/, '')
    : window.location.origin;

  async function withRequestDeadline(controller, timeoutMs, run) {
    var signal = controller.signal;
    var rejectOnAbort;
    var aborted = new Promise(function (_, reject) {
      rejectOnAbort = function () { reject(signal.reason); };
      signal.addEventListener('abort', rejectOnAbort, { once: true });
    });
    var timer = setTimeout(function () {
      controller.abort(new Error('TRY_ON_TIMEOUT'));
    }, timeoutMs);
    try {
      return await Promise.race([aborted, run(signal)]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', rejectOnAbort);
    }
  }

  async function readResponseBlob(response, maxBytes, contentType) {
    if (Number(response.headers.get('Content-Length')) > maxBytes) {
      throw new Error('SDK_RESPONSE_TOO_LARGE');
    }
    if (!response.body) return new Blob([], { type: contentType });
    var reader = response.body.getReader();
    var chunks = [];
    var total = 0;
    try {
      while (true) {
        var next = await reader.read();
        if (next.done) return new Blob(chunks, { type: contentType });
        total += next.value.byteLength;
        if (total > maxBytes) throw new Error('SDK_RESPONSE_TOO_LARGE');
        chunks.push(next.value);
      }
    } finally {
      reader.releaseLock();
    }
  }

  async function readResponseJson(response) {
    var body = await readResponseBlob(response, 64 * 1024, 'application/json');
    var text = await body.text();
    try {
      return JSON.parse(text);
    } catch (_) {
      return {};
    }
  }

  // Only encode a fresh canvas copy. The preview blob and delivery proof always
  // refer to the original response, never the marked file.
  var disclosure = 'AI-Generated Virtual Try-On';
  var software = 'DrapixAI';

  function exportXmp() {
    var id = Array.from(crypto.getRandomValues(new Uint8Array(16)), function (n) {
      return n.toString(16).padStart(2, '0');
    }).join('');
    return '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"' +
      ' xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmp:CreatorTool="' + software + '"' +
      ' Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia">' +
      '<dc:identifier>urn:drapixai:virtual-try-on:sdk:' + id + '</dc:identifier>' +
      '<dc:description><rdf:Alt><rdf:li xml:lang="x-default">' + disclosure + '</rdf:li></rdf:Alt></dc:description>' +
      '</rdf:Description></rdf:RDF></x:xmpmeta>';
  }

  function pngText(type, value) {
    var payload = new TextEncoder().encode(type + value);
    var chunk = new Uint8Array(payload.length + 8);
    var view = new DataView(chunk.buffer);
    view.setUint32(0, payload.length - 4);
    chunk.set(payload, 4);
    var crc = 0xffffffff;
    for (var byte of payload) {
      crc ^= byte;
      for (var bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    view.setUint32(chunk.length - 4, ~crc);
    return chunk;
  }

  function webpChunk(type, data) {
    var chunk = new Uint8Array(8 + data.length + (data.length & 1));
    chunk.set(new TextEncoder().encode(type));
    new DataView(chunk.buffer).setUint32(4, data.length, true);
    chunk.set(data, 8);
    return chunk;
  }

  function exportExif() {
    // Little-endian TIFF with just ImageDescription and Software. Never
    // propagate the source photo's location, device or user metadata.
    var description = new TextEncoder().encode(disclosure + '\0');
    var tool = new TextEncoder().encode(software + '\0');
    var second = 38 + description.length + (description.length & 1);
    var bytes = new Uint8Array(second + tool.length);
    var view = new DataView(bytes.buffer);
    bytes.set([73, 73, 42, 0, 8, 0, 0, 0, 2, 0]);
    function ascii(entry, tag, offset, value) {
      view.setUint16(entry, tag, true);
      view.setUint16(entry + 2, 2, true);
      view.setUint32(entry + 4, value.length, true);
      view.setUint32(entry + 8, offset, true);
      bytes.set(value, offset);
    }
    ascii(10, 0x010e, 38, description);
    ascii(22, 0x0131, second, tool);
    return bytes;
  }

  async function markCanvasBlob(blob, width, height) {
    var header = new Uint8Array(await blob.slice(0, 33).arrayBuffer());
    var view = new DataView(header.buffer);
    if (blob.type === 'image/png' && view.getUint32(0) === 0x89504e47 &&
        view.getUint32(4) === 0x0d0a1a0a && view.getUint32(8) === 13 &&
        view.getUint32(12) === 0x49484452 && view.getUint32(16) === width && view.getUint32(20) === height) {
      return new Blob([header, pngText('tEXt', 'Software\0' + software),
        pngText('tEXt', 'Description\0' + disclosure),
        pngText('iTXt', 'XML:com.adobe.xmp\0\0\0\0\0' + exportXmp()), blob.slice(33)], { type: blob.type });
    }
    if (blob.type !== 'image/webp' || view.getUint32(0) !== 0x52494646 ||
        view.getUint32(8) !== 0x57454250 || view.getUint32(4, true) !== blob.size - 8) {
      throw new Error('EXPORT_FORMAT_INVALID');
    }
    // Only consume browser canvas encodings. Upgrade simple VP8/VP8L to
    // extended WebP, preserving any existing alpha and colour-profile flags.
    var kind = String.fromCharCode.apply(null, header.slice(12, 16));
    var extended = kind === 'VP8X';
    var flags = 0;
    if (extended) {
      if (view.getUint32(16, true) !== 10 || (header[20] & ~0x30)) throw new Error('EXPORT_FORMAT_INVALID');
      flags = header[20];
    } else if (kind === 'VP8L') {
      if (header[24] & 0x10) flags = 0x10;
    } else if (kind !== 'VP8 ') throw new Error('EXPORT_FORMAT_INVALID');
    var vp8x = new Uint8Array(10);
    var dimensions = new DataView(vp8x.buffer);
    vp8x[0] = flags | 0x0c;
    dimensions.setUint32(4, width - 1, true);
    for (var i = 0; i < 3; i++) vp8x[7 + i] = (height - 1) >>> (8 * i);
    var body = new Blob([webpChunk('VP8X', vp8x), blob.slice(extended ? 30 : 12),
      webpChunk('EXIF', exportExif()), webpChunk('XMP ', new TextEncoder().encode(exportXmp()))]);
    view.setUint32(4, body.size + 4, true);
    return new Blob([header.slice(0, 12), body], { type: blob.type });
  }

  function createWatermarkedBlob(imageUrl, format) {
    return new Promise(function (resolve, reject) {
      var image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth || image.width;
          canvas.height = image.naturalHeight || image.height;
          var context = canvas.getContext('2d');
          context.drawImage(image, 0, 0, canvas.width, canvas.height);

          var watermarkText = disclosure + ' · ' + software;
          var fontSize = Math.max(14, Math.round(canvas.width * 0.032));
          var padding = Math.ceil(fontSize * 0.65);
          context.font = '700 ' + fontSize + 'px Arial, sans-serif';
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          var wrap = context.measureText(watermarkText).width + padding * 2 > canvas.width;
          var lines = wrap ? [disclosure, software] : [watermarkText];
          var lineHeight = Math.ceil(fontSize * 1.3);
          var boxHeight = lines.length * lineHeight + padding * 2;
          if (canvas.width < 200 || canvas.height < boxHeight) throw new Error('EXPORT_TOO_SMALL');
          var top = canvas.height - boxHeight;
          context.fillStyle = '#101712';
          context.fillRect(0, top, canvas.width, boxHeight);
          context.fillStyle = '#ffffff';
          lines.forEach(function (line, index) {
            context.fillText(line, canvas.width / 2, top + padding + (index + 0.5) * lineHeight, canvas.width - 2 * padding);
          });

          canvas.toBlob(function (blob) {
            if (!blob) {
              reject(new Error('EXPORT_FAILED'));
              return;
            }
            markCanvasBlob(blob, canvas.width, canvas.height).then(resolve, reject);
          }, format === 'webp' ? 'image/webp' : 'image/png', 0.95);
        } catch (error) {
          reject(error);
        }
      };
      image.onerror = function () {
        reject(new Error('IMAGE_LOAD_FAILED'));
      };
      image.src = imageUrl;
    });
  }

  function downloadBlob(blob, fileName) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1500);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeCssValue(value, fallback) {
    var text = String(value == null ? '' : value).trim();
    if (!text || text.length > 220) {
      return fallback;
    }
    if (/[<>"'{};]/.test(text) || /expression\s*\(|javascript\s*:|data\s*:|@import|url\s*\(/i.test(text)) {
      return fallback;
    }
    return text;
  }

  function isLocalHttpAsset(resolved) {
    return resolved.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(resolved.hostname);
  }

  function sanitizeAssetUrl(value, fallback) {
    var text = String(value == null ? '' : value).trim();
    if (!text || text.length > 500 || /[\s<>"']/g.test(text)) {
      return fallback;
    }
    try {
      var resolved = new URL(text, window.location.origin);
      if (resolved.protocol === 'https:' || isLocalHttpAsset(resolved)) {
        return resolved.href;
      }
    } catch (_) {
      // reject malformed URLs
    }
    return fallback;
  }

  function sanitizeServiceUrl(value) {
    // A bad API URL must never redirect a bearer token to the embedding shop.
    var resolved = sanitizeAssetUrl(value, '');
    if (!resolved) return '';
    var url = new URL(resolved);
    if (url.username || url.password || url.search || url.hash ||
        (isLocalHttpAsset(url) && !isLocalHttpAsset(window.location))) return '';
    return resolved.replace(/\/$/, '');
  }

  function sanitizeNavigationUrl(value) {
    var text = String(value == null ? '' : value).trim();
    if (!text || text.length > 1000 || /[\s<>"']/g.test(text)) {
      return '';
    }
    try {
      var resolved = new URL(text, window.location.href);
      if (resolved.protocol === 'https:' || resolved.origin === window.location.origin || isLocalHttpAsset(resolved)) {
        return resolved.href;
      }
    } catch (_) {
      // reject malformed URLs
    }
    return '';
  }

  var SUPPORTED_IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

  function isSupportedImageFile(file) {
    return Boolean(file && SUPPORTED_IMAGE_TYPES.indexOf(String(file.type || '').toLowerCase()) !== -1);
  }

  function parseNumber(value) {
    var parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  function normalizeStorefrontCredential(value, productId, reportStartupError) {
    if (!value || typeof value !== 'string') throw reportStartupError('TOKEN_UNAVAILABLE', productId);
    var credential = value.trim();
    if (!credential) throw reportStartupError('TOKEN_UNAVAILABLE', productId);
    if (/^dpx_/i.test(credential) || /^dpxapi_/i.test(credential) || /^[a-f0-9]{32}$/i.test(credential)) {
      throw reportStartupError('PERMANENT_API_KEY_FORBIDDEN', productId);
    }
    return credential;
  }

  function parseJsonObject(value) {
    if (!value) {
      return undefined;
    }
    try {
      var parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
    } catch (_) {
      return undefined;
    }
  }

  function readTryOnMetadata(response) {
    var warnings = response.headers.get('x-drapixai-warnings') || '';
    return {
      resultId: response.headers.get('x-drapixai-tryon-result-id') || undefined,
      engine: response.headers.get('x-drapixai-engine') || undefined,
      qualityScore: parseNumber(response.headers.get('x-drapixai-quality-score')),
      candidateCount: parseNumber(response.headers.get('x-drapixai-candidate-count')),
      processingMs: parseNumber(response.headers.get('x-drapixai-processing-ms')),
      latencyMs: parseNumber(response.headers.get('x-drapixai-latency-ms')),
      latencyTargetMs: parseNumber(response.headers.get('x-drapixai-latency-target-ms')),
      qualityMode: response.headers.get('x-drapixai-quality-mode') || undefined,
      qualityProfile: response.headers.get('x-drapixai-quality-profile') || undefined,
      garmentSource: response.headers.get('x-drapixai-garment-source') || undefined,
      garmentCacheStatus: response.headers.get('x-drapixai-garment-cache-status') || undefined,
      garmentCacheVersion: response.headers.get('x-drapixai-garment-cache-version') || undefined,
      confidenceBadge: response.headers.get('x-drapixai-confidence-badge') || undefined,
      productAccuracyReport: parseJsonObject(response.headers.get('x-drapixai-product-accuracy-json')),
      timings: parseJsonObject(response.headers.get('x-drapixai-timing-json')),
      qualityMetrics: parseJsonObject(response.headers.get('x-drapixai-quality-json')),
      warnings: warnings ? warnings.split(',').map(function (item) { return item.trim(); }).filter(Boolean) : []
    };
  }

  function ensureWidgetStyles() {
    if (document.getElementById('drapixai-sdk-styles')) {
      return;
    }

    var style = document.createElement('style');
    style.id = 'drapixai-sdk-styles';
    style.textContent = [
      '@keyframes drapixPulse {',
      '  0% { transform: translateY(0px); opacity: 0.55; }',
      '  50% { transform: translateY(-4px); opacity: 0.85; }',
      '  100% { transform: translateY(0px); opacity: 0.55; }',
      '}',
      '#drapix-modal :focus-visible { outline: 3px solid #075985 !important; outline-offset: 3px !important; }',
      '#drapix-modal * { box-sizing: border-box; }',
      '#drapix-card { max-width: 100%; min-width: 0; }',
      '@media (max-width: 480px) { #drapix-preview-shell > div { grid-template-columns: minmax(0, 1fr) !important; } }',
      '@media (prefers-reduced-motion: reduce) { #drapix-modal *, #drapix-modal *::before, #drapix-modal *::after { animation: none !important; transition: none !important; } }',
      '.drapix-dropzone.dragover { border-color: rgba(34,211,238,0.7) !important; background: rgba(34,211,238,0.12) !important; }'
    ].join('\n');
    document.head.appendChild(style);
  }

  function isUsableColor(value) {
    return value && value !== 'transparent' && value !== 'rgba(0, 0, 0, 0)' && value !== 'rgba(0,0,0,0)';
  }

  function getComputedValue(node, property, fallback) {
    if (!node || !window.getComputedStyle) {
      return fallback;
    }
    var value = window.getComputedStyle(node).getPropertyValue(property);
    return value && value.trim() ? value.trim() : fallback;
  }

  function findBrandButton() {
    var selectors = [
      '[data-drapix-brand-button]',
      '.product-card button:not([data-drapix-launcher])',
      'button:not([data-drapix-launcher])',
      '[role="button"]',
      '.button',
      '.btn'
    ];
    for (var index = 0; index < selectors.length; index += 1) {
      var node = document.querySelector(selectors[index]);
      if (node) {
        return node;
      }
    }
    return null;
  }

  function resolveBrandTheme(anchor, options, config) {
    var theme = options.theme || {};
    var root = document.documentElement;
    var body = document.body || root;
    var brandButton = findBrandButton();
    var computedButtonBg = getComputedValue(brandButton, 'background-color', '');
    var computedButtonRadius = getComputedValue(brandButton, 'border-radius', '');
    var computedFont = getComputedValue(body, 'font-family', 'Arial, sans-serif');
    var computedText = getComputedValue(body, 'color', '#111827');
    var computedSurface = getComputedValue(anchor, 'background-color', '') || getComputedValue(body, 'background-color', '#ffffff');
    var rootPrimary = getComputedValue(root, '--drapixai-primary', '');

    var primary = theme.primaryColor
      || theme.primary
      || rootPrimary
      || (isUsableColor(computedButtonBg) ? computedButtonBg : '')
      || '#111827';
    var radius = theme.radius || computedButtonRadius || '8px';
    var fontFamily = theme.fontFamily || computedFont;

    return {
      primary: sanitizeCssValue(primary, '#111827'),
      primaryGradient: sanitizeCssValue(theme.primaryGradient || config.primaryGradient || primary, '#111827'),
      fontFamily: sanitizeCssValue(fontFamily, 'Arial, sans-serif'),
      text: sanitizeCssValue(theme.textColor || '#111827', '#111827'),
      mutedText: sanitizeCssValue(theme.mutedTextColor || '#64748b', '#64748b'),
      surface: sanitizeCssValue(theme.surfaceColor || '#ffffff', '#ffffff'),
      softSurface: sanitizeCssValue(theme.softSurfaceColor || '#f8fafc', '#f8fafc'),
      pageSurface: sanitizeCssValue(theme.pageSurfaceColor || (isUsableColor(computedSurface) ? computedSurface : '#f8fafc'), '#f8fafc'),
      border: sanitizeCssValue(theme.borderColor || '#dbe4ee', '#dbe4ee'),
      radius: sanitizeCssValue(radius, '8px'),
      cardRadius: sanitizeCssValue(theme.cardRadius || '24px', '24px'),
      buttonRadius: sanitizeCssValue(theme.buttonRadius || radius, '8px'),
      shadow: sanitizeCssValue(theme.shadow || '0 30px 80px rgba(15,23,42,0.22)', '0 30px 80px rgba(15,23,42,0.22)'),
      overlay: sanitizeCssValue(theme.overlayColor || 'rgba(15, 23, 42, 0.34)', 'rgba(15, 23, 42, 0.34)')
    };
  }

  window.DrapixAI = {
    init: async function (options) {
      options = options || {};
      var config = {
        storefrontToken: options.storefrontToken || options.apiKey,
        tokenProvider: typeof options.tokenProvider === 'function' ? options.tokenProvider : null,
        appId: options.appId ? String(options.appId) : '',
        productId: options.productId || 'default',
        containerId: options.containerId || 'drapixai-container',
        autoAttach: Boolean(options.autoAttach),
        productSelector: options.productSelector || '[data-drapix-product-id]',
        productIdAttribute: options.productIdAttribute || 'data-drapix-product-id',
        buttonTargetSelector: options.buttonTargetSelector || '[data-drapix-button-slot]',
        baseUrl: sanitizeServiceUrl(options.baseUrl || window.DRAPIXAI_API_BASE_URL || window.location.origin),
        garmentType: options.garmentType === undefined ? 'upper'
          : typeof options.garmentType === 'string' ? options.garmentType.toLowerCase() : '',
        garmentCategory: options.garmentCategory ? String(options.garmentCategory).toLowerCase() : '',
        enableLowerBody: options.enableLowerBody === true,
        enableOnePiece: options.enableOnePiece === true,
        quality: 'standard',
        buttonText: options.buttonText || 'Try On',
        modalTitle: options.modalTitle || 'DrapixAI Virtual Try-On',
        modalSubtitle: options.modalSubtitle || 'Upload your front-facing image and generate a polished DrapixAI try-on preview.',
        footerText: options.footerText || 'Privacy: your photo is processed only for this try-on, is not persistently saved, and is never used to train AI models.',
        privacyUrl: sanitizeNavigationUrl(options.privacyUrl || 'https://drapixai.com/privacy') || 'https://drapixai.com/privacy',
        timeoutMs: Number(options.timeoutMs || 20000),
        enableDownload: options.enableDownload !== false,
        exportFormat: options.exportFormat === 'webp' ? 'webp' : 'png',
        adaptBrandTheme: options.adaptBrandTheme !== false,
        primaryGradient: options.primaryGradient || null,
        buyButtonText: options.buyButtonText || 'Buy this item',
        buyUrlAttribute: options.buyUrlAttribute || 'data-drapix-buy-url',
        logoUrl: sanitizeAssetUrl(options.logoUrl || sdkAssetBaseUrl + '/drapixai_wordmark.webp', sdkAssetBaseUrl + '/drapixai_wordmark.webp')
      };
      if (!Number.isFinite(config.timeoutMs) || config.timeoutMs <= 0 || config.timeoutMs > 2147483647) {
        config.timeoutMs = 20000;
      }

      function reportStartupError(message, productId) {
        if (typeof options.onError === 'function') {
          options.onError({ message: message, productId: productId || config.productId });
        }
        return new Error(message);
      }

      async function resolveCredential(productId, signal) {
        if (config.tokenProvider) {
          var issuedToken = await config.tokenProvider(String(productId || config.productId));
          signal.throwIfAborted();
          return normalizeStorefrontCredential(issuedToken, productId, reportStartupError);
        }
        return normalizeStorefrontCredential(config.storefrontToken, productId, reportStartupError);
      }

      function buildAuthorizationHeaders(credential, includeJson) {
        var headers = { 'Authorization': 'Bearer ' + credential };
        if (includeJson) headers['Content-Type'] = 'application/json';
        if (config.appId) headers['x-drapixai-app-id'] = config.appId;
        return headers;
      }

      if (!config.baseUrl) throw reportStartupError('INVALID_SERVICE_URL');
      if (['upper', 'lower', 'one-piece'].indexOf(config.garmentType) === -1) {
        throw reportStartupError('UNSUPPORTED_GARMENT_TYPE');
      }
      var garmentHint = (config.garmentCategory + ' ' + config.productId).normalize('NFKC').toLowerCase();
      if (/(?:^|[^a-z0-9])(?:sarees?|saris?|dupattas?|shawls?|multi[\W_]*wrap(?:s|ped)?|drape[ds]?|draping)(?:$|[^a-z0-9])/.test(garmentHint) ||
          (config.garmentType === 'one-piece' && config.garmentCategory &&
            ['dress', 'jumpsuit', 'one_piece'].indexOf(config.garmentCategory) === -1)) {
        throw reportStartupError('GARMENT_CATEGORY_UNSUPPORTED');
      }
      if (config.garmentType === 'lower' && !config.enableLowerBody) {
        throw reportStartupError('LOWER_BODY_NOT_ENABLED');
      }
      if (config.garmentType === 'one-piece' && !config.enableOnePiece) {
        throw reportStartupError('ONE_PIECE_NOT_ENABLED');
      }
      if (options.quality && String(options.quality).toLowerCase() !== 'standard') {
        throw reportStartupError('INVALID_QUALITY');
      }

      var container = document.getElementById(config.containerId);
      if (!config.autoAttach && !container) {
        throw reportStartupError('CONTAINER_NOT_FOUND');
      }

      var owner = config.autoAttach ? document : container;
      var previous = mounts.get(owner);
      var lifecycle = new AbortController();
      if (options.signal) {
        options.signal.throwIfAborted();
        options.signal.addEventListener('abort', function () { lifecycle.abort(); }, { once:true, signal:lifecycle.signal });
      }
      if (previous) previous.abort();
      mounts.set(owner, lifecycle);
      var launched = new Set();
      lifecycle.signal.addEventListener('abort', function () {
        launched.forEach(function (element) { element.remove(); });
        launched.clear();
        if (mounts.get(owner) === lifecycle) mounts.delete(owner);
      }, {once:true});
      ensureWidgetStyles();

      var validationController = new AbortController();
      function cancelValidation() { validationController.abort(); }
      lifecycle.signal.addEventListener('abort', cancelValidation, {once:true});
      var validation;
      try {
        validation = await withRequestDeadline(validationController, config.timeoutMs, async function (signal) {
          var credential = await resolveCredential(config.productId, signal);
          signal.throwIfAborted();
          var response = await fetch(config.baseUrl + '/sdk/validate', {
            method: 'POST',
            headers: buildAuthorizationHeaders(credential, true),
            body: JSON.stringify({ productId: config.productId,
              garmentType: config.garmentType === 'upper' ? undefined : config.garmentType }),
            signal: signal,
            redirect: 'error',
            cache: 'no-store'
          });
          return { ok: response.ok, body: await readResponseJson(response) };
        });
      } catch (error) {
        if (lifecycle.signal.aborted) return;
        throw reportStartupError(error && error.message === 'TRY_ON_TIMEOUT' ? 'VALIDATION_TIMEOUT' : 'VALIDATION_NETWORK_FAILED');
      } finally {
        lifecycle.signal.removeEventListener('abort', cancelValidation);
        validationController.abort();
      }

      if (lifecycle.signal.aborted) return;
      if (!validation.ok) {
        var validateErr = validation.body;
        throw reportStartupError(validateErr && (validateErr.message || validateErr.error) || 'VALIDATION_FAILED');
      }
      // Older storefront servers only validate the subscription. An opt-in
      // alone cannot grant an additional family or even mount its button.
      if (config.garmentType !== 'upper' && (!validation.body || validation.body.valid !== true ||
          validation.body.garmentType !== config.garmentType)) {
        throw reportStartupError(config.garmentType === 'lower' ? 'LOWER_BODY_NOT_ENABLED' : 'ONE_PIECE_NOT_ENABLED');
      }
      // The merchant subscription selects quality. An existing tab cannot
      // override it after a renewal because admission rechecks the account.
      if (validation.body && validation.body.subscriptionQuality === 'hd') {
        if (options.quality) throw reportStartupError('INVALID_QUALITY');
        config.quality = 'hd';
      }

      function createLauncherMarkup(productId, theme) {
        theme = theme || resolveBrandTheme(document.body, options, config);
        return [
          '<div style="font-family:', escapeHtml(theme.fontFamily), ';">',
          '  <button data-drapix-launcher="true" data-drapix-product-id="', escapeHtml(productId), '" style="display:inline-flex;align-items:center;gap:10px;background:', escapeHtml(theme.primaryGradient), ';color:#fff;border:none;padding:10px 16px;border-radius:', escapeHtml(theme.buttonRadius), ';cursor:pointer;font-weight:700;box-shadow:0 12px 30px rgba(15,23,42,0.14);font-family:', escapeHtml(theme.fontFamily), ';">',
          '    <img src="', escapeHtml(config.logoUrl), '" alt="" aria-hidden="true" style="display:block;width:92px;height:31px;object-fit:contain;" />',
          '    ', escapeHtml(config.buttonText),
          '  </button>',
          '</div>'
        ].join('');
      }

      function bindLauncher(openBtn, productId) {
        openBtn.type = 'button';
        openBtn.setAttribute('aria-haspopup', 'dialog');
        launched.add(openBtn);
        openBtn.addEventListener('click', function () {
        if (document.getElementById('drapix-modal')) {
          return;
        }

        var productNode = openBtn.closest ? openBtn.closest(config.productSelector) : null;
        var buyUrl = sanitizeNavigationUrl(options.buyUrl || options.checkoutUrl || (productNode ? productNode.getAttribute(config.buyUrlAttribute) : ''));
        var theme = config.adaptBrandTheme ? resolveBrandTheme(productNode || openBtn, options, config) : resolveBrandTheme(document.body, { theme: options.theme || {} }, config);

        var modal = document.createElement('dialog');
        modal.setAttribute('aria-labelledby', 'drapix-dialog-title');
        modal.setAttribute('aria-describedby', 'drapix-dialog-description');
        modal.id = 'drapix-modal';
        modal.style.position = 'fixed';
        modal.style.width = '100vw';
        modal.style.height = '100dvh';
        modal.style.maxWidth = 'none';
        modal.style.maxHeight = 'none';
        modal.style.margin = '0';
        modal.style.border = '0';
        modal.style.boxSizing = 'border-box';
        modal.style.inset = '0';
        modal.style.zIndex = '9999';
        modal.style.display = 'flex';
        modal.style.alignItems = 'center';
        modal.style.justifyContent = 'center';
        modal.style.padding = '18px';
        modal.style.background = theme.overlay;
        modal.style.fontFamily = theme.fontFamily;

        modal.innerHTML = [
          '<div id="drapix-card" style="position:relative;width:min(680px,96vw);max-height:92vh;overflow:auto;border-radius:', escapeHtml(theme.cardRadius), ';border:1px solid ', escapeHtml(theme.border), ';background:', escapeHtml(theme.surface), ';color:', escapeHtml(theme.text), ';box-shadow:', escapeHtml(theme.shadow), ';font-family:', escapeHtml(theme.fontFamily), ';">',
          '  <button id="drapix-close" type="button" aria-label="Close DrapixAI try-on" style="position:absolute;z-index:3;top:16px;right:18px;width:44px;height:44px;min-width:44px;min-height:44px;padding:0;border-radius:999px;border:1px solid ', escapeHtml(theme.border), ';background:', escapeHtml(theme.surface), ';color:', escapeHtml(theme.text), ';cursor:pointer;font-size:22px;line-height:1;box-shadow:0 8px 22px rgba(15,23,42,0.08);font-family:', escapeHtml(theme.fontFamily), ';display:inline-flex;align-items:center;justify-content:center;text-align:center;">&times;</button>',
          '  <div style="position:relative;padding:26px;">',
          '    <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;">',
          '      <img src="', escapeHtml(config.logoUrl), '" alt="DrapixAI" style="display:block;width:132px;height:44px;object-fit:contain;object-position:left center;" />',
          '      <div>',
          '        <span aria-hidden="true"></span>',
          '      </div>',
          '    </div>',
          '    <h2 id="drapix-dialog-title" style="font-size:24px;font-weight:700;line-height:1.2;margin:0 42px 8px 0;">', escapeHtml(config.modalTitle), '</h2>',
          '    <div id="drapix-dialog-description" style="font-size:13px;line-height:1.6;color:', escapeHtml(theme.mutedText), ';max-width:560px;margin-bottom:20px;">', escapeHtml(config.modalSubtitle), '</div>',
          '    <div style="display:grid;gap:18px;">',
          '      <div id="drapix-dropzone" class="drapix-dropzone" style="position:relative;border:1px dashed ', escapeHtml(theme.border), ';border-radius:', escapeHtml(theme.cardRadius), ';padding:24px;background:', escapeHtml(theme.softSurface), ';transition:all .2s ease;">',
          '        <label for="drapix-person" style="display:block;font-weight:700;margin-bottom:8px;">Choose your photo</label><input id="drapix-person" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="drapix-photo-help" style="display:block;width:100%;max-width:100%;min-height:44px;margin-bottom:16px;color:inherit;font:inherit;" />',
          '        <div id="drapix-upload-state">',
          '          <div style="display:flex;align-items:center;justify-content:center;width:56px;height:56px;border-radius:', escapeHtml(theme.buttonRadius), ';background:', escapeHtml(theme.pageSurface), ';margin-bottom:14px;">',
          '            <span style="font-size:22px;color:', escapeHtml(theme.text), ';">&#8593;</span>',
          '          </div>',
          '          <div style="font-size:16px;font-weight:700;margin-bottom:8px;">Upload your front-facing image or drop it here</div>',
          '          <div id="drapix-photo-help" style="font-size:13px;color:', escapeHtml(theme.mutedText), ';line-height:1.6;">Clear lighting and a straight-facing pose produce the strongest DrapixAI try-on previews.</div>',
          '        </div>',
          '        <div id="drapix-preview-shell" style="display:none;">',
          '          <div style="display:grid;grid-template-columns:160px 1fr;gap:16px;align-items:center;">',
          '            <img id="drapix-preview" alt="Your selected photo before try-on" style="width:160px;height:200px;object-fit:cover;border-radius:', escapeHtml(theme.buttonRadius), ';border:1px solid ', escapeHtml(theme.border), ';background:', escapeHtml(theme.softSurface), ';" />',
          '            <div>',
          '              <div style="font-size:15px;font-weight:700;margin-bottom:6px;">Ready to proceed</div>',
          '              <div id="drapix-file-name" style="font-size:13px;color:', escapeHtml(theme.text), ';margin-bottom:10px;"></div>',
          '              <div style="font-size:12px;line-height:1.6;color:', escapeHtml(theme.mutedText), ';">If you want a different photo, use Reset and upload another front-facing image before starting the virtual try-on process.</div>',
          '            </div>',
          '          </div>',
          '        </div>',
          '      </div>',
          '      <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;">',
          '        <label style="font-size:12px;color:', escapeHtml(theme.mutedText), ';display:flex;gap:10px;align-items:flex-start;max-width:390px;">',
          '          <input id="drapix-consent" type="checkbox" style="accent-color:', escapeHtml(theme.primary), ';margin-top:2px;" />',
          '          <span>I am 18 or older, have permission to use this adult’s photo and consent to temporary processing to generate this try-on preview. This does not opt me into analytics or marketing. <a href="', escapeHtml(config.privacyUrl), '" target="_blank" rel="noopener noreferrer" style="color:', escapeHtml(theme.primary), ';font-weight:700;text-decoration:underline;">Privacy Policy</a></span>',
          '        </label>',
          '        <div style="display:flex;gap:10px;flex-wrap:wrap;">',
          '          <button id="drapix-reset" type="button" style="display:inline-flex;align-items:center;justify-content:center;padding:11px 18px;border-radius:', escapeHtml(theme.buttonRadius), ';border:1px solid ', escapeHtml(theme.border), ';background:', escapeHtml(theme.surface), ';color:', escapeHtml(theme.text), ';font-weight:600;cursor:pointer;font-family:', escapeHtml(theme.fontFamily), ';">Reset photo</button>',
          '          <button id="drapix-run" type="button" style="display:inline-flex;align-items:center;justify-content:center;padding:11px 18px;border-radius:', escapeHtml(theme.buttonRadius), ';border:none;background:', escapeHtml(theme.primaryGradient), ';color:#fff;font-weight:700;cursor:pointer;box-shadow:0 12px 30px rgba(15,23,42,0.14);font-family:', escapeHtml(theme.fontFamily), ';">Generate try-on</button>',
          '        </div>',
          '      </div>',
          '      <div style="display:flex;gap:10px;align-items:flex-start;border:1px solid ', escapeHtml(theme.border), ';border-radius:', escapeHtml(theme.buttonRadius), ';background:', escapeHtml(theme.pageSurface), ';padding:12px 14px;">',
          '        <span style="display:inline-flex;width:22px;height:22px;border-radius:999px;background:', escapeHtml(theme.primaryGradient), ';color:#fff;align-items:center;justify-content:center;font-size:12px;font-weight:800;flex:0 0 auto;">&#10003;</span>',
          '        <div style="font-size:12px;line-height:1.6;color:', escapeHtml(theme.mutedText), ';">DrapixAI checks realism, garment accuracy, pose preservation, and latency before showing a storefront preview.</div>',
          '      </div>',
          '      <div id="drapix-progress" style="display:none;">',
          '        <div style="height:8px;border-radius:999px;background:', escapeHtml(theme.pageSurface), ';overflow:hidden;">',
          '          <div id="drapix-progress-bar" style="height:100%;width:14%;background:', escapeHtml(theme.primaryGradient), ';transition:width .25s ease;"></div>',
          '        </div>',
          '      </div>',
          '      <div id="drapix-status" role="status" aria-live="polite" aria-atomic="true" style="font-size:13px;color:', escapeHtml(theme.mutedText), ';min-height:20px;"></div>',
          '      <div id="drapix-result-shell" style="display:none;border:1px solid ', escapeHtml(theme.border), ';border-radius:', escapeHtml(theme.cardRadius), ';padding:18px;background:', escapeHtml(theme.surface), ';">',
          '        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;margin-bottom:14px;">',
          '          <div>',
          '            <div style="font-size:18px;font-weight:700;">Your try-on preview is ready</div>',
          '            <div id="drapix-result-meta" style="font-size:12px;color:', escapeHtml(theme.mutedText), ';margin-top:4px;">Exports include an AI disclosure and embedded source information.</div>',
          '          </div>',
          '          <div style="display:flex;gap:10px;flex-wrap:wrap;">',
          '            <button id="drapix-buy" type="button" style="display:inline-flex;align-items:center;justify-content:center;padding:10px 16px;border-radius:', escapeHtml(theme.buttonRadius), ';border:none;background:', escapeHtml(theme.primaryGradient), ';color:#fff;font-weight:700;cursor:pointer;font-family:', escapeHtml(theme.fontFamily), ';">', escapeHtml(config.buyButtonText), '</button>',
          '            <button id="drapix-download" style="', config.enableDownload ? 'display:inline-flex;' : 'display:none;', 'align-items:center;justify-content:center;padding:10px 16px;border-radius:', escapeHtml(theme.buttonRadius), ';border:1px solid ', escapeHtml(theme.border), ';background:', escapeHtml(theme.surface), ';color:', escapeHtml(theme.text), ';font-weight:700;cursor:pointer;font-family:', escapeHtml(theme.fontFamily), ';">Download</button>',
          '            <button id="drapix-share" type="button" style="display:inline-flex;align-items:center;justify-content:center;padding:10px 16px;border-radius:', escapeHtml(theme.buttonRadius), ';border:1px solid ', escapeHtml(theme.border), ';background:', escapeHtml(theme.surface), ';color:', escapeHtml(theme.text), ';font-weight:600;cursor:pointer;font-family:', escapeHtml(theme.fontFamily), ';">Share</button>',
          '          </div>',
          '        </div>',
          '        <img id="drapix-result" alt="AI-generated preview of your selected garment; not a guarantee of physical fit" style="width:100%;display:block;border-radius:', escapeHtml(theme.buttonRadius), ';background:', escapeHtml(theme.softSurface), ';border:1px solid ', escapeHtml(theme.border), ';" />',
          '      </div>',
          '      <div style="font-size:11px;color:', escapeHtml(theme.mutedText), ';">', escapeHtml(config.footerText), '</div>',
          '    </div>',
          '  </div>',
          '</div>'
        ].join('');

        document.body.appendChild(modal);
        var previousBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        modal.showModal();

        var personInput = modal.querySelector('#drapix-person');
        var dropzone = modal.querySelector('#drapix-dropzone');
        var uploadState = modal.querySelector('#drapix-upload-state');
        var previewShell = modal.querySelector('#drapix-preview-shell');
        var preview = modal.querySelector('#drapix-preview');
        var fileName = modal.querySelector('#drapix-file-name');
        var resetBtn = modal.querySelector('#drapix-reset');
        var runBtn = modal.querySelector('#drapix-run');
        var status = modal.querySelector('#drapix-status');
        var resultShell = modal.querySelector('#drapix-result-shell');
        var result = modal.querySelector('#drapix-result');
        var progress = modal.querySelector('#drapix-progress');
        var progressBar = modal.querySelector('#drapix-progress-bar');
        var closeBtn = modal.querySelector('#drapix-close');
        var buyBtn = modal.querySelector('#drapix-buy');
        var downloadBtn = modal.querySelector('#drapix-download');
        var shareBtn = modal.querySelector('#drapix-share');
        var activePreviewUrl = '';
        var activeResultUrl = '';
        var activeController = null;
        var isClosed = false;
        var resultExpiry;
        var deliveryController;
        var resultDeadline = 0;

        function clearResult() {
          clearTimeout(resultExpiry);
          if (deliveryController) deliveryController.abort();
          if (activeResultUrl) URL.revokeObjectURL(activeResultUrl);
          activeResultUrl = '';
          resultDeadline = 0;
          result.removeAttribute('src');
          resultShell.style.display = 'none';
        }

        function expireResult() {
          if (!resultDeadline || Date.now() < resultDeadline) return;
          clearResult();
          status.textContent = 'Your preview expired. You can start another try-on.';
        }

        // Keep the file in the input while waiting. Poll only with a random job
        // nonce and a short-lived product token. Never persist either in storage.
        async function waitForPlace(id, photo, consent, signal, queueState) {
          var nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)),
            function (n) { return n.toString(16).padStart(2, '0'); }).join('');
          var lastContact = Date.now();
          var credential, renewAt = 0;
          signal.addEventListener('abort', function () {
            if (!credential || queueState.consumed) return;
            fetch(config.baseUrl + '/sdk/queue', {
              method:'POST', headers:buildAuthorizationHeaders(credential,true), cache:'no-store',
              body:JSON.stringify({productId:id,queueNonce:nonce,cancel:true}),
              credentials:'omit',redirect:'error',keepalive:true,signal:AbortSignal.timeout(4000)
            }).catch(function () {});
          }, {once:true});
          while (!signal.aborted && Date.now() - lastContact < 300000) {
            if (!consent.checked || personInput.files[0] !== photo) throw Error('Consent withdrawn.');
            var state;
            try {
              if (Date.now() >= renewAt) {
                credential = await resolveCredential(id, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
                renewAt = Date.now() + 180000;
              }
              var response = await fetch(config.baseUrl + '/sdk/queue', {
                method: 'POST', headers: buildAuthorizationHeaders(credential, true), cache: 'no-store',
                body: JSON.stringify({ productId: id, queueNonce: nonce }), credentials: 'omit',
                redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
              });
              if (response.status === 401 && renewAt !== 0) {
                renewAt = 0;
                await new Promise(function (resolve) { setTimeout(resolve, 3000); });
                continue;
              }
              if (!response.ok) throw Error('Queue unavailable. Please try later.');
              state = await readResponseJson(response);
            } catch (error) {
              if (signal.aborted || !['TypeError','TimeoutError'].includes(error.name)) throw error;
              status.textContent = 'Connection lost. Reconnecting for up to five minutes…';
              await new Promise(function (resolve) { setTimeout(resolve, 3000); });
              continue;
            }
            lastContact = Date.now();
            if (state.ready === true) {
              status.textContent = 'Preparing your preview…';
              return nonce;
            }
            var estimate = Math.max(1, Number(state.estimateSeconds));
            status.textContent = 'Queue position ' + state.position + '. Estimated wait about ' + estimate + ' seconds.';
            await new Promise(function (resolve) { setTimeout(resolve, 3000); });
          }
          throw Error('Your place expired. Please start again.');
        }

        async function confirmPreview(received, signal, id) {
          // Older private servers return no challenge. Never upload the image a second time.
          if (!received.nonce) return;
          if (!/^[0-9a-f]{64}$/.test(received.nonce) || !received.metadata.resultId) throw Error('Missing delivery reference');
          async function sha256(bytes) {
            return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
              function (value) { return value.toString(16).padStart(2, '0'); }).join('');
          }
          var hash = await sha256(await received.blob.arrayBuffer());
          var proof = await sha256(new TextEncoder().encode(received.nonce + ':' + hash));
          var body = JSON.stringify({ resultId: Number(received.metadata.resultId), proof: proof });
          var until = Date.now() + 295000;
          var delay = 1000;
          var renewed = false;
          while (!signal.aborted && Date.now() < until) {
            try {
              var response = await fetch(config.baseUrl + '/sdk/delivery', {
                method: 'POST', headers: buildAuthorizationHeaders(received.credential, true), body: body,
                redirect: 'error', cache: 'no-store', credentials: 'omit',
                signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
              });
              if (response.ok) return;
              if (!renewed && response.status === 401 && config.tokenProvider) {
                renewed = true;
                received.credential = await resolveCredential(id, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
                continue;
              }
              if (response.status < 500 && response.status !== 429) break;
            } catch (_) { if (signal.aborted) return; }
            await new Promise(function (resolve) { setTimeout(resolve, delay); });
            delay = Math.min(15000, delay * 2);
          }
          if (!signal.aborted) throw Error('Delivery unconfirmed');
        }
        window.addEventListener('pagehide', closeModal);
        lifecycle.signal.addEventListener('abort', closeModal, {once:true});
        modal.addEventListener('close', closeModal, {once:true});
        document.addEventListener('visibilitychange', expireResult);

        function closeModal() {
          if (isClosed) {
            return;
          }
          isClosed = true;
          lifecycle.signal.removeEventListener('abort', closeModal);
          window.removeEventListener('pagehide', closeModal);
          document.removeEventListener('visibilitychange', expireResult);
          personInput.value = '';
          preview.removeAttribute('src');
          clearResult();
          if (activeController) {
            activeController.abort();
          }
          if (activePreviewUrl) {
            URL.revokeObjectURL(activePreviewUrl);
          }
          if (activeResultUrl) {
            URL.revokeObjectURL(activeResultUrl);
          }
          modal.close();
          modal.remove();
          document.body.style.overflow = previousBodyOverflow;
          if (openBtn.isConnected) openBtn.focus();
        }

        modal.addEventListener('cancel', function (event) {
          event.preventDefault();
          closeModal();
        });
        modal.addEventListener('keydown', function (event) {
          if (event.key !== 'Tab') return;
          var focusable = Array.prototype.slice.call(modal.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')).filter(function (node) {
            return !node.disabled && node.tabIndex >= 0 && node.getClientRects().length > 0;
          });
          var first = focusable[0];
          var last = focusable[focusable.length - 1];
          if (first && event.shiftKey && document.activeElement === first) {
            event.preventDefault(); last.focus();
          } else if (last && !event.shiftKey && document.activeElement === last) {
            event.preventDefault(); first.focus();
          }
        });

        modal.querySelector('#drapix-consent').addEventListener('change', function (event) {
          if (event.target.checked) return;
          if (activeController) activeController.abort();
          clearResult();
          status.textContent = 'Consent withdrawn.';
        });

        function updatePreview(file) {
          if (activeController) activeController.abort();
          clearResult();
          modal.querySelector('#drapix-consent').checked = false;
          if (activePreviewUrl) {
            URL.revokeObjectURL(activePreviewUrl);
          }
          activePreviewUrl = URL.createObjectURL(file);
          preview.src = activePreviewUrl;
          fileName.textContent = file.name;
          uploadState.style.display = 'none';
          previewShell.style.display = 'block';
          status.textContent = 'Photo ready. Click Proceed to start the virtual try-on.';
        }

        function resetState() {
          if (activeController) activeController.abort();
          clearResult();
          if (activePreviewUrl) {
            URL.revokeObjectURL(activePreviewUrl);
            activePreviewUrl = '';
          }
          if (activeResultUrl) {
            URL.revokeObjectURL(activeResultUrl);
            activeResultUrl = '';
          }
          personInput.value = '';
          preview.removeAttribute('src');
          result.removeAttribute('src');
          uploadState.style.display = 'block';
          previewShell.style.display = 'none';
          resultShell.style.display = 'none';
          progress.style.display = 'none';
          progressBar.style.width = '14%';
          status.textContent = 'Upload a new front-facing image to continue.';
          modal.querySelector('#drapix-consent').checked = false;
          personInput.focus();
        }

        function setSelectedFile(file) {
          var transfer = new DataTransfer();
          transfer.items.add(file);
          personInput.files = transfer.files;
          updatePreview(file);
        }

        async function exportWatermarkedBlob() {
          if (!activeResultUrl) {
            throw new Error('RESULT_NOT_READY');
          }
          return createWatermarkedBlob(activeResultUrl, config.exportFormat);
        }

        async function handleDownload() {
          try {
            status.textContent = 'Preparing watermarked download...';
            var blob = await exportWatermarkedBlob();
            downloadBlob(blob, 'drapixai-tryon.' + (blob.type === 'image/webp' ? 'webp' : 'png'));
            status.textContent = 'Downloaded your watermarked DrapixAI result.';
          } catch (error) {
            status.textContent = 'Unable to prepare the download right now.';
          }
        }

        async function handleShare() {
          try {
            status.textContent = 'Preparing shareable result...';
            var blob = await exportWatermarkedBlob();
            var extension = blob.type === 'image/webp' ? 'webp' : 'png';
            var file = new File([blob], 'drapixai-tryon.' + extension, { type: blob.type });

            if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
              await navigator.share({
                title: 'DrapixAI Virtual Try-On',
                text: 'Generated with DrapixAI',
                files: [file]
              });
              status.textContent = 'Share sheet opened.';
              return;
            }

            downloadBlob(blob, 'drapixai-tryon-share.' + extension);
            status.textContent = 'Your browser does not support direct file sharing here, so we downloaded the watermarked result instead.';
          } catch (error) {
            status.textContent = 'Unable to share the result right now.';
          }
        }

        function handleBuy() {
          var resolvedProductId = productId || config.productId;
          var detail = { productId: resolvedProductId, buyUrl: buyUrl || undefined };

          if (typeof options.onBuy === 'function') {
            options.onBuy(detail);
          }
          window.dispatchEvent(new CustomEvent('drapixai:buy', { detail: detail }));

          if (buyUrl) {
            window.location.href = buyUrl;
            return;
          }

          status.textContent = 'Buy action sent for this item.';
        }

        closeBtn.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          closeModal();
        });
        modal.addEventListener('click', function (event) {
          if (event.target === modal) {
            closeModal();
          }
        });
        modal.querySelector('#drapix-card').addEventListener('click', function (event) {
          event.stopPropagation();
        });
        closeBtn.focus();
        personInput.addEventListener('change', function () {
          if (personInput.files && personInput.files[0]) {
            if (!isSupportedImageFile(personInput.files[0])) {
              status.textContent = 'Please upload a JPEG, PNG, or WebP image.';
              personInput.value = '';
              return;
            }
            updatePreview(personInput.files[0]);
          }
        });
        ['dragenter', 'dragover'].forEach(function (eventName) {
          dropzone.addEventListener(eventName, function (event) {
            event.preventDefault();
            event.stopPropagation();
            dropzone.classList.add('dragover');
          });
        });
        ['dragleave', 'drop'].forEach(function (eventName) {
          dropzone.addEventListener(eventName, function (event) {
            event.preventDefault();
            event.stopPropagation();
            dropzone.classList.remove('dragover');
          });
        });
        dropzone.addEventListener('drop', function (event) {
          var droppedFile = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
          if (isSupportedImageFile(droppedFile)) {
            setSelectedFile(droppedFile);
          } else {
            status.textContent = 'Please drop a JPEG, PNG, or WebP image.';
          }
        });

        resetBtn.addEventListener('click', function () {
          resetState();
        });
        buyBtn.addEventListener('click', handleBuy);
        if (downloadBtn && config.enableDownload) {
          downloadBtn.addEventListener('click', handleDownload);
        }
        shareBtn.addEventListener('click', handleShare);

        runBtn.addEventListener('click', async function () {
          if (activeController) return;
          if (!personInput.files || !personInput.files[0]) {
            status.textContent = 'Please upload your front-facing image first.';
            return;
          }

          if (!isSupportedImageFile(personInput.files[0])) {
            status.textContent = 'Please upload a JPEG, PNG, or WebP image.';
            return;
          }

          var consent = modal.querySelector('#drapix-consent');
          if (!consent || !consent.checked) {
            status.textContent = 'Please confirm image upload consent before proceeding.';
            return;
          }

          status.textContent = 'Brewing your DrapixAI virtual try-on...';
          resultShell.style.display = 'none';
          progress.style.display = 'block';
          progressBar.style.width = '18%';
          runBtn.disabled = true;
          runBtn.style.opacity = '0.7';
          runBtn.style.cursor = 'wait';

          var progressStops = [18, 32, 52, 72, 88];
          var progressIndex = 0;
          var progressTimer = setInterval(function () {
            if (progressIndex < progressStops.length) {
              progressBar.style.width = progressStops[progressIndex] + '%';
              progressIndex += 1;
            }
          }, 520);

          var controller = new AbortController();
          var queueState = { consumed: false };
          activeController = controller;
          try {
            var selectedPhoto = personInput.files[0];
            var form = new FormData();
            if (validation.body && validation.body.queueEnabled) {
              var queueNonce = await waitForPlace(productId || config.productId, selectedPhoto, consent, controller.signal, queueState);
              controller.signal.throwIfAborted();
              form.append('queueNonce', queueNonce);
            }
            form.append('person_image', selectedPhoto);
            form.append('productId', productId || config.productId);
            form.append('quality', config.quality);
            form.append('garment_type', config.garmentType);
            form.append('shopper_consent', 'true');
            form.append('privacy_policy_version', '2026-10-18');
            if (config.garmentCategory) {
              form.append('garment_category', config.garmentCategory);
            }

            var startedAt = Date.now();
            var previewResult = await withRequestDeadline(controller, config.timeoutMs, async function (signal) {
              var credential = await resolveCredential(productId || config.productId, signal);
              signal.throwIfAborted();
              if (!consent.checked || selectedPhoto !== personInput.files[0]) {
                throw new Error('Consent withdrawn. No try-on was submitted.');
              }
              var response = await fetch(config.baseUrl + '/sdk/tryon', {
                method: 'POST',
                headers: Object.assign(buildAuthorizationHeaders(credential, false), { 'X-DrapixAI-Eligibility': 'adult' }),
                body: form,
                signal: signal,
                redirect: 'error',
                cache: 'no-store'
              });
              if (response.ok) queueState.consumed = true;
              if (!response.ok) {
                var err = await readResponseJson(response);
                if (err && err.error === 'TRYON_RESULT_NOT_PUBLISHABLE') {
                  throw new Error(err.message || 'This preview did not pass DrapixAI quality checks. Please retry with a clearer front-facing photo.');
                }
                throw new Error(err && (err.message || err.error) || 'TRY_ON_FAILED');
              }
              var contentType = (response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
              if (SUPPORTED_IMAGE_TYPES.indexOf(contentType) === -1) throw new Error('SDK_INVALID_IMAGE_RESPONSE');
              var blob = await readResponseBlob(response, 64 * 1024 * 1024, contentType);
              if (!blob.size) throw new Error('SDK_INVALID_IMAGE_RESPONSE');
              return { blob: blob, metadata: readTryOnMetadata(response),
                nonce: response.headers.get('x-drapixai-delivery-nonce'), credential: credential };
            });
            if (isClosed) return;
            var metadata = previewResult.metadata;
            if (!metadata.latencyMs) {
              metadata.latencyMs = Date.now() - startedAt;
            }
            clearResult();
            activeResultUrl = URL.createObjectURL(previewResult.blob);
            result.src = activeResultUrl;
            try { await result.decode(); } catch (_) {
              clearResult();
              throw Error('SDK_INVALID_IMAGE_RESPONSE');
            }
            if (isClosed || selectedPhoto !== personInput.files[0] || !consent.checked || controller.signal.aborted) {
              clearResult();
              return;
            }
            var resultMeta = modal.querySelector('#drapix-result-meta');
            if (resultMeta) {
              var latencyText = metadata.latencyMs ? ' - ' + (metadata.latencyMs / 1000).toFixed(1) + 's' : '';
              var scoreText = typeof metadata.qualityScore === 'number' ? ' - score ' + metadata.qualityScore.toFixed(2) : '';
              resultMeta.textContent = (metadata.confidenceBadge || 'Review') + scoreText + latencyText + '. Exports include an AI disclosure and embedded source information.';
            }
            resultShell.style.display = 'block';
            progressBar.style.width = '100%';
            status.textContent = 'Your DrapixAI try-on is ready.';
            var expiryText = new Date(Date.now() + 1800000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            if (resultMeta) resultMeta.textContent += ' This preview expires at ' + expiryText + ' or when closed.';
            resultDeadline = Date.now() + 1800000;
            resultExpiry = setTimeout(expireResult, 1800000);
            deliveryController = new AbortController();
            var delivered = deliveryController.signal;
            window.DrapixAI.lastResultMetadata = metadata;
            void confirmPreview(previewResult, delivered, productId || config.productId).catch(function () {
              if (!delivered.aborted && typeof options.onError === 'function') {
                options.onError({ message: 'DELIVERY_UNCONFIRMED', productId: productId || config.productId });
              }
            });
            if (typeof options.onResult === 'function') options.onResult(metadata);
          } catch (error) {
            if (isClosed || (controller.signal.aborted && controller.signal.reason?.name === 'AbortError')) {
              return;
            }
            var message = error && error.name === 'AbortError'
              ? 'TRY_ON_TIMEOUT'
              : (error && error.message ? error.message : 'Try-on failed.');
            if (typeof options.onError === 'function') {
              options.onError({ message: message, productId: productId || config.productId });
            }
            status.textContent = message;
            progressBar.style.width = '0%';
            resultShell.style.display = 'none';
          } finally {
            controller.abort();
            activeController = null;
            clearInterval(progressTimer);
            if (!isClosed) {
              progress.style.display = 'none';
              progressBar.style.width = '14%';
              runBtn.disabled = false;
              runBtn.style.opacity = '1';
              runBtn.style.cursor = 'pointer';
            }
          }
        });
        }, {signal:lifecycle.signal});
      }

      function attachLaunchers(root) {
        var scope = root && root.querySelectorAll ? root : document;
        var productNodes = Array.prototype.slice.call(scope.querySelectorAll(config.productSelector));
        if (scope.matches && scope.matches(config.productSelector)) productNodes.unshift(scope);
        productNodes.forEach(function (node) {
          if (node.closest('[data-drapix-launcher]')) return;
          var productId = node.getAttribute(config.productIdAttribute);
          if (!productId) {
            return;
          }
          var targetNode = node.querySelector(config.buttonTargetSelector) || node;
          if (targetNode.querySelector('[data-drapix-launcher="true"]')) {
            return;
          }
          var wrapper = document.createElement('div');
          wrapper.innerHTML = createLauncherMarkup(productId, resolveBrandTheme(node, options, config));
          var launcher = wrapper.querySelector('[data-drapix-launcher]');
          targetNode.appendChild(launcher);
          if (launcher) {
            bindLauncher(launcher, productId);
          }
        });
      }

      if (config.autoAttach) {
        attachLaunchers(document);

        {
          var observer = new MutationObserver(function (mutations) {
            launched.forEach(function (button) { if (!button.isConnected) launched.delete(button); });
            mutations.forEach(function (mutation) {
              Array.prototype.slice.call(mutation.addedNodes || []).forEach(function (node) {
                if (node && node.nodeType === 1) {
                  attachLaunchers(node);
                }
              });
            });
          });
          observer.observe(document.body, { childList: true, subtree: true });
          lifecycle.signal.addEventListener('abort', function () { observer.disconnect(); }, {once:true});
        }
        return;
      }

      container.innerHTML = createLauncherMarkup(config.productId, resolveBrandTheme(container, options, config));
      var openBtn = container.querySelector('[data-drapix-launcher="true"]');
      bindLauncher(openBtn, config.productId);
    }
  };
})();
