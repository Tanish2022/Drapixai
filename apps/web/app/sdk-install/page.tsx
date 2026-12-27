'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSetupPolling } from '@/app/lib/use-setup-polling';
import { garmentSummary, unsupportedGarmentNotice, singleSetup } from '../lib/product-info';
import ShopifySetupSteps from '../components/ShopifySetupSteps';
import { claimShopifyStep, shopifyStepRequested } from '@/app/lib/shopify-setup';
import { readCatalogPages } from '@/app/lib/catalog-pages';
import WorkspaceHeader from '@/app/components/WorkspaceHeader';
import FeedbackMessage, { useFeedback } from '@/app/components/FeedbackMessage';
import { getMerchantSetup, type SetupGarment, type SetupSummary } from '@/app/lib/merchant-onboarding';
import { PUBLIC_API_BASE_URL, SHOPIFY_APP_INSTALL_URL, getSdkScriptUrl } from '@/app/lib/public-env';
import { buildStorefrontInstallSnippet, buildStorefrontTokenRouteExample, type CustomStorePlatform } from '@/app/lib/storefront-install-snippets';
import { copyText, requestJson, userError, WebsiteError } from '@/app/lib/user-feedback';

type Platform = 'Shopify' | CustomStorePlatform;
const platforms: Platform[] = ['Shopify', 'WooCommerce', 'HTML', 'React'];
const card = 'min-w-0 border border-black/10 bg-white p-5 sm:p-8';
const primary = 'inline-flex min-h-11 items-center justify-center bg-[#183f32] px-5 py-2 text-sm font-bold text-white hover:bg-[#245a48] disabled:opacity-60';
const secondary = 'inline-flex min-h-11 items-center justify-center border border-black/20 bg-white px-4 py-2 text-sm font-semibold text-[#183f32] hover:bg-[#f1f4f0] disabled:opacity-60';
const body = 'mt-2 max-w-2xl text-sm leading-6 text-[#505d54]';

async function loadProductSetup(signal: AbortSignal) {
  const opts = { cache: 'no-store', signal } as const;
  const [usage, garments] = await Promise.all([
    requestJson<SetupSummary>('/api/dashboard/proxy/analytics/summary', opts),
    readCatalogPages<SetupGarment>('/api/dashboard/proxy/sdk/garments', url => requestJson(url, opts)),
  ]);
  if (typeof usage.quotaRemaining !== 'number' || !Array.isArray(garments.items)) throw new Error('Invalid product setup');
  return getMerchantSetup(usage, garments.items);
}

type Installation = { id: number; status: string; shopName?: string; shopDomain: string; lastSyncedAt?: string; lastSyncStatus?: string; themeEditorUrl?: string };
async function loadShopify(signal: AbortSignal) {
  const opts = { cache: 'no-store', signal } as const;
  const result = await requestJson<{enabled?: boolean; installation: Installation | null}>('/api/dashboard/proxy/shopify/status', opts);
  if (result.enabled === false) return { disabled: true as const };
  if (!Object.hasOwn(result, 'installation')) throw new Error('Invalid store status');
  const store = result.installation;
  if (store?.status !== 'active') return { store: null, counts: {}, setup: null };
  const { counts, paused, busy } = await requestJson<{counts: Record<string, number>; paused?: boolean; busy?: boolean}>('/api/dashboard/proxy/shopify/preparation', opts);
  if (!counts || typeof counts !== 'object' || Array.isArray(counts) ||
      Object.values(counts).some(n => !Number.isSafeInteger(n) || n < 0)) throw new Error('Invalid catalog status');
  const setup = counts.ready > 0 ? await loadProductSetup(signal) : null;
  const queued = counts.queued > 0 && !counts.ready;
  const intake = queued && !paused && !busy && store.lastSyncedAt
    ? await requestJson<SetupSummary>('/api/dashboard/proxy/analytics/summary', opts) : null;
  const pending = !store.lastSyncedAt && shopifyStepRequested(store.id, 'pending-sync');
  return { store, counts, setup, pending, paused: paused || (intake && intake.productPreparationEnabled !== true), busy };
}

async function loadCustom(signal: AbortSignal) {
  const [setup, key] = await Promise.all([
    loadProductSetup(signal),
    requestJson<{exists: boolean}>('/api/dashboard/proxy/analytics/api-key/status', { cache: 'no-store', signal }),
  ]);
  if (typeof key.exists !== 'boolean') throw new Error('Invalid key status');
  return { setup, keyExists: key.exists };
}

