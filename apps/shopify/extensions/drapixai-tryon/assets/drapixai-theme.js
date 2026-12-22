(function () {
  'use strict';

  // Liquid emits the script per block. Share exactly one editor lifecycle.
  if (window.__drapixThemeMount) {
    window.__drapixThemeMount(document);
    return;
  }
  var blocks = new WeakMap();
  var sdkLoad;
  var sdkUrls = {
    'https://api.drapixai.com': 'https://drapixai.com/sdk.js',
    'https://staging-api.drapixai.com': 'https://staging.drapixai.com/sdk.js'
  };

  function showStatus(root, message) {
    var status = root.querySelector('[data-drapixai-status]');
    if (!status) return;
    status.hidden = !message;
    status.textContent = message || '';
  }

  function loadScript(url) {
    if (sdkLoad) return sdkLoad;
    if (window.DrapixAI) return Promise.resolve();
    sdkLoad = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = url;
      script.async = true;
      script.dataset.drapixaiSdk = '1';
      script.onload = resolve;
      script.onerror = function () { script.remove(); sdkLoad = null; reject(new Error('SDK_LOAD_FAILED')); };
      document.head.appendChild(script);
    });
    return sdkLoad;
  }

  function productForm(root, variantId) {
    var section = root.closest('.shopify-section') || document;
    return Array.from(section.querySelectorAll('form[action*="/cart/add"]')).find(function (form) {
      var input = form.elements.namedItem('id');
      return input && (variantId ? input.value === variantId : root.dataset.variants.split(',').includes(input.value));
    });
  }

  // The Shopify app proxy issues a short-lived token scoped to the requested product.
  async function fetchProductConfig(productId, apiBase, signal) {
    var response = await fetch('/apps/drapixai?product_id=' + encodeURIComponent(productId), {
      credentials: 'same-origin',
      cache: 'no-store', redirect: 'error', signal: signal
    });
    if ([404,409].includes(response.status)) throw new Error('UNAVAILABLE');
    var config = await response.json();
    if (!response.ok || !config.token || config.allowedOrigin !== window.location.origin ||
        !Object.prototype.hasOwnProperty.call(sdkUrls, apiBase) || config.baseUrl !== apiBase ||
        config.sdkUrl !== sdkUrls[apiBase]) throw new Error('CONFIG_UNAVAILABLE');
    return config;
  }

  function release(root) {
    var current = blocks.get(root);
    if (current) current.controller.abort();
    blocks.delete(root);
    root.hidden = true;
    showStatus(root, '');
  }

  async function mount(root, selected) {
    var form = productForm(root);
    var variantId = selected === undefined
      ? (form ? form.elements.namedItem('id').value : root.dataset.selectedVariant)
      : selected;
    var prior = blocks.get(root);
    if (prior && prior.variantId === variantId) return;
    release(root);
    if (!root.isConnected || !variantId || !root.dataset.availableVariants.split(',').includes(variantId)) return;
    var controller = new AbortController();
    var signal = controller.signal;
    blocks.set(root, {variantId:variantId,controller:controller});
    var apiBase = String(root.dataset.apiBase || '').replace(/\/+$/, '');
    try {
      // The catalog imports the parent for Default Title and IDs for named variants.
      var productId = root.dataset.defaultVariant === 'true' ? root.dataset.productId : variantId;
      var config = await fetchProductConfig(productId, apiBase, signal);
      if (signal.aborted || !root.isConnected) return;
      await loadScript(config.sdkUrl);
      if (signal.aborted || !root.isConnected) return;
      await window.DrapixAI.init({
        signal: signal,
        storefrontToken: config.token,
        tokenProvider: async function (requestedProductId) {
          if (requestedProductId !== productId) throw new Error('UNAVAILABLE');
          if (config.token) { var token = config.token; config.token = null; return token; }
          var refreshedConfig = await fetchProductConfig(requestedProductId, apiBase, signal);
          return refreshedConfig.token;
        },
        productId: productId,
        containerId: root.dataset.containerId,
        baseUrl: config.baseUrl || apiBase,
        garmentType: 'upper',
        quality: 'standard',
        buttonText: root.dataset.buttonText || 'Try it on',
        buyButtonText: root.dataset.buyText || 'Buy this item',
        enableDownload: true,
        adaptBrandTheme: true,
        onBuy: function () {
          var currentForm = productForm(root, variantId);
          var submit = currentForm && currentForm.querySelector('[type="submit"]');
          if (!signal.aborted && submit && !submit.disabled) submit.click();
        },
        onError: function (error) {
          var code = error && error.message ? error.message : 'TRY_ON_UNAVAILABLE';
          if (code === 'GARMENT_CACHE_REQUIRED' || code === 'GARMENT_NOT_READY') {
            showStatus(root, 'Try-on is being prepared for this product.');
          }
        }
      });
      if (!signal.aborted && root.isConnected) root.hidden = false;
    } catch (error) {
      if (signal.aborted) return;
      release(root);
      if (error.message !== 'UNAVAILABLE') {
        root.hidden = false;
        showStatus(root, 'Virtual try-on is temporarily unavailable for this product.');
      }
    }
  }

  function each(scope, callback) {
    if (scope.matches && scope.matches('[data-drapixai-shopify]')) callback(scope);
    scope.querySelectorAll('[data-drapixai-shopify]').forEach(callback);
  }

  function mountAll(scope) { each(scope, function (root) { mount(root); }); }
  window.__drapixThemeMount = mountAll;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { mountAll(document); }, {once:true});
  else mountAll(document);
  document.addEventListener('shopify:section:load', function (event) { mountAll(event.target); });
  document.addEventListener('shopify:section:unload', function (event) { each(event.target, release); });
  function variantChanged(event) {
    var target = event.target;
    var section = target.closest && target.closest('.shopify-section');
    if (event.type === 'change' && (target.name !== 'id' || !target.form || !target.form.matches('form[action*="/cart/add"]'))) return;
    var variant = event.detail && event.detail.variant;
    var id = event.type === 'change' ? target.value : String(variant && variant.id || '');
    each(section || document, function (root) {
      if (!id && section) return release(root);
      if (!root.dataset.variants.split(',').includes(id)) return;
      if (variant && variant.available === false) return release(root);
      mount(root, id);
    });
  }
  ['change','variant:change','variant-change'].forEach(function (name) {
    document.addEventListener(name, variantChanged);
  });
})();
