// Host this view on a merchant-controlled HTTPS origin in the mobile app.
// The backend authenticates the shopper, controls product access and exchanges
// the server key for a mobile token. Never accept an app ID from a URL parameter.
export async function mountTryOn({ productId, appId, apiOrigin, tokenPath = '/mobile/try-on-token' }) {
  const api = new URL(apiOrigin);
  const issuer = new URL(tokenPath, location.origin);
  if (api.protocol !== 'https:' || api.origin !== apiOrigin || issuer.origin !== location.origin ||
      !window.isSecureContext || !productId || !/^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$/.test(appId)) {
    throw Error('Invalid storefront configuration');
  }
  return window.DrapixAI.init({
    productId, appId, baseUrl: apiOrigin, quality: 'standard', garmentType: 'upper',
    async tokenProvider(id) {
      if (id !== productId) throw Error('Unexpected product');
      const response = await fetch(issuer, {
        method: 'POST', credentials: 'same-origin', mode:'same-origin', redirect:'error',
        cache:'no-store', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(8000),
        body: JSON.stringify({ productId }),
      });
      if (!response.ok) throw Error('Try-on unavailable');
      const { token } = await response.json();
      if (typeof token !== 'string' || !token) throw Error('Try-on unavailable');
      return token;
    },
  });
}