function useInstallData<T>(load: (signal: AbortSignal) => Promise<T>) {
  const router = useRouter();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(() => {
    setRefreshing(true);
    setRevision(value => value + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    load(controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(reason => {
      if (controller.signal.aborted) return;
      setData(null);
      if (reason instanceof WebsiteError && reason.status === 401) router.replace('/auth/login?next=/sdk-install');
      else setError(userError(reason, 'Store installation details are unavailable. Try again.'));
    }).finally(() => {
      if (!controller.signal.aborted) setRefreshing(false);
    });
    return () => controller.abort();
  }, [load, revision, router]);
  return { data, error, refresh, refreshing };
}

function Loading({ error, retry }: {error: string; retry: () => void}) {
  return <div className={card}>{error ? <>
    <FeedbackMessage feedback={{ message: error, tone: 'error' }} />
    <button className={secondary} onClick={retry}>Try again</button>
  </> : <p role="status">Loading your store setup…</p>}</div>;
}

function ShopifyGuide() {
  const { data, error, refresh, refreshing } = useInstallData(loadShopify);
  const { feedback, notify, busy, run } = useFeedback();
  const attempted = useRef(new Set<string>());
  const operation = useRef<AbortController | null>(null);
  const [pendingSync, setPendingSync] = useState<{id: number; previous?: string} | null>(null);
  const store = data?.store;
  const counts: Record<string, number> = data?.counts ?? {};
  const setup = data?.setup;
  const failed = store?.lastSyncStatus === 'FAILED';
  const syncing = Boolean(store && !failed && (data.pending || store.lastSyncStatus === 'SYNCING' ||
    store.lastSyncStatus?.endsWith('_PENDING') ||
    (pendingSync?.id === store.id && pendingSync?.previous === store.lastSyncedAt)));
  const waiting = (counts.processing || 0) + (counts.retry || 0) + (counts.capacity_wait || 0);
  const problems = (counts.failed || 0) + (counts.reconciliation_required || 0);
  const preparing = waiting > 0 || data?.busy;
  const tracking = store && (syncing || preparing) ? 'shopify-' + store.id : null;
  const expired = useSetupPolling(tracking, () => {
    if (!busy && !refreshing) refresh();
  });
  useEffect(() => () => operation.current?.abort(), []);

  const start = useCallback((step: 'sync' | 'prepare', automatic: boolean) => {
    if (!store || busy || refreshing || operation.current) return;
    const key = store.id + ':' + step;
    if (automatic && attempted.current.has(key)) return;
    attempted.current.add(key);
    const first = claimShopifyStep(store.id, step);
    if (automatic && !first) return;
    const controller = new AbortController();
    operation.current = controller;
    void run(async () => {
      try {
        const options = { method: 'POST', signal: controller.signal };
        if (step === 'sync') {
          notify('Connecting your Shopify catalog…');
          const result = await requestJson('/api/dashboard/proxy/shopify/sync', options, { timeoutMs: 120000 });
          if (result.status === 'pending') {
            if (!store.lastSyncedAt) claimShopifyStep(store.id, 'pending-sync');
            setPendingSync({ id: store.id, previous: store.lastSyncedAt });
            notify('');
          } else if (typeof result.eligible === 'number' && typeof result.queued === 'number') {
            setPendingSync(null);
            notify(`Catalog sync finished. ${result.eligible} imported, ${result.queued} queued for preparation.`, 'success');
          } else throw new Error('Invalid catalog sync response');
        } else {
          notify('Preparing product photos…');
          const result = await requestJson('/api/dashboard/proxy/shopify/prepare', {
            ...options, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: automatic ? 5 : 3 }),
          }, { timeoutMs: 120000 });
          if (result.paused) notify('Preparation is paused. Your photos remain queued.');
          else if (result.busy) notify('Preparation is already in progress. Refresh product status shortly.');
          else if (Array.isArray(result.items)) {
            const prepared = result.items.filter((item: {status: string}) => item.status === 'review_required').length;
            notify(prepared ? `${prepared} product photo(s) sent for review.` : 'No new photos are ready for review. Check product status below.');
          } else throw new Error('Invalid photo preparation response');
        }
        if (!controller.signal.aborted) refresh();
      } finally {
        operation.current = null;
      }
    });
  }, [store, busy, refreshing, notify, refresh, run]);

  useEffect(() => {
    if (!store || failed || syncing || preparing || data.paused || busy || refreshing || error) return;
    if (!store.lastSyncedAt) start('sync', true);
    else if (counts.queued > 0 && (counts.ready ?? 0) === 0) start('prepare', true);
  }, [store, failed, syncing, preparing, data, busy, refreshing, error, counts, start]);

  const sync = () => start('sync', false);
  const prepare = () => start('prepare', false);
  const locked = busy || refreshing;
  const progress = tracking && !busy && feedback?.tone !== 'error'
    ? { tone: 'info' as const, message: expired
      ? 'Automatic checks have ended. Refresh product status to see the latest progress.'
      : `${syncing ? 'Your sync request is pending.' : 'Preparing your first tops…'} ${counts.ready || 0} ready, ${waiting} in progress. Checking every 3 seconds.` }
    : feedback;
  if (!data) return <Loading error={error} retry={refresh} />;
  if (data.disabled) return <section className={card}>
    <h2 className="font-serif text-3xl">Shopify setup is currently unavailable</h2>
    <p className={body}>Shopify connections are turned off here. You can return to your checklist or contact us for help with your store.</p>
    <Link className={primary + ' mt-5'} href="/contact">Request Shopify setup</Link>
    <Link className="ml-4 font-semibold underline" href="/onboarding">Back to onboarding</Link>
  </section>;
  if (!store) return <section className={card}>
    <h2 className="font-serif text-3xl">Connect your Shopify store</h2>
    <p className={body}>Use the DrapixAI Try-On app block in your theme. No Liquid editing or permanent storefront API key is required.</p>
    {SHOPIFY_APP_INSTALL_URL ? <a className={primary + ' mt-5'} href={SHOPIFY_APP_INSTALL_URL}>Install on Shopify</a> : <>
      <p className={body}>Self-service installation is currently unavailable. Share your store address with our team to request access.</p>
      <Link className={primary + ' mt-5'} href="/contact">Request Shopify setup</Link>
    </>}
  </section>;

  let title: string;
  let description: string;
  let action;
  if (counts.ready > 0 && setup?.canInstall) {
    title = 'Preview the try-on button';
    description = 'In the product template, place DrapixAI Try-On beside the buy button and preview a confirmed top. Saving edits to your current published theme makes them visible to shoppers. For a private theme test, edit a draft theme.';
    action = store.themeEditorUrl && <a className={primary} href={store.themeEditorUrl}>Open current theme editor</a>;
  } else if (counts.ready > 0) {
    title = 'Finish your private product preview';
    description = 'Your catalog has a confirmed product. Open its setup checklist to preview the result and see any remaining store or review requirements.';
    action = <Link prefetch={false} className={primary} href="/onboarding">Continue product setup</Link>;
  } else if (counts.review_required > 0) {
    title = 'Review your product photos';
    description = 'DrapixAI reviews the prepared photos. Once a photo is approved, confirm which store product it belongs to.';
    action = <Link prefetch={false} className={primary} href="/dashboard#garment-onboarding">View product reviews</Link>;
  } else if (tracking) {
    title = 'Your catalog is being prepared';
    description = 'You can leave this page and return later. Nothing goes live automatically.';
  } else if (counts.queued > 0) {
    title = data.paused ? 'Photo preparation is paused' : 'Prepare your first products';
    description = `${counts.queued} product photo(s) are queued for private review.`;
  } else if (problems > 0) {
    title = 'Get help with product preparation';
    description = `${problems} product(s) need attention before they can be used for try-on.`;
    action = <Link href="/help" className={primary}>Get setup help</Link>;
  } else if (store.lastSyncStatus === 'FAILED' || !store.lastSyncedAt) {
    title = store.lastSyncStatus === 'FAILED' ? 'Retry your catalog sync' : 'Check your first catalog sync';
    description = store.lastSyncStatus === 'FAILED' ? 'The last sync failed. Retry it to import eligible products.' : 'Your store is connected. We haven’t confirmed a completed catalog sync yet.';
    action = <button className={secondary} onClick={sync} disabled={locked}>Sync now</button>;
  } else {
    title = counts.catalog_only ? 'Your products are saved in the catalog' : 'Choose a shirt or top to import';
    description = 'No products are currently queued or ready. Check that your Shopify catalog has a supported top with a clear garment-only photo, then sync again.';
    action = <button className={secondary} onClick={sync} disabled={locked}>Sync now</button>;
  }
  return <section className={card}>
    <p className="mb-3 text-sm font-semibold text-[#245540]">{store.shopName || store.shopDomain} is connected</p>
    <h2 className="font-serif text-3xl">{title}</h2>
    <p className={body}>{description}</p>
    {counts.catalog_only > 0 && <p className={body}>Catalog only · {counts.catalog_only} {counts.catalog_only === 1 ? 'product' : 'products'} saved without photo preparation. Try-on is unavailable for these items.</p>}
    <div className="mt-5 flex flex-wrap gap-3">
      {action}
      {expired && syncing && <button className={secondary} onClick={sync} disabled={locked}>Sync again</button>}
      {counts.queued > 0 && <button className={secondary} onClick={prepare} disabled={locked || !!tracking || data.paused}>Prepare next batch</button>}
      <button className={secondary} onClick={refresh} disabled={locked}>Refresh product status</button>
    </div>
    <FeedbackMessage feedback={progress} />
    <details className="mt-6 border-t border-black/10 pt-4"><summary className="cursor-pointer font-semibold">Catalog details</summary>
      <p className={body}>{store.lastSyncedAt ? `Last completed sync: ${new Date(store.lastSyncedAt).toLocaleString()}.` : 'Awaiting the first completed sync.'}</p>
      {Object.keys(counts).length > 0 && <p className={body}>Queued {counts.queued || 0} · In progress or waiting {waiting} · Awaiting review or confirmation {counts.review_required || 0} · Confirmed {counts.ready || 0} · Need help {problems}</p>}
      {(counts.ready > 0 || counts.review_required > 0 || counts.queued > 0 || problems > 0 || waiting > 0) && !syncing && <button className={secondary + ' mt-3'} onClick={sync} disabled={locked}>Sync catalog again</button>}
      {problems > 0 && <Link className="ml-3 inline-block underline" href="/help">Get help with failed products</Link>}
    </details>
  </section>;
}

