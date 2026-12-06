// Next.js App Router. Set these variables only in the storefront server's environment:
// DRAPIXAI_SERVER_KEY and STOREFRONT_ORIGIN (for example, https://shop.example.com).
const tokenUrl = 'https://api.drapixai.com/sdk/storefront-token';
const maxRequestBytes = 4096;

function reply(data, status) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function readProductId(request) {
  if (Number(request.headers.get('content-length')) > maxRequestBytes) return { status: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let json = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxRequestBytes) {
        void reader.cancel().catch(() => {});
        return { status: 413 };
      }
      json += decoder.decode(value, { stream: true });
    }
    const id = JSON.parse(json + decoder.decode())?.productId;
    if (typeof id !== 'string' || !id.trim() || id.length > 160) return { status: 400 };
    return { id: id.trim() };
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request) {
  const key = process.env.DRAPIXAI_SERVER_KEY;
  const origin = process.env.STOREFRONT_ORIGIN;
  let configuredOrigin;
  try {
    const url = new URL(origin);
    if (['https:', 'http:'].includes(url.protocol)) configuredOrigin = url.origin;
  } catch {}
  if (!key || !configuredOrigin || configuredOrigin !== origin) {
    return reply({ error: 'Storefront setup incomplete' }, 503);
  }
  if (request.headers.get('origin') !== configuredOrigin) return reply({ error: 'Origin denied' }, 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return reply({ error: 'Expected JSON' }, 415);
  }
  const { id, status } = await readProductId(request);
  if (!id) return reply({ error: 'Invalid product request' }, status);

  try {
    const upstream = await fetch(tokenUrl, {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'web', productIds: [id] }),
    });
    if (!upstream.ok) return reply({ error: 'Try-on unavailable' }, upstream.status === 409 ? 409 : 503);
    const { token } = await upstream.json();
    if (typeof token !== 'string' || !token) return reply({ error: 'Try-on unavailable' }, 503);
    return reply({ token }, 200);
  } catch {
    return reply({ error: 'Try-on unavailable' }, 503);
  }
}
