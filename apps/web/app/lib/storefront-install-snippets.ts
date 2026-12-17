export type CustomStorePlatform = 'HTML' | 'WooCommerce' | 'React';

type StorefrontOptions = { sdkUrl: string; apiBaseUrl: string; productId: string };

// Product identifiers come from the merchant's catalog and can contain markup.
function scriptString(value: string) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function htmlAttribute(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function phpString(value: string) {
  return "'" + value.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

const unavailable = 'Try-on is unavailable for this product.';

function sdkOptions(product: string, container: string, tokenUrl: string, apiBaseUrl: string) {
  return `{
    productId: ${product},
    containerId: ${container},
    baseUrl: ${scriptString(apiBaseUrl)},
    garmentType: 'upper',
    quality: 'standard',
    enableDownload: true,
    tokenProvider: async function (productId) {
      const response = await fetch(${tokenUrl}, {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin',
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId })
      });
      if (!response.ok) throw new Error('Token unavailable');
      const { token } = await response.json();
      if (typeof token !== 'string' || !token) throw new Error('Token unavailable');
      return token;
    }
  }`;
}

export function buildStorefrontInstallSnippet(platform: CustomStorePlatform, options: StorefrontOptions): string {
  const { sdkUrl, apiBaseUrl, productId } = options;
  const hostedScript = `<script src="${htmlAttribute(sdkUrl)}"></script>`;
  const tokenPath = "'/api/drapixai-token'";
  if (platform === 'HTML') {
    return `<!-- Place beside the buy button on this product's page. For a shared template,
     supply the current page's confirmed catalog ID on each product. -->
<div id="drapixai-container"></div>
${hostedScript}
<script>
  window.DrapixAI?.init(${sdkOptions(scriptString(productId), "'drapixai-container'", tokenPath, apiBaseUrl)}).catch(() => console.warn(${scriptString(unavailable)}));
</script>`;
  }

  if (platform === 'WooCommerce') {
    return `// Add inside a PHP snippets plugin or your child theme's functions.php.
// Use WooCommerce product IDs in the DrapixAI catalog for this integration.
// In the single-product template, place a Shortcode block beside Add to cart
// containing [drapixai_tryon]. For classic themes see the optional hook below.
add_shortcode('drapixai_tryon', function () {
    if (!is_product()) return '';
    $product = wc_get_product(get_queried_object_id());
    if (!$product || $product->get_status() !== 'publish' || post_password_required($product->get_id())) return '';
    ob_start();
    ?>
    <div id="drapixai-container" data-product-id="<?php echo esc_attr((string) $product->get_id()); ?>"
         data-token-url="<?php echo esc_url(rest_url('drapixai/v1/token')); ?>"></div>
    ${hostedScript}
    <script>
      (function () {
        const slot = document.getElementById('drapixai-container');
        window.DrapixAI?.init(${sdkOptions('slot.dataset.productId', 'slot.id', 'slot.dataset.tokenUrl', apiBaseUrl)}).catch(() => console.warn(${scriptString(unavailable)}));
      })();
    </script>
    <?php
    return ob_get_clean();
});

// Classic theme with no Shortcode block? Uncomment this line to place the button once:
// add_action('woocommerce_single_product_summary', function () { echo do_shortcode('[drapixai_tryon]'); }, 35);`;
  }

  return `'use client';
import { useEffect, useId, useRef } from 'react';

let sdkReady;
function loadSdk() {
  if (window.DrapixAI?.init) return Promise.resolve(window.DrapixAI);
  if (!sdkReady) {
    sdkReady = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = ${scriptString(sdkUrl)};
      script.onload = () => window.DrapixAI?.init ? resolve(window.DrapixAI) : reject(new Error('SDK unavailable'));
      script.onerror = () => reject(new Error('SDK unavailable'));
      document.head.appendChild(script);
    }).catch(error => { sdkReady = undefined; throw error; });
  }
  return sdkReady;
}

// Mount beside the purchase button and pass the current product's confirmed ID.
// Example prop value: ${scriptString(productId)}
export default function DrapixTryOn({ productId }) {
  const root = useRef(null);
  const id = useId();
  useEffect(() => {
    if (productId == null || String(productId).trim() === '') return;
    const slot = document.createElement('div');
    slot.id = 'drapix-' + id;
    root.current.appendChild(slot);
    loadSdk().then(sdk => {
      if (slot.isConnected) return sdk.init(${sdkOptions('String(productId)', 'slot.id', tokenPath, apiBaseUrl)});
    }).catch(() => console.warn(${scriptString(unavailable)}));
    return () => slot.remove();
  }, [productId, id]);
  return <div ref={root} />;
}`;
}

export function buildStorefrontTokenRouteExample(apiBaseUrl: string, platform: CustomStorePlatform = 'HTML'): string {
  const exchangeUrl = apiBaseUrl.replace(/\/+$/, '') + '/sdk/storefront-token';
  if (platform === 'WooCommerce') {
    return `// Server only. Define DRAPIXAI_SERVER_KEY in wp-config.php using your secret store.
// Add the following in a PHP snippets plugin or your child theme's functions.php.
add_action('rest_api_init', function () {
    register_rest_route('drapixai/v1', '/token', [
        'methods' => 'POST',
        'permission_callback' => '__return_true', // Public shopper route. Check origin and product below.
        'callback' => function (WP_REST_Request $request) {
            $reply = function ($body, $status) {
                return new WP_REST_Response($body, $status, ['Cache-Control' => 'private, no-store']);
            };
            $home = wp_parse_url(home_url('/'));
            $origin = $home['scheme'] . '://' . $home['host'] . (isset($home['port']) ? ':' . $home['port'] : '');
            if ($request->get_header('origin') !== $origin) return $reply(['error' => 'Origin denied'], 403);
            if (!$request->is_json_content_type()) return $reply(['error' => 'Expected JSON'], 415);
            $data = $request->get_json_params();
            $id = $data['productId'] ?? null;
            if (!is_string($id) || !preg_match('/^[1-9][0-9]{0,18}$/D', $id)) return $reply(['error' => 'Invalid product'], 400);
            $product = wc_get_product((int) $id);
            if (!$product || (string) $product->get_id() !== $id || $product->get_status() !== 'publish' || post_password_required($product->get_id())) {
                return $reply(['error' => 'Product unavailable'], 404);
            }
            if (!defined('DRAPIXAI_SERVER_KEY') || !DRAPIXAI_SERVER_KEY) return $reply(['error' => 'Setup incomplete'], 503);
            $result = wp_remote_post(${phpString(exchangeUrl)}, [
                'timeout' => 8, 'redirection' => 0,
                'headers' => ['Authorization' => 'Bearer ' . DRAPIXAI_SERVER_KEY, 'Content-Type' => 'application/json'],
                'body' => wp_json_encode(['channel' => 'web', 'productIds' => [$id]])
            ]);
            if (is_wp_error($result)) return $reply(['error' => 'Try-on unavailable'], 503);
            $status = wp_remote_retrieve_response_code($result);
            $payload = json_decode(wp_remote_retrieve_body($result), true);
            if ($status !== 200 || !is_string($payload['token'] ?? null) || $payload['token'] === '') {
                return $reply(['error' => 'Try-on unavailable'], $status === 409 ? 409 : 503);
            }
            return $reply(['token' => $payload['token']], 200);
        }
    ]);
});`;
  }
  return `// Merchant server only. Next.js example: app/api/drapixai-token/route.js.
// For other servers, mount this Request → Response handler at POST /api/drapixai-token.
// Set DRAPIXAI_SERVER_KEY privately and STOREFRONT_ORIGIN to your published shop
// origin, e.g. https://shop.example.com (no path or trailing slash).
export async function POST(request) {
  const reply = (body, status) => Response.json(body, {
    status, headers: { 'Cache-Control': 'private, no-store' }
  });
  const origin = process.env.STOREFRONT_ORIGIN;
  const key = process.env.DRAPIXAI_SERVER_KEY;
  if (!key || !origin || !(origin.startsWith('https://') || origin.startsWith('http://'))) {
    return reply({ error: 'Setup incomplete' }, 503);
  }
  if (request.method !== 'POST') return reply({ error: 'Use POST' }, 405);
  if (request.headers.get('origin') !== origin) return reply({ error: 'Origin denied' }, 403);
  const contentType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return reply({ error: 'Expected JSON' }, 415);
  const data = await request.json().catch(() => null);
  const id = data?.productId;
  if (typeof id !== 'string' || !id.trim() || id.length > 160) return reply({ error: 'Invalid product' }, 400);
  try {
    const upstream = await fetch(${scriptString(exchangeUrl)}, {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'web', productIds: [id.trim()] })
    });
    if (!upstream.ok) return reply({ error: 'Try-on unavailable' }, upstream.status === 409 ? 409 : 503);
    const { token } = await upstream.json();
    if (typeof token !== 'string' || !token) return reply({ error: 'Try-on unavailable' }, 503);
    return reply({ token }, 200);
  } catch {
    return reply({ error: 'Try-on unavailable' }, 503);
  }
}`;
}