function CustomGuide({ platform }: {platform: CustomStorePlatform}) {
  const { data, error, refresh } = useInstallData(loadCustom);
  const { feedback, notify, busy, run } = useFeedback();
  const [selectedId, setSelectedId] = useState('');
  if (!data) return <Loading error={error} retry={refresh} />;
  const { ready, canInstall } = data.setup;
  const productId = ready.find(row => row.confirmedProductId === selectedId)?.confirmedProductId || ready[0]?.confirmedProductId;
  const keyExists = data.keyExists;
  const copy = (value: string, name: string) => run(async () => {
    await copyText(value);
    notify(`${name} copied.`, 'success');
  });
  const snippet = buildStorefrontInstallSnippet(platform, { sdkUrl: getSdkScriptUrl(), apiBaseUrl: PUBLIC_API_BASE_URL, productId: productId || 'your-product-id' });
  const endpoint = buildStorefrontTokenRouteExample(PUBLIC_API_BASE_URL, platform);
  const copyAgentSetup = () => {
    const example = buildStorefrontInstallSnippet(platform, { sdkUrl: getSdkScriptUrl(), apiBaseUrl: PUBLIC_API_BASE_URL, productId: 'YOUR_CONFIRMED_PRODUCT_ID' });
    const instructions = [
      `Integrate DrapixAI into this ${platform} storefront using the two examples below. Adapt them to this project's existing server and product template.`,
      'Mount the try-on button beside Add to cart and pass the current product’s confirmed DrapixAI catalog ID dynamically. Ask me to configure the key privately on the server. If the project has no backend, identify where a same-origin token route can run before proceeding.',
      'Use an approved top for the first storefront preview. Verify that changing products updates the ID and that an unavailable try-on leaves checkout usable. Show the diff and test results before publishing.',
      'Server example', endpoint, 'Product-page example', example,
    ].join('\n\n');
    return copy(instructions, `${platform} agent instructions`);
  };
  const code = 'mt-3 max-w-full overflow-x-auto bg-[#101712] p-4 text-sm leading-6 text-[#e3eee7]';
  return <section className={card}>
    <h2 className="font-serif text-3xl">{platform} store setup</h2>
    <p className={body}>Your developer connects two pieces. Your server issues short-lived shopper tokens, and the product page displays the try-on button.</p>
    <button type="button" className={secondary + ' mt-4'} disabled={busy} onClick={copyAgentSetup}>Copy {platform} setup for my agent</button>
    {!canInstall && <p className={body}>Before testing with shoppers, <Link prefetch={false} href="/onboarding" className="font-bold underline">finish your product and store checklist</Link>.</p>}
    <FeedbackMessage feedback={feedback} />
    <h3 className="mt-7 text-xl font-semibold">1. Set up the server</h3>
    <p className={body}>{platform === 'WooCommerce' ? 'Add the WordPress REST handler to a site plugin. Set DRAPIXAI_SERVER_KEY on the server as shown in the example.' : 'Provide POST /api/drapixai-token on your storefront origin. The example is a Next.js route handler. For another framework, mount it as a same-origin server function. Set DRAPIXAI_SERVER_KEY and STOREFRONT_ORIGIN on the server.'}</p>
    <details className="mt-3"><summary className="cursor-pointer font-semibold">Server-only storefront key</summary>
      <p className={body}>Your server exchanges the key for a five-minute token restricted to the requested DrapixAI-ready product. Never place this key in HTML, JavaScript, a mobile binary, logs, or analytics.</p>
      <p className={body}>{keyExists ? 'An active key exists. Use the copy already in your server settings.' : 'Create a key and store it in your server’s secret settings.'}</p>
      <Link prefetch={false} className={secondary + ' mt-3'} href="/settings#server-key">Manage server key</Link>
    </details>
    <details className="mt-4"><summary className="cursor-pointer font-semibold">View server example</summary>
      <pre tabIndex={0} className={code}><code>{endpoint}</code></pre>
      <button className={secondary + ' mt-3'} disabled={busy} onClick={() => copy(endpoint, 'Server example')}>Copy server example</button>
    </details>
    <h3 className="mt-7 text-xl font-semibold">2. Add the button to a product page</h3>
    <p className={body}>{platform === 'WooCommerce' ? 'Register the shortcode below, then place [drapixai_tryon] beside Add to cart in your single-product template. Confirm that the WooCommerce product ID matches the one in your DrapixAI catalog.' : 'Place this beside the buy button. On a shared product template, pass the confirmed ID of the product being viewed.'}</p>
    {platform !== 'WooCommerce' && (ready.length ? <label className="mt-4 block text-sm font-semibold">Example product<select className="mt-1 block max-w-full border p-2" value={productId || ''} onChange={event => setSelectedId(event.target.value)}>{ready.map(item => <option key={item.garmentId} value={item.confirmedProductId!}>{item.confirmedProductName || item.confirmedProductId}</option>)}</select></label> : <p className={body}>The snippet uses a placeholder until you confirm a product.</p>)}
    <pre tabIndex={0} className={code}><code>{snippet}</code></pre>
    <button className={secondary + ' mt-3'} disabled={busy} onClick={() => copy(snippet, 'Product snippet')}>Copy snippet</button>
    <h3 className="mt-7 text-xl font-semibold">3. Preview one confirmed top</h3>
    <p className={body}>Open the product on your verified test storefront. Click Try On and check the button opens for the correct item before making it available to shoppers.</p>
    <details className="mt-4"><summary className="cursor-pointer font-semibold">Widget options</summary><p className={body}>Use <code>onResult</code> for quality, latency, and warning metadata. The snippet enables shopper downloads. You can set it to false when a brand wants only Buy and Share actions. <Link href="/docs" className="underline">Developer documentation</Link></p></details>
  </section>;
}

