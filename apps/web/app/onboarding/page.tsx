'use client';

import { isPublicPlan } from '../../../api/src/lib/product-catalog';
import { catalog, shopifySetup, catalogOnlyMessage, garmentFamilies, garmentSummary, uploadCategories, unsupportedGarmentNotice, topInstructions, type GarmentFamily } from '../lib/product-info';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, RefreshCw, ShieldCheck } from 'lucide-react';
import { signOut } from 'next-auth/react';
import { useSetupPolling } from '@/app/lib/use-setup-polling';
import { readCatalogPages } from '@/app/lib/catalog-pages';
import WorkspaceHeader from '@/app/components/WorkspaceHeader';
import { getMerchantSetup, type SetupGarment, type SetupSummary } from '@/app/lib/merchant-onboarding';
import FeedbackMessage from '@/app/components/FeedbackMessage';
import { requestJson, userError, WebsiteError, type FeedbackTone } from '@/app/lib/user-feedback';

type Product = { productId: string; productName?: string | null; garmentType?: string | null };
type Pair = { garmentId: string; productId: string; family: GarmentFamily };
const familyOf = (item: Product | SetupGarment) => item.garmentType ?? 'upper';
const preparedPhoto = (item: SetupGarment) => Object.hasOwn(garmentFamilies, familyOf(item)) &&
  item.status === 'ready' && !!item.cacheKey && !item.confirmedProductId;
const field = 'mt-2 w-full border border-black/20 bg-white p-3 text-[#172019]';
const primary = 'inline-flex min-h-12 items-center justify-center gap-2 bg-[#183f32] px-5 py-3 text-sm font-bold text-white hover:bg-[#245a48] disabled:cursor-not-allowed disabled:opacity-50';
const secondary = 'inline-flex min-h-12 items-center justify-center gap-2 border border-black/20 bg-white px-4 py-3 text-sm font-semibold hover:bg-[#eef2ed] disabled:opacity-50';

