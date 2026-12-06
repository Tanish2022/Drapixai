'use client';

import { createElement, useEffect, useId, useRef } from 'react';

const sdkUrl = 'https://drapixai.com/sdk.js';
const apiOrigin = 'https://api.drapixai.com';
let sdkReady;

function loadSdk() {
  if (window.DrapixAI?.init) return Promise.resolve(window.DrapixAI);
  if (sdkReady) return sdkReady;
  sdkReady = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = sdkUrl;
    script.async = true;
    script.referrerPolicy = 'origin';
    function fail() {
      script.remove();
      reject(new Error('DrapixAI SDK unavailable'));
    }
    script.onerror = fail;
    script.onload = () => window.DrapixAI?.init ? resolve(window.DrapixAI) : fail();
    document.head.appendChild(script);
  }).catch(error => {
    sdkReady = undefined;
    throw error;
  });
  return sdkReady;
}

async function getProductToken(path, productId, signal) {
  const response = await fetch(path, {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', referrerPolicy: 'origin',
    cache: 'no-store', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId }),
  });
  if (!response.ok) throw new Error('Try-on is unavailable for this product.');
  const { token } = await response.json();
  if (typeof token !== 'string' || !token) throw new Error('Try-on is unavailable for this product.');
  return token;
}

// Pass the current page's confirmed DrapixAI catalog ID, which can differ from its URL slug.
export default function DrapixTryOn({ productId, tokenPath = '/api/drapixai-token' }) {
  const root = useRef(null);
  const instance = useId();
  useEffect(() => {
    const id = productId == null ? '' : String(productId).trim();
    if (!id || !root.current) return;
    const controller = new AbortController();
    const slot = document.createElement('div');
    slot.id = 'drapixai-' + instance;
    root.current.appendChild(slot);
    loadSdk().then(sdk => {
      if (!slot.isConnected) return;
      return sdk.init({
        containerId: slot.id, productId: id, baseUrl: apiOrigin, garmentType: 'upper',
        quality: 'standard', enableDownload: true,
        tokenProvider: currentId => getProductToken(tokenPath, currentId, controller.signal),
      });
    }).catch(() => {
      // An unavailable product can still be purchased through the merchant's ordinary checkout.
      if (!controller.signal.aborted) console.warn('DrapixAI try-on unavailable for this product.');
    });
    return () => {
      controller.abort();
      slot.remove();
    };
  }, [instance, productId, tokenPath]);
  return createElement('div', { ref: root });
}