export default function SdkInstallPage() {
  const [platform, setPlatform] = useState<Platform>('Shopify');
  return <main id="main-content" tabIndex={-1} className="min-h-screen bg-[#fbfcf9] text-[#172019]">
    <WorkspaceHeader active="sdk" />
    <div className="mx-auto max-w-4xl px-5 py-10 sm:px-8 lg:py-14">
      <Link prefetch={false} href="/dashboard" className="text-sm font-semibold underline">Back to dashboard</Link>
      <h1 className="mt-5 font-serif text-4xl leading-tight sm:text-5xl">Install DrapixAI on your store.</h1>
      <Link href="/docs#agent-install" className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-[#183f32] underline">Using a coding agent? Get the install command</Link>
      <details className="mt-4 max-w-2xl text-sm leading-6">
        <summary className="cursor-pointer font-semibold">Which products can I add?</summary>
        <p className="mt-3">{garmentSummary}</p>
        <p className="mt-3">{unsupportedGarmentNotice}</p>
        {platform !== 'Shopify' && <p className="mt-3">{singleSetup}</p>}
        <Link href="/docs#garment-guide" className="inline-flex min-h-11 items-center font-semibold underline">Check product types</Link>
      </details>
      <fieldset className="my-6"><legend className="mb-2 text-sm font-semibold">Choose your store platform</legend>
        <div className="flex flex-wrap gap-2">{platforms.map(item => <button type="button" key={item} aria-pressed={item === platform} onClick={() => setPlatform(item)} className={item === platform ? primary : secondary}>{item}</button>)}</div>
      </fieldset>
      {platform === 'Shopify' ? <><ShopifyGuide /><ShopifySetupSteps page="setup" /></> : <CustomGuide platform={platform} />}
    </div>
  </main>;
}