export default function MerchantOnboarding() {
  const router = useRouter();
  const [summary, setSummary] = useState<SetupSummary | null>(null);
  const [garments, setGarments] = useState<SetupGarment[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<FeedbackTone>('info');
  const [loadError, setLoadError] = useState('');
  const [productId, setProductId] = useState('');
  const [productName, setProductName] = useState('');
  const [family, setFamily] = useState<GarmentFamily>('upper');
  const [category, setCategory] = useState(uploadCategories('upper')[0].value);
  const choices = uploadCategories(family);
  const [file, setFile] = useState<File | null>(null);
  const [uploadId, setUploadId] = useState('');
  const [selectedGarment, setSelectedGarment] = useState('');
  const [selectedProduct, setSelectedProduct] = useState('');

  const [upload, setUpload] = useState<Pair | null>(null);
  const [directIds, setDirectIds] = useState<string[]>([]);
  const lifetime = useRef<AbortController | null>(null);
  const reading = useRef(false);
  const confirming = useRef(false);

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) throw new Error('Setup closed');
    try { return await requestJson('/api/dashboard/proxy/' + path, { ...init, signal, cache: 'no-store' }, { timeoutMs: init?.body instanceof FormData ? 120000 : 15000, fallback: 'Check your product details and photo, then try again.' }); }
    catch (error) {
      if (!signal.aborted && error instanceof WebsiteError && error.status === 401) router.replace('/auth/login?next=/onboarding');
      throw error;
    }
  }, [router]);

  const refresh = useCallback(async (quiet = false) => {
    const signal = lifetime.current?.signal;
    if (reading.current || signal?.aborted) return;
    reading.current = true;
    if (!quiet) setLoading(true);
    setLoadError('');
    try {
      const [usage, assets, catalog] = await Promise.all([
        request('analytics/summary'), readCatalogPages<SetupGarment>('sdk/garments', request), readCatalogPages<Product>('sdk/catalog', request),
      ]);
      if (signal?.aborted) return;
      if (!usage || !Array.isArray(assets?.items) || !Array.isArray(catalog?.items)) throw new Error('Unable to load setup. Please try again.');
      setSummary(usage);
      setGarments(assets.items);
      setProducts(catalog.items);
    } catch (error) {
      if (!signal?.aborted) setLoadError(userError(error, 'Unable to load setup. Please try again.'));
    } finally {
      if (!signal?.aborted) {
        reading.current = false;
        setLoading(false);
      }
    }
  }, [request]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void refresh();
    return () => {
      controller.abort();
      reading.current = false;
    };
  }, [refresh]);

  const confirmPair = useCallback(async ({ garmentId, productId }: Omit<Pair, 'family'>) => {
    if (confirming.current) return;
    confirming.current = true;
    setBusy(true);
    try {
      await request('sdk/matches/' + encodeURIComponent(garmentId) + '/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }),
      });
      setMessageTone('success');
      setMessage('Product and photo confirmed. A private try-on also requires available service and plan allowance.');
    } catch (error) {
      setMessageTone('error');
      setMessage(userError(error, 'We could not confirm this product. Check the saved match in product management.'));
    } finally {
      await refresh(true);
      confirming.current = false;
      setBusy(false);
    }
  }, [request, refresh]);

  const uploadedPhoto = garments.find(item => item.garmentId === upload?.garmentId);
  const expired = useSetupPolling(upload && !loadError && summary?.productPreparationEnabled ? upload.garmentId : null, () => {
    if (!busy) void refresh(true);
  });

  useEffect(() => {
    if (!upload || !uploadedPhoto || loading || busy || loadError || !summary?.productPreparationEnabled) return;
    if (['pending', 'processing'].includes(uploadedPhoto.status)) return;
    // Consume this intent before posting. An uncertain POST must never be retried by a status poll.
    setUpload(null);
    if (uploadedPhoto.confirmedProductId) {
      setMessage('This photo already has a saved match. Check it in product management.');
      return;
    }
    if (!preparedPhoto(uploadedPhoto) || familyOf(uploadedPhoto) !== upload.family ||
        !products.some(item => item.productId === upload.productId && familyOf(item) === upload.family) ||
        garments.some(item => item.confirmedProductId === upload.productId)) {
      setMessageTone('error');
      setMessage('Check this product and photo in product management. No saved match was replaced.');
      return;
    }
    void confirmPair(upload);
  }, [upload, uploadedPhoto, loading, busy, loadError, summary, garments, products, confirmPair]);

  const addProduct = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || loading || reading.current || upload || !file || !uploadId || !summary?.productPreparationEnabled) return;
    const productForm = event.currentTarget;
    if (!choices.some(option => option.value === category) || !productId.trim() || !productName.trim() || file.size === 0 || file.size > 10 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setMessageTone('error');
      setMessage('Enter a product name and SKU, then choose a JPEG, PNG or WebP up to 10 MiB.');
      return;
    }
    setBusy(true);
    setMessageTone('info');
    setMessage('Saving your product and checking its photo. This can take a little while.');
    try {
      // The existing upsert lets a merchant retry preparation without importing a CSV again.
      const catalog = await request('sdk/catalog/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ productId: productId.trim(), productName: productName.trim(), category, garmentType: family }] }),
      });
      if (!catalog?.items?.some((item: Product) => item.productId === productId.trim() && familyOf(item) === family)) throw new Error(topInstructions);
      const form = new FormData();
      form.append('garment_id', uploadId);
      form.append('category', category);
      form.append('product_name', productName.trim());
      form.append('garment_type', family);
      form.append('cloth_image', file);
      const garment = await request('sdk/garments', { method: 'POST', body: form });
      if (garment.garmentId !== uploadId || familyOf(garment) !== family) throw new Error('Unexpected upload');
      productForm.reset();
      setFile(null);
      setProductName('');
      setProductId('');
      setUploadId('');
      setDirectIds(ids => [...ids, uploadId]);
      setProducts(items => [...items.filter(item => item.productId !== productId.trim()), ...catalog.items]);
      setGarments(items => [...items.filter(item => item.garmentId !== uploadId), garment]);
      if (garment.status === 'catalog_only') {
        setMessage(catalogOnlyMessage);
      } else {
        setUpload({ garmentId: uploadId, productId: productId.trim(), family });
        setMessage('');
      }
    } catch (error) {
      setMessageTone('error');
      setMessage(userError(error, 'This step did not finish. Refresh saved products before retrying the photo.'));
      await refresh(true);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || loading || reading.current || !canConfirm) return;
    await confirmPair({ garmentId: selectedGarment, productId: selectedProduct });
  };

  const setup = summary ? getMerchantSetup(summary, garments) : null;
  const preference = summary?.planType === 'none' && isPublicPlan(summary.selectedPlan)
    ? catalog[summary.selectedPlan] : null;
  const prepared = garments.filter(item => preparedPhoto(item) && !directIds.includes(item.garmentId));
  const progress = upload && !loadError && summary?.productPreparationEnabled
    ? expired ? 'Photo saved. Review is still pending. Refresh progress to check again.'
      : 'Photo saved. Waiting for approval. We’ll check every 3 seconds for up to a minute and match it to your SKU when ready.'
    : '';
  const selected = garments.find((item) => item.garmentId === selectedGarment);
  const matchingProducts = products.filter(item => selected && familyOf(item) === familyOf(selected));
  const canConfirm = prepared.some((item) => item.garmentId === selectedGarment) && matchingProducts.some((item) => item.productId === selectedProduct);

  return (
    <div className="min-h-screen bg-[#f4f6f2] text-[#172019]">
      <WorkspaceHeader active="onboarding" onLogout={async () => {
        await requestJson('/api/dashboard/session', { method: 'DELETE' });
        await signOut({ redirect: false });
        router.push('/');
      }} />
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-widest text-[#31725b]">{summary?.companyName ? <span className="break-words">{summary.companyName}</span> : 'Let’s get you started'}</p>
            <h1 className="mt-3 font-serif text-4xl sm:text-5xl">Your first product, step by step.</h1>
            <p className="mt-4 max-w-xl leading-7 text-[#5d6961]">{preference ? <><strong>{preference.name}</strong> is your saved preference. No subscription or trial is active. </> : null}You can return to your saved progress. Nothing goes live automatically.</p></div>
          <Link prefetch={false} href="/dashboard" className="py-3 text-sm font-semibold underline underline-offset-4">Open full workspace</Link>
        </div>
        <ol className="my-8 grid gap-3 sm:grid-cols-3" aria-label="Setup stages">
          {['Add one product', 'Preview your product', 'Review and install'].map((label, index) => (
            <li key={label} aria-current={setup?.stage === index ? 'step' : undefined} className={`flex items-center gap-3 border p-4 ${setup?.stage === index ? 'border-[#31725b] bg-[#eaf0e9]' : 'border-black/10 bg-white'}`}>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center border border-black/15 text-sm">{setup && setup.stage > index ? <Check aria-label="Complete" className="h-4 w-4" /> : index + 1}</span><span className="text-sm font-semibold">{label}</span>
            </li>
          ))}
        </ol>
        {loading ? <div role="status" className="border border-black/10 bg-white p-6">
          <p>Loading your saved progress…</p>
          <div aria-hidden="true" className="mt-5 grid gap-4 motion-safe:animate-pulse sm:grid-cols-2">
            <div className="h-12 bg-[#eef2ed]" /><div className="h-12 bg-[#eef2ed]" />
          </div>
        </div> : null}
        {loadError ? <div role="alert" className="mb-6 border border-[#d6a29c] bg-[#fbefed] p-5"><p>{loadError}</p><button onClick={() => void refresh()} disabled={busy} className={`${secondary} mt-3`}>Try loading again</button></div> : null}
        <FeedbackMessage feedback={progress ? { message: progress, tone: 'info' } : message ? { message, tone: messageTone } : null} />
        {setup && summary && !loadError ? <>
          {!summary.storeVerified && setup.stage < 2 && (
            <aside className="mb-5 border border-black/10 bg-white p-5">
              <h2 className="text-lg font-semibold">Connect your store before starting a trial</h2>
              <p className="mt-2 text-sm leading-6">Verify your homepage or connect Shopify. Shopify stores can use their myshopify.com address. Verification does not start a trial. Invited brands review a private preview with their team before shoppers get access.</p>
              <div className="mt-2 flex flex-wrap gap-x-5">
                <Link prefetch={false} className="inline-flex min-h-11 items-center font-semibold underline" href="/settings#store-basics">Verify my website</Link>
                <Link prefetch={false} className="inline-flex min-h-11 items-center font-semibold underline" href="/sdk-install">Open Shopify setup</Link>
              </div>
            </aside>
          )}
          {setup.stage === 0 ? <section className="border border-black/10 bg-white p-5 sm:p-8">
            <h2 className="font-serif text-3xl">Start with one product.</h2>
            <p className="mt-3 text-sm leading-6">{garmentSummary}</p>
            <p className="mt-3 border-l-4 border-amber-700 bg-amber-50 p-3 text-sm leading-6 text-amber-950">{unsupportedGarmentNotice}</p>

            <details className="mt-3 text-sm leading-6">
              <summary className="cursor-pointer font-semibold">Connecting a Shopify store?</summary>
              <p className="mt-2">{shopifySetup}</p>
            </details>
            {prepared.length > 0 ? <form onSubmit={confirm} className="mt-6 space-y-4 border border-[#9bb6a8] bg-[#f4f6f2] p-5">
              <h3 className="text-lg font-bold">Confirm the right product and photo</h3>
              <label className="block text-sm font-semibold">Prepared photo<select required value={selectedGarment} onChange={(event) => { setSelectedGarment(event.target.value); setSelectedProduct(''); }} className={field}><option value="">Choose a photo</option>{prepared.map((item) => <option key={item.garmentId} value={item.garmentId}>{item.productName || item.displayName || item.garmentId}</option>)}</select></label>
              {selected && prepared.some((item) => item.garmentId === selected.garmentId) ? <img loading="lazy" src={`/api/dashboard/proxy/sdk/garments/${encodeURIComponent(selected.garmentId)}/thumbnail`} alt="Selected garment to match with your product" className="h-40 w-40 border border-black/10 object-contain bg-white" /> : null}
              <label className="block text-sm font-semibold">Store product<select required value={selectedProduct} onChange={(event) => setSelectedProduct(event.target.value)} className={field}><option value="">Choose the matching product</option>{matchingProducts.map((item) => <option key={item.productId} value={item.productId}>{item.productName || item.productId} ({item.productId})</option>)}</select></label>
              <p className="text-sm leading-6 text-[#5d6961]">Check the style and color against your product listing before confirming.</p>
              <button disabled={busy || loading || !canConfirm} className={primary}>{busy ? 'Saving…' : 'Confirm product and photo'} <ArrowRight className="h-4 w-4" /></button>
            </form> : null}
            {!summary.productPreparationEnabled ? (
              <div className="mt-5 border-l-4 border-[#31725b] bg-[#f4f6f2] p-5 text-sm leading-6">
                <h3 className="text-lg font-bold">Photo preparation is paused.</h3>
                <p className="mt-2 max-w-2xl">Have your product name, store ID or SKU and a clear photo of the garment ready. Use a plain background and a JPEG, PNG or WebP file up to 10 MiB.</p>
                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
                  <button type="button" disabled={busy || loading} onClick={() => void refresh()} className={secondary}>Check availability</button>
                  <a href="/demo#examples" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">See a saved try-on</a>
                </div>
              </div>
            ) : <form onSubmit={addProduct} className="mt-6 grid gap-5 sm:grid-cols-2">
              <div className="sm:col-span-2"><h3 className="text-lg font-bold">Add a product manually</h3><p className="mt-1 text-sm leading-6 text-[#505d54]">Show the entire garment on a plain background, without a model or mannequin. Use JPEG, PNG or WebP up to 10 MiB.</p></div>
              <label className="block text-sm font-semibold">Product name<input required maxLength={200} value={productName} onChange={(event) => setProductName(event.target.value)} placeholder="Blue Oxford shirt" className={field} /></label>
              <label className="block text-sm font-semibold">Product ID or SKU<input required maxLength={200} value={productId} onChange={(event) => setProductId(event.target.value)} placeholder="e.g. shirt-001" className={field} /><span className="mt-2 block text-xs font-normal leading-5 text-[#5d6961]">Copy the ID used by your store so we can connect the right product later.</span></label>
              <label className="block text-sm font-semibold">Garment type
                <select value={family} disabled={busy} onChange={event => {
                  const next = event.target.value as GarmentFamily;
                  setFamily(next);
                  setCategory(uploadCategories(next)[0].value);
                }} className={field}>
                  {Object.entries(garmentFamilies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label className="block text-sm font-semibold">Product type
                <select value={category} disabled={busy} onChange={event => setCategory(event.target.value)} className={field}>
                  {choices.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label className="block text-sm font-semibold">Garment photo<input type="file" required accept="image/jpeg,image/png,image/webp" onChange={(event) => { setFile(event.target.files?.[0] || null); setUploadId(`setup-${crypto.randomUUID()}`); }} className={`${field} text-xs`} /></label>
              <div className="sm:col-span-2"><button disabled={busy || loading || !!upload || !file} className={primary}>{busy ? 'Checking photo…' : 'Add product and check photo'} <ArrowRight className="h-4 w-4" /></button><p className="mt-3 text-xs leading-5 text-[#5d6961]">Check the SKU and photo before submitting. We’ll match them after approval while this page is open. Catalog-only photos need to be uploaded again once preparation opens.</p></div>
            </form>}
            {garments.length > 0 ? <div className="mt-6 border-t border-black/10 pt-5"><p className="text-sm text-[#5d6961]">{garments.length} saved photo(s). If preparation is pending or a photo needs attention, check its status in product management.</p><div className="mt-3 flex flex-wrap gap-3"><button disabled={busy || loading} onClick={() => void refresh()} className={secondary}><RefreshCw className="h-4 w-4" />Refresh progress</button><Link prefetch={false} href="/dashboard#garment-onboarding" className={secondary}>Manage saved products</Link></div></div> : null}
          </section> : setup.stage === 1 ? <section className="border border-black/10 bg-white p-5 sm:p-8">
            <p className="text-xs font-bold uppercase text-[#31725b]">Product ready for a private test</p><h2 className="mt-3 font-serif text-3xl">See how your product looks.</h2>
            <p className="mt-4 leading-7 text-[#5d6961]">Use a photo you have permission to upload. Check the garment, face and hands against the originals.</p>
            <p className="mt-4 text-sm font-semibold">{setup.ready[0].confirmedProductName || setup.ready[0].confirmedProductId}</p>
            {summary.productPreparationEnabled && setup.hasAllowance ? <Link prefetch={false} href="/dashboard#plugin-demo" className={`${primary} mt-6`}>Open private try-on <ArrowRight className="h-4 w-4" /></Link> : !setup.hasAllowance ? <Link prefetch={false} href="/subscription" className={`${primary} mt-6`}>Review your try-on allowance</Link> : <p className="mt-4">Private try-ons are paused. Your product is saved.</p>}
            <p className="mt-4 text-sm text-[#5d6961]">{setup.hasAllowance ? 'A successful preview uses one try-on from your plan.' : 'You need an active plan with an available try-on to preview this product.'}</p><button onClick={() => void refresh()} className={`${secondary} mt-5`}><RefreshCw className="h-4 w-4" />Refresh progress</button>
          </section> : <section className="border border-black/10 bg-white p-5 sm:p-8">
            <h2 className="font-serif text-3xl">Bring try-on to your store.</h2><p className="mt-4 leading-7 text-[#5d6961]">Your private preview has completed. Finish store verification and result review before installing for shoppers.</p>
            <ul className="mt-6 space-y-3 text-sm">{[
              { label: 'Store ownership verified', done: Boolean(summary.storeVerified) },
              { label: 'This product and photo have an approved, warning-free preview', done: setup.reviewed },
              { label: 'Try-ons available in your plan', done: setup.hasAllowance },
            ].map((item) => <li key={item.label} className="flex items-center gap-3"><span className={`border px-2 py-1 text-xs ${item.done ? 'border-[#9bb6a8] bg-[#eaf0e9]' : 'border-black/15'}`}>{item.done ? 'Done' : 'Pending'}</span>{item.label}</li>)}</ul>
            {!summary.storeVerified ? <Link prefetch={false} href="/settings#store-basics" className={`${primary} mt-6`}>Verify my store <ArrowRight className="h-4 w-4" /></Link> : !setup.hasAllowance ? <Link prefetch={false} href="/subscription" className={`${primary} mt-6`}>Review your allowance</Link> : setup.canInstall ? <Link prefetch={false} href="/sdk-install" className={`${primary} mt-6`}>Set up store installation <ArrowRight className="h-4 w-4" /></Link> : <div className="mt-6 border border-[#9bb6a8] bg-[#eaf0e9] p-4 text-sm leading-6">Result review is still pending. The DrapixAI team must record approval before you proceed. <Link href="/help" className="font-bold underline">Get help with review</Link></div>}
            <p className="mt-4 text-xs leading-5 text-[#5d6961]">You choose when to enable try-on in your store.</p><button onClick={() => void refresh()} className={`${secondary} mt-5`}><RefreshCw className="h-4 w-4" />Refresh progress</button>
          </section>}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 text-sm text-[#5d6961]"><p className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 shrink-0" />Private preview first. Publish after review.</p><Link href="/help" className="font-semibold underline underline-offset-4">Need a hand? Get setup help</Link></div>
        </> : null}
      </main>
    </div>
  );
}
