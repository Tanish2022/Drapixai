'use client';

import { canMatchProduct, catalogOnlyMessage, garmentFamilies, garmentSummary, uploadCategories, unsupportedGarmentNotice, readyTops, type GarmentFamily } from '../lib/product-info';
import { getMerchantSetup } from '../lib/merchant-onboarding';
import CatalogProductSelect from './CatalogProductSelect';
import ShopifySetupSteps from '../components/ShopifySetupSteps';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { ArrowRight, CheckCircle2, ExternalLink, Sparkles, Store, UploadCloud, Wand2 } from 'lucide-react';
import { PUBLIC_API_BASE_URL, getSdkScriptUrl } from '@/app/lib/public-env';
import { useThemePreference } from '@/app/lib/theme-client';
import Loading from './loading';
import { readCatalogPages } from '@/app/lib/catalog-pages';
import WorkspaceHeader from '@/app/components/WorkspaceHeader';
import CustomerId from '@/app/components/CustomerId';
import { useWorkspaceAnchor } from '@/app/lib/use-workspace-anchor';
import FeedbackMessage, { LoadFailure, useFeedback } from '@/app/components/FeedbackMessage';
import { getApiErrorMessage, requestJson, userError, WebsiteError, timedFetch as fetch } from '@/app/lib/user-feedback';

interface UsageData {
  enabledBottoms?: string[];
  customerId?: string | null;
  email?: string | null;
  companyName?: string | null;
  planType: string;
  planName: string;
  selectedPlan?: string | null;
  selectedPlanName?: string | null;
  subscriptionPlan?: string | null;
  subscriptionPlanName?: string | null;
  subscriptionStatus?: string | null;
  subscriptionCurrentPeriodEndsAt?: string | null;
  rendersUsed: number;
  quota: number;
  quotaRemaining: number;
  planAccessActive?: boolean;
  deliveredSetupResults?: { garmentId: string; productId: string; reviewed: boolean }[];
  quotaReserved?: number;
  purchasedCredits?: number;
  nextCreditExpiry?: string | null;
  trialDaysLeft: number;
  domain?: string;
  storeConnected?: boolean;
  storeVerified?: boolean;
  catalogSyncSource?: string | null;
  catalogFeedUrl?: string | null;
  catalogLastSyncedAt?: string | null;
  catalogLastSyncStatus?: string | null;
  uploadedGarmentCount?: number;
  cacheReadyGarmentCount?: number;
  discoveredProductCount?: number;
  suggestedMatchCount?: number;
  confirmedMatchCount?: number;
  approvedTryOnResultCount?: number;
  warningFreeTryOnCount?: number;
  excellentTryOnCount?: number;
  averageLatencyMs?: number | null;
  averageQualityScore?: number | null;
  dailyUsage?: { date: string; count: number }[];
  recentRenders?: { id: number; status: string; productId?: string | null; error?: string | null; outputUrl?: string | null; createdAt: string }[];
}

interface GarmentItem {
  garmentId: string;
  displayName?: string | null;
  cacheKey?: string | null;
  status: string;
  productName?: string | null;
  category?: string | null;
  garmentType?: string | null;
  sourceImageUrl?: string | null;
  matchStatus?: string;
  suggestedProductId?: string | null;
  suggestedProductName?: string | null;
  confirmedProductId?: string | null;
  confirmedProductName?: string | null;
  matchConfidence?: number | null;
  matchReason?: string | null;
  updatedAt: string;
}

interface GarmentSyncRow {
  productId: string;
  productName?: string;
  category?: string;
  garmentType?: string;
}

interface CatalogProductItem {
  productId: string;
  productName?: string | null;
  category?: string | null;
  garmentType?: string | null;
  imageUrl?: string | null;
  status?: string;
  updatedAt: string;
}

const splitCsvLine = (line: string) =>
  line
    .split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/)
    .map((cell) => cell.trim().replace(/^"|"$/g, ''));

const getCsvValue = (row: Record<string, string>, keys: string[]) => {
  for (const key of keys) {
    const value = row[key];
    if (value) return value;
  }
  return '';
};

const parseCatalogCsv = (csvText: string): GarmentSyncRow[] => {
  const lines = csvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return [];
  }

  const headers = splitCsvLine(lines[0]).map((header) => header.trim().toLowerCase());
  return lines.slice(1).map((line) => {
    const values = splitCsvLine(line);
    const row = headers.reduce<Record<string, string>>((acc, header, index) => {
      acc[header] = values[index] || '';
      return acc;
    }, {});

    return {
      productId: getCsvValue(row, ['productid', 'product_id', 'sku', 'id']),
      productName: getCsvValue(row, ['productname', 'product_name', 'title', 'name']),
      category: getCsvValue(row, ['category', 'producttype', 'product_type', 'type']),
      garmentType: getCsvValue(row, ['garmenttype', 'garment_type']),
    };
  }).filter((item) => item.productId);
};

const dashboardApiPath = (path: string) => '/api/dashboard/proxy/' + path.replace(/^\/+/, '');

const humanizeGarmentId = (value: string) =>
  value
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());


export default function Dashboard() {
  const themePreference = useThemePreference();
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [storefrontKeyExists, setStorefrontKeyExists] = useState(false);
  const [garments, setGarments] = useState<GarmentItem[]>([]);
  const [catalogProducts, setCatalogProducts] = useState<CatalogProductItem[]>([]);
  const [garmentCursor, setGarmentCursor] = useState<string | null>(null);
  const [catalogCursor, setCatalogCursor] = useState<string | null>(null);
  const [garmentPage, setGarmentPage] = useState(0);
  const [paging, setPaging] = useState(false);
  const garmentRequest = useRef(0);
  const catalogRequest = useRef(0);
  const [otherPreview, setOtherPreview] = useState('');
  const [garmentUploadId, setGarmentUploadId] = useState('');
  const [garmentUploadCategory, setGarmentUploadCategory] = useState('');
  const [garmentUploadType, setGarmentUploadType] = useState<GarmentFamily>('upper');
  const [garmentFile, setGarmentFile] = useState<File | null>(null);
  const [garmentStatus, setGarmentStatus] = useState('');
  const [catalogCsvFile, setCatalogCsvFile] = useState<File | null>(null);
  const [catalogSyncStatus, setCatalogSyncStatus] = useState('');
  const [bulkGarmentFiles, setBulkGarmentFiles] = useState<File[]>([]);
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkGarmentType, setBulkGarmentType] = useState<GarmentFamily>('upper');
  const [bulkGarmentStatus, setBulkGarmentStatus] = useState('');
  const [selectedProducts, setSelectedProducts] = useState<Record<string, string>>({});
  const [matchStatusMessage, setMatchStatusMessage] = useState('');
  const [activeMatchGarmentId, setActiveMatchGarmentId] = useState('');
  const { feedback, notify: setToast, dismiss, run: runAction, busy: actionBusy } = useFeedback();
  const [loadError, setLoadError] = useState('');
  const [previewStatus, setPreviewStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [previewError, setPreviewError] = useState('');
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const router = useRouter();
  useWorkspaceAnchor(Boolean(usage));
  const previewProductId = useMemo(
    () => garments.find((garment) => (garment.garmentType || 'upper') === 'upper' && garment.status === 'ready' && garment.cacheKey && garment.confirmedProductId)?.confirmedProductId || otherPreview,
    [garments, otherPreview]
  );

  const pageClass = themePreference === 'light' ? 'min-h-screen bg-[#f4f6f2] text-[#172019]' : 'min-h-screen bg-[#0f1511] text-[#edf2ed]';
  const cardClass = useMemo(
    () =>
      themePreference === 'light'
        ? 'border border-black/10 bg-white p-6'
        : 'border border-white/10 bg-[#151c17] p-6',
    [themePreference]
  );
  const panelClass = useMemo(
    () =>
      themePreference === 'light'
        ? 'border border-black/10 bg-[#f4f6f2] p-4'
        : 'border border-white/10 bg-[#101712] p-4',
    [themePreference]
  );
  const subtleCardClass =
    themePreference === 'light'
      ? 'border border-black/10 bg-white p-6'
      : 'border border-white/10 bg-[#151c17] p-6';
  const inputClass =
    themePreference === 'light'
      ? 'flex-1 border border-black/15 bg-white p-3 font-mono text-sm text-[#172019]'
      : 'flex-1 border border-white/10 bg-[#101712] p-3 font-mono text-sm';
  const mutedTextClass = themePreference === 'light' ? 'text-[#68736b]' : 'text-[#aab6ac]';
  const strongTextClass = themePreference === 'light' ? 'text-[#172019]' : 'text-white';
  const actionClass =
    themePreference === 'light'
      ? 'border border-black/15 bg-white px-4 py-2 text-[#172019] transition-colors hover:bg-[#eef2ed]'
      : 'border border-white/10 bg-[#1b251e] px-4 py-2 transition-colors hover:bg-[#253229]';

  const refreshGarments = async (cursor?: string) => {
    const generation = ++garmentRequest.current;
    const path = dashboardApiPath('sdk/garments') + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
    const data = await requestJson(path);
    if (!Array.isArray(data.items)) throw new Error('INVALID_GARMENTS_RESPONSE');
    if (generation !== garmentRequest.current) return false;
    setGarments(current => {
      if (!cursor) return data.items;
      const loaded = new Set(current.map(item => item.garmentId));
      return [...current, ...data.items.filter((item: GarmentItem) => !loaded.has(item.garmentId))];
    });
    setGarmentCursor(data.nextCursor || null);
    if (!cursor) setGarmentPage(0);
    return true;
  };

  const refreshCatalog = async (cursor?: string) => {
    const generation = ++catalogRequest.current;
    const path = dashboardApiPath('sdk/catalog') + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
    const data = await requestJson(path);
    if (!Array.isArray(data.items)) throw new Error('INVALID_CATALOG_RESPONSE');
    if (generation !== catalogRequest.current) return;
    setCatalogProducts(current => {
      if (!cursor) return data.items;
      const loaded = new Set(current.map(item => item.productId));
      return [...current, ...data.items.filter((item: CatalogProductItem) => !loaded.has(item.productId))];
    });
    setCatalogCursor(data.nextCursor || null);
  };

  const nextGarments = async () => {
    setPaging(true);
    try {
      if ((garmentPage + 2) * 6 > garments.length && garmentCursor && !await refreshGarments(garmentCursor)) return;
      setGarmentPage(page => page + 1);
    } catch (error) {
      setToast(userError(error, 'Could not load more garments.'), 'error');
    } finally { setPaging(false); }
  };

  const refreshUsage = async () => {
    const data = await requestJson(dashboardApiPath('analytics/summary'));
    if (typeof data.planName !== 'string' || typeof data.quotaRemaining !== 'number') throw new Error('INVALID_SUMMARY_RESPONSE');
    setUsage(data);
  };

  const refreshStorefrontKeyStatus = async () => {
    const response = await fetch(dashboardApiPath('analytics/api-key/status'), { cache: 'no-store' });
    if (!response.ok) return;
    const data = (await response.json().catch(() => null)) as { exists?: boolean } | null;
    setStorefrontKeyExists(Boolean(data?.exists));
  };

  useEffect(() => {
    let active = true;
    // The page proxy already checked terms. Every dashboard request validates
    // its own session, so start the reads without a separate cookie round trip.
    const summary = refreshUsage().then(() => {
      if (active) setApiKey('dashboard-session');
    }).finally(() => { if (active) setIsBootstrapping(false); });
    Promise.all([summary, refreshGarments(), refreshCatalog(), refreshStorefrontKeyStatus()])
      .catch(async (error: Error) => {
        if (!active) return;
        if (error instanceof WebsiteError && error.status === 401) {
          await fetch('/api/dashboard/session', { method: 'DELETE' }).catch(() => undefined);
          if (active) router.replace('/auth/login?next=/dashboard');
          return;
        }
        setLoadError(userError(error, 'We could not load workspace data. Please try again.'));
      });
    return () => { active = false; };
  }, [router]);

  useEffect(() => {
    const controller = new AbortController();
    setOtherPreview('');
    const eligible = (g: GarmentItem) => (g.garmentType || 'upper') === 'upper' && g.status === 'ready' && !!g.cacheKey && !!g.confirmedProductId;
    if (usage?.confirmedMatchCount && garmentCursor && !garments.some(eligible)) {
      const path = dashboardApiPath('sdk/garments');
      void readCatalogPages<GarmentItem>(path, url => requestJson(url, { signal: controller.signal }), eligible)
        .then(({items}) => { if (!controller.signal.aborted) setOtherPreview(items.find(eligible)?.confirmedProductId || ''); })
        .catch(() => {});
    }
    return () => controller.abort();
  }, [usage?.confirmedMatchCount, garments, garmentCursor]);

  useEffect(() => {
    setSelectedProducts((current) => {
      const next = { ...current };
      for (const garment of garments) {
        if (!next[garment.garmentId]) {
          next[garment.garmentId] = garment.confirmedProductId || garment.suggestedProductId || '';
        }
      }
      return next;
    });
  }, [garments]);

  useEffect(() => {
    if (!previewProductId) return;
    let cancelled = false;
    const container = document.getElementById('drapixai-dashboard-demo');
    if (!container) return;

    let script = document.getElementById('drapixai-sdk') as HTMLScriptElement | null;
    let resolveSdkLoad: (() => void) | null = null;
    let rejectSdkLoad: (() => void) | null = null;

    const loadSdk = () => new Promise<void>((resolve, reject) => {
      if (window.DrapixAI) {
        resolve();
        return;
      }
      resolveSdkLoad = resolve;
      rejectSdkLoad = () => reject(new Error('SDK_LOAD_FAILED'));
      if (!script) {
        script = document.createElement('script');
        script.id = 'drapixai-sdk';
        script.src = getSdkScriptUrl();
        script.async = true;
        document.body.appendChild(script);
      }
      script.addEventListener('load', resolveSdkLoad, { once: true });
      script.addEventListener('error', rejectSdkLoad, { once: true });
    });

    const preparePreview = async () => {
      setPreviewStatus('loading');
      setPreviewError('');
      const previewResponse = await fetch(dashboardApiPath('analytics/sdk-preview-token'), { method: 'POST' });
      const previewPayload = (await previewResponse.json().catch(() => null)) as { token?: string } | null;
      if (!previewResponse.ok || !previewPayload?.token) {
        throw new Error('PREVIEW_TOKEN_FAILED');
      }
      await loadSdk();
      if (cancelled || !window.DrapixAI) return;
      await Promise.resolve(window.DrapixAI.init({
        storefrontToken: previewPayload.token,
        productId: previewProductId,
        containerId: 'drapixai-dashboard-demo',
        baseUrl: PUBLIC_API_BASE_URL,
        garmentType: 'upper',
        quality: 'standard',
        enableDownload: true,
      }));
      if (!cancelled) setPreviewStatus('ready');
    };
    preparePreview().catch((error: unknown) => {
      if (!cancelled) {
        setPreviewStatus('error');
        setPreviewError(userError(error, 'The private preview is unavailable. Check service status and try again later.'));
      }
    });

    return () => {
      cancelled = true;
      if (resolveSdkLoad) script?.removeEventListener('load', resolveSdkLoad);
      if (rejectSdkLoad) script?.removeEventListener('error', rejectSdkLoad);
      container.replaceChildren();
    };
  }, [previewProductId]);

  const handleLogout = async () => {
    await requestJson('/api/dashboard/session', { method: 'DELETE' });
    await signOut({ redirect: false });
    router.push('/');
  };

  const handleCatalogSync = async () => {
    if (!apiKey || !catalogCsvFile) {
      setCatalogSyncStatus('Add a CSV file first.');
      return;
    }

    setCatalogSyncStatus('Syncing catalog products...');

    try {
      const csvText = await catalogCsvFile.text();
      const items = parseCatalogCsv(csvText);
      if (items.length === 0) {
        setCatalogSyncStatus('No valid rows found. Include at least a productId column.');
        return;
      }

      let syncedCount = 0;
      let skippedCount = 0;
      for (let start = 0; start < items.length; start += 100) {
        const res = await fetch(dashboardApiPath('sdk/catalog/sync'), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: items.slice(start, start + 100) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const message = getApiErrorMessage(data, 'Check the latest product status before retrying.', res.status);
          setCatalogSyncStatus(`${syncedCount} products saved before the current batch. ${message}`);
          setToast(message, 'error');
          return;
        }
        syncedCount += data.items.length;
        skippedCount += data.skipped.length;
      }
      setCatalogSyncStatus(`Synced ${syncedCount} products.${skippedCount ? ` Rows skipped: ${skippedCount}. Check the garment family and product type. ${unsupportedGarmentNotice}` : ''}`);
      setToast(`Catalog discovery complete. ${syncedCount} products are now available for matching.`);
      setCatalogCsvFile(null);
      await Promise.all([refreshUsage(), refreshGarments(), refreshCatalog()]);
    } catch {
      setCatalogSyncStatus('Catalog sync failed.');
      setToast('Catalog sync failed.', 'error');
    }
  };

  const handleBulkGarmentUpload = async () => {
    if (!apiKey || bulkGarmentFiles.length === 0) {
      setBulkGarmentStatus('Select garment files first.');
      return;
    }

    setBulkGarmentStatus(`Uploading ${garmentFamilies[bulkGarmentType]}...`);

    const form = new FormData();
    form.append('garment_type', bulkGarmentType);
    if (bulkCategory) form.append('category', bulkCategory);
    bulkGarmentFiles.forEach((file) => {
      form.append('cloth_images', file);
    });

    const res = await fetch(dashboardApiPath('sdk/garments/bulk'), {
      method: 'POST',

      body: form
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = getApiErrorMessage(data, 'Bulk upload failed.');
      setBulkGarmentStatus(message);
      setToast(message, 'error');
      return;
    }

    if (!Array.isArray(data?.items)) throw new WebsiteError('The upload response was incomplete. Refresh garment status before retrying.');
    const items = data.items;
    const saved = items.filter((item: GarmentItem) => item.status === 'catalog_only').length;
    const prepared = items.filter((item: GarmentItem) => !!item.cacheKey).length;
    const failedCount = items.length - prepared - saved;
    const firstFailure = items.find((item: {error?: string}) => item.error);
    const result = `${prepared} sent for review. ${saved} saved to the catalog only. ${failedCount} failed.`;
    setBulkGarmentStatus(result + (saved ? ' ' + catalogOnlyMessage : '') +
      (firstFailure ? ' ' + getApiErrorMessage(firstFailure, 'Check each photo and selected product type.') : ''));
    setToast(result, failedCount ? 'error' : 'success');
    setBulkGarmentFiles([]);
    await Promise.all([refreshUsage(), refreshGarments(), refreshCatalog()]);
  };

  const handleConfirmMatch = async (garmentId: string) => {
    const productId = selectedProducts[garmentId];
    if (!apiKey || !productId) {
      setMatchStatusMessage('Choose a discovered product before confirming the mapping.');
      return;
    }

    setActiveMatchGarmentId(garmentId);
    setMatchStatusMessage('Saving confirmed mapping...');

    try {
      const res = await fetch(dashboardApiPath(`sdk/matches/${encodeURIComponent(garmentId)}/confirm`), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ productId })
    });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = getApiErrorMessage(data, 'Unable to confirm the mapping.');
        setMatchStatusMessage(message);
        setToast(message, 'error');
        return;
      }

      setMatchStatusMessage('Confirmed mapping saved.');
      setToast('Confirmed mapping saved.');
      await Promise.all([refreshUsage(), refreshGarments(), refreshCatalog()]);
    } catch {
      setMatchStatusMessage('Unable to confirm the mapping.');
      setToast('Unable to confirm the mapping.', 'error');
    } finally {
      setActiveMatchGarmentId('');
    }
  };

  const handleClearConfirmedMatch = async (garmentId: string) => {
    if (!apiKey) return;

    setActiveMatchGarmentId(garmentId);
    setMatchStatusMessage('Clearing confirmed mapping...');

    try {
      const res = await fetch(dashboardApiPath(`sdk/matches/${encodeURIComponent(garmentId)}/confirm`), {
        method: 'DELETE'
    });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = getApiErrorMessage(data, 'Unable to clear the mapping.');
        setMatchStatusMessage(message);
        setToast(message, 'error');
        return;
      }

      setMatchStatusMessage('Confirmed mapping cleared. DrapixAI recalculated the suggestion.');
      setToast('Confirmed mapping cleared.');
      await Promise.all([refreshUsage(), refreshGarments(), refreshCatalog()]);
    } catch {
      setMatchStatusMessage('Unable to clear the mapping.');
      setToast('Unable to clear the mapping.', 'error');
    } finally {
      setActiveMatchGarmentId('');
    }
  };

  if (loadError) return <LoadFailure title="Workspace data is unavailable" message={loadError} />;
  if (isBootstrapping || !usage) {
    return <Loading />;
  }

  const hasDomain = Boolean(usage.domain && usage.domain !== '*');
  const matchableProducts = catalogProducts.filter(canMatchProduct);
  const hasVerifiedStore = Boolean(usage.storeVerified);
  const hasCatalogSynced = (usage.discoveredProductCount || 0) > 0;
  const familyOptions = Object.entries(garmentFamilies).map(([key, name]) => <option key={key} value={key}>{name}</option>);
  const categoryOptions = (type: GarmentFamily) => <>
    {type === 'upper' && <option value="">Auto-detect from file name</option>}
    {uploadCategories(type).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </>;
  const hasGarments = (usage.uploadedGarmentCount || garments.length) > 0;
  const hasCacheReady = (usage.cacheReadyGarmentCount || 0) > 0 || garments.some((g) => Boolean(g.cacheKey) && g.status === 'ready');
  const hasSuggestedMatches = (usage.suggestedMatchCount || 0) > 0;
  const hasConfirmedMappings = (usage.confirmedMatchCount || 0) > 0;
  const setup = getMerchantSetup(usage, garments);
  const hasSdkPreviewResult = setup.previewed;
  const readyForPreview = setup.ready.length > 0 && setup.hasAllowance;
  const readyForGoLive = setup.canInstall;
  const metered = usage.planType === 'api_metered';
  const isQuotaExhausted = !metered && usage.quotaRemaining <= 0;
  const isQuotaLow = !metered && !isQuotaExhausted && usage.quotaRemaining <= Math.max(50, Math.ceil(usage.quota * 0.1));

  const nextBestAction = isQuotaExhausted
    ? 'Your plan has reached its try-on limit. Upgrade volume or contact sales before continuing previews or storefront rollout.'
    : !hasGarments
      ? 'Start with a clear photo of one garment. Use guided setup for a single product.'
      : !hasCatalogSynced
        ? 'Import your product list so each photo can be matched to a store ID.'
        : !hasCacheReady
          ? 'Check the status beside each photo. Catalog-only items cannot be previewed. Use an approved top for your first preview.'
          : !hasConfirmedMappings
            ? 'Check the product ID for each prepared photo. Confirm a bulk match or check your guided setup.'
            : !hasSdkPreviewResult
              ? 'Try a confirmed top privately and check the result.'
              : !hasVerifiedStore
                ? 'Save and verify your store before installation.'
                : 'Install only after reviewing your preview and confirming the product matches.';

  const onboardingSteps = [
    {
      title: '1. Garment upload and validation',
      summary: 'Upload a clear photo of each garment on its own so DrapixAI can check it before matching it to a product.',
      done: hasGarments,
      actionLabel: 'Upload Garments',
      actionHref: '#garment-onboarding',
    },
    {
      title: '2. Catalog discovery',
      summary: 'Import a CSV with your store product IDs or use guided setup for a single SKU.',
      done: hasCatalogSynced,
      actionLabel: 'Import products',
      actionHref: '#catalog-import',
    },
    {
      title: '3. Suggested matches',
      summary: 'Check the suggested SKU, color and style for each approved bulk photo.',
      done: hasSuggestedMatches,
      actionLabel: 'Review Flow',
      actionHref: '#product-matches',
    },
    {
      title: '4. Check matches',
      summary: 'Confirm bulk matches here. Guided setup can match the one SKU you chose after its photo is approved.',
      done: hasConfirmedMappings,
      actionLabel: 'See Confirmation Path',
      actionHref: '#product-matches',
    },
    {
      title: '5. SDK uses confirmed mappings',
      summary: 'Check a private preview and wait for approval before showing the button to shoppers.',
      done: readyForGoLive,
      actionLabel: readyForGoLive ? 'Open SDK Install' : 'Preview First',
      actionHref: readyForGoLive ? '/sdk-install' : '#plugin-demo',
    },
  ];
  const completedOnboardingSteps = onboardingSteps.filter((step) => step.done).length;
  const onboardingProgress = Math.round((completedOnboardingSteps / onboardingSteps.length) * 100);
  const currentOnboardingStep = onboardingSteps.find((step) => !step.done) || onboardingSteps[onboardingSteps.length - 1];
  const brandLaunchChecklist = [
    {
      label: 'Upload garment assets',
      done: hasGarments,
      detail: `${usage.uploadedGarmentCount || garments.length || 0} garment asset(s) uploaded`,
      href: '#garment-onboarding',
    },
    {
      label: 'Cache ready',
      done: hasCacheReady,
      detail: `${usage.cacheReadyGarmentCount || garments.filter((g) => Boolean(g.cacheKey) && g.status === 'ready').length || 0} ready cached asset(s)`,
      href: '#garment-onboarding',
    },
    {
      label: 'Sync product catalog',
      done: hasCatalogSynced,
      detail: `${usage.discoveredProductCount || 0} product(s) discovered`,
      href: '#catalog-import',
    },
    {
      label: 'Confirm mappings',
      done: hasConfirmedMappings,
      detail: `${usage.confirmedMatchCount || 0} confirmed product mapping(s)`,
      href: '#product-matches',
    },
    {
      label: 'Test SDK preview',
      done: hasSdkPreviewResult,
      detail: hasSdkPreviewResult ? 'A preview completed for a matched product' : 'Run one internal preview before live install',
      href: '#plugin-demo',
    },
    {
      label: 'Check product approval',
      done: setup.reviewed,
      detail: setup.reviewed ? 'Your product and photo have an approved, warning-free preview.' : 'Check the review status for the product you previewed.',
      href: '/onboarding',
    },
    {
      label: 'Install live SDK',
      done: readyForGoLive,
      detail: readyForGoLive ? 'Ready for controlled storefront rollout' : 'Wait until cache, mappings, preview, approval, and warning-free examples are complete',
      href: '/sdk-install',
    },
  ];
  const completedLaunchChecklist = brandLaunchChecklist.filter((item) => item.done).length;

  return (
    <div className={pageClass}>
      <WorkspaceHeader active="dashboard" onLogout={handleLogout} />

      <main id="main-content" tabIndex={-1} className="mx-auto max-w-[1440px] px-5 py-10 sm:px-8 lg:px-12">
        <FeedbackMessage feedback={feedback} onDismiss={dismiss} />
        <div className="mb-8">
          <p className={`mb-3 text-xs font-bold uppercase ${themePreference === 'light' ? 'text-[#31725b]' : 'text-[#7fb29a]'}`}>Onboarding workspace</p>
          <h1 className="mb-3 max-w-4xl font-serif text-4xl leading-tight">Your store dashboard</h1>
          <p className={`max-w-3xl text-base ${mutedTextClass}`}>
            {metered ? 'Check successful API requests and your monthly bill.' : isQuotaExhausted ? 'No previews remain in this period. Review your plan to see when your allowance renews.' : currentOnboardingStep.done ? 'Your setup checklist is complete. Check each product before publishing.' : currentOnboardingStep.summary}
          </p>
          <nav aria-label="Workspace shortcuts" className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link prefetch={false} href="/onboarding" className={`inline-flex min-h-11 items-center gap-2 ${actionClass}`}>Use step-by-step setup <ArrowRight className="h-4 w-4" /></Link>
            <Link prefetch={false} href={metered ? '/subscription#metered-api' : '/subscription'} className="inline-flex min-h-11 items-center font-semibold underline">Usage and billing</Link>
            <Link prefetch={false} href="/settings#two-factor" className="inline-flex min-h-11 items-center font-semibold underline">Secure my account</Link>
          </nav>
        </div>

        {isQuotaExhausted ? (
          <div className={`p-5 mb-8 border rounded-md ${themePreference === 'light' ? 'border-rose-200 bg-rose-50' : 'border-rose-400/30 bg-rose-500/10'}`}>
            <p className={`text-xs font-bold uppercase ${themePreference === 'light' ? 'text-rose-700' : 'text-rose-200'}`}>Plan limit reached</p>
            <p className={`text-sm mt-3 leading-7 ${themePreference === 'light' ? 'text-rose-900' : 'text-rose-100'}`}>
              Your plan includes {usage.quota} try-ons this period. There are no automatic overage charges.
            </p>
            <div className="flex flex-wrap gap-3 mt-4">
              <Link prefetch={false} href="/subscription" className={`inline-flex items-center gap-2 ${actionClass}`}>
                <ExternalLink className="w-4 h-4" />
                Review plan
              </Link>
              <Link href="/pricing" className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 transition-colors ${themePreference === 'light' ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-rose-500 text-white hover:bg-rose-400'}`}>
                Compare plans
              </Link>
              <a href="mailto:support@drapixai.com?subject=DrapixAI%20Quota%20Upgrade" className={`inline-flex items-center gap-2 ${actionClass}`}>
                Contact sales
              </a>
            </div>
          </div>
        ) : usage.planType === 'trial' ? (
          <div className={`mb-8 border p-4 ${themePreference === 'light' ? 'border-[#9bb6a8] bg-[#e8f0eb]' : 'border-[#40624f] bg-[#1b2a20]'}`}>
            <p className={`text-sm ${themePreference === 'light' ? 'text-[#183f32]' : 'text-[#cbe0d1]'}`}>
              Trial active: {usage.trialDaysLeft} day(s) left. You have {usage.quotaRemaining} try-ons remaining to validate product quality, onboarding, and storefront flow before scaling usage.
            </p>
            {usage.selectedPlanName ? (
              <p className={`mt-2 text-xs ${themePreference === 'light' ? 'text-[#3f6552]' : 'text-[#9fc2ad]'}`}>
                Selected paid plan after trial: {usage.selectedPlanName}
              </p>
            ) : null}
          </div>
        ) : isQuotaLow ? (
          <div className={`p-4 mb-8 border rounded-md ${themePreference === 'light' ? 'border-amber-200 bg-amber-50' : 'border-amber-400/30 bg-amber-500/10'}`}>
            <p className={`text-sm ${themePreference === 'light' ? 'text-amber-900' : 'text-amber-100'}`}>
              You have {usage.quotaRemaining} try-ons left this period. At the limit, try-ons pause without an automatic charge. Check your subscription for the next renewal date.
            </p>
          </div>
        ) : null}

        <section className={`${cardClass} mb-8`}>
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-5">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <CheckCircle2 className="w-6 h-6 text-[#31725b]" />
                <h2 className="text-xl font-bold">Brand launch checklist</h2>
              </div>
              <p className={`text-sm ${mutedTextClass}`}>
                Review outstanding items before enabling try-on for shoppers.
              </p>
            </div>
            <div className={`${panelClass} min-w-[180px]`}>
              <p className={`text-sm ${mutedTextClass}`}>Launch readiness</p>
              <p className={`text-2xl font-bold ${strongTextClass}`}>{completedLaunchChecklist} / {brandLaunchChecklist.length}</p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {brandLaunchChecklist.map((item) => (
              <Link prefetch={false} key={item.label} href={item.href} className={`${panelClass} block transition-transform hover:-translate-y-0.5`}>
                <div className="flex items-start gap-3">
                  <CheckCircle2 className={`w-5 h-5 mt-0.5 ${item.done ? 'text-emerald-400' : 'text-gray-600'}`} />
                  <div>
                    <p className={`text-sm font-semibold ${item.done ? strongTextClass : mutedTextClass}`}>{item.label}</p>
                    <p className={`text-xs mt-1 ${mutedTextClass}`}>{item.detail}</p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mt-5">
            <div className={panelClass}>
              <p className={`text-xs font-bold uppercase ${mutedTextClass}`}>Avg quality</p>
              <p className={`text-xl font-bold mt-2 ${strongTextClass}`}>{typeof usage.averageQualityScore === 'number' ? usage.averageQualityScore.toFixed(2) : 'n/a'}</p>
            </div>
            <div className={panelClass}>
              <p className={`text-xs font-bold uppercase ${mutedTextClass}`}>Avg latency</p>
              <p className={`text-xl font-bold mt-2 ${strongTextClass}`}>{typeof usage.averageLatencyMs === 'number' ? `${(usage.averageLatencyMs / 1000).toFixed(1)}s` : 'n/a'}</p>
            </div>
            <div className={panelClass}>
              <p className={`text-xs font-bold uppercase ${mutedTextClass}`}>Warning-free</p>
              <p className={`text-xl font-bold mt-2 ${strongTextClass}`}>{usage.warningFreeTryOnCount || 0}</p>
            </div>
            <div className={panelClass}>
              <p className={`text-xs font-bold uppercase ${mutedTextClass}`}>Excellent</p>
              <p className={`text-xl font-bold mt-2 ${strongTextClass}`}>{usage.excellentTryOnCount || 0}</p>
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_0.8fr] gap-6 mb-8">
          <section className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <Sparkles className="w-6 h-6 text-[#31725b]" />
              <h2 className="text-xl font-bold">Brand onboarding wizard</h2>
            </div>
            <p className={`text-sm mb-5 ${mutedTextClass}`}>
              Ignore full rollout for a moment. The fastest path is: save your store, add a few products, upload clean garment assets, then preview internally.
            </p>
            <div className={`${panelClass} mb-5`}>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div>
                  <p className={`text-sm ${mutedTextClass}`}>Progress</p>
                  <p className={`text-lg font-semibold ${strongTextClass}`}>{completedOnboardingSteps} of {onboardingSteps.length} launch steps complete</p>
                </div>
                <Link prefetch={false} href={currentOnboardingStep.actionHref} className={`inline-flex items-center gap-2 ${actionClass}`}>
                  {currentOnboardingStep.actionLabel}
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
              <div className={`h-2 rounded-full overflow-hidden ${themePreference === 'light' ? 'bg-slate-200' : 'bg-white/10'}`}>
                <progress
                  className="onboarding-progress h-full w-full"
                  value={onboardingProgress}
                  max={100}
                  aria-label="Onboarding progress"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {onboardingSteps.map((step) => (
                <div key={step.title} className={panelClass}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className={`font-semibold ${strongTextClass}`}>{step.title}</p>
                      <p className={`text-sm mt-2 ${mutedTextClass}`}>{step.summary}</p>
                    </div>
                    <CheckCircle2 className={`w-5 h-5 shrink-0 ${step.done ? 'text-emerald-400' : 'text-slate-400'}`} />
                  </div>
                  <Link prefetch={false} href={step.actionHref} className={`mt-4 inline-flex items-center gap-2 text-sm ${themePreference === 'light' ? 'text-[#246048] hover:text-[#183f32]' : 'text-[#8fc4a8] hover:text-[#b4d8c3]'}`}>
                    {step.actionLabel}
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              ))}
            </div>
          </section>

          <section className={cardClass}>
            <div className="flex items-center gap-3 mb-4">
              <Wand2 className="w-6 h-6 text-emerald-400" />
              <h2 className="text-xl font-bold">What should you do next?</h2>
            </div>
            <div className={panelClass}>
              <p className={`text-sm ${mutedTextClass}`}>Recommended next action</p>
              <p className={`text-lg font-semibold mt-2 ${strongTextClass}`}>{nextBestAction}</p>
            </div>
            <div className="grid grid-cols-1 gap-3 mt-4">
              <div className={panelClass}>
                <p className={`text-sm ${mutedTextClass}`}>Current setup status</p>
                <p className={`text-2xl font-bold mt-1 ${strongTextClass}`}>{readyForGoLive ? 'Launch path ready' : readyForPreview ? 'Ready for internal preview' : 'Still in setup'}</p>
                <p className={`text-sm mt-3 ${mutedTextClass}`}>
                  {hasVerifiedStore
                    ? 'Your store is verified.'
                    : hasDomain
                      ? 'Your store URL is saved, but verification is still pending.'
                      : 'You have not saved a store URL yet.'}
                </p>
              </div>
              <div className={panelClass}>
                <p className={`text-sm ${mutedTextClass}`}>Workspace owner</p>
                <p className={`text-lg font-semibold mt-1 ${strongTextClass}`}>{usage.companyName || usage.email?.split('@')[0] || 'Account owner'}</p>
                <p className={`text-xs mt-2 break-all ${mutedTextClass}`}>{usage.email || 'Not available'}</p>
                <div className="mt-4"><CustomerId value={usage.customerId} /></div>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 mt-4">
              <Link prefetch={false} href="/settings" className={`inline-flex items-center gap-2 ${actionClass}`}>
                <Store className="w-4 h-4" />
                Store Settings
              </Link>
              <Link href="/help" className={`inline-flex items-center gap-2 ${actionClass}`}>
                <ExternalLink className="w-4 h-4" />
                Full Help
              </Link>
            </div>
          </section>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1.1fr_0.9fr] gap-6 mb-8">
          <div className={subtleCardClass}>
            <div className="flex items-center gap-3 mb-4">
              <CheckCircle2 className="w-6 h-6 text-[#31725b]" />
              <h2 className="text-xl font-bold">What success looks like</h2>
            </div>
            <p className={`text-sm mb-4 ${mutedTextClass}`}>
              Keep the early goal simple: get one believable internal preview first. Full storefront setup should happen only after this checklist feels solid.
            </p>
            <div className="space-y-3">
              {[
                { label: 'Garments uploaded', done: hasGarments },
                { label: 'Preprocessing complete', done: garments.some((g) => g.status !== 'missing') },
                { label: 'Try-on cache ready', done: hasCacheReady },
                { label: 'Catalog discovery connected', done: hasCatalogSynced },
                { label: 'Suggested matches available', done: hasSuggestedMatches },
                { label: 'Confirmed pairings ready', done: hasConfirmedMappings },
                { label: 'Internal preview trusted', done: readyForPreview },
                { label: 'Safe to install live mappings', done: readyForGoLive },
              ].map((item) => (
                <div key={item.label} className={`flex items-center gap-3 px-4 py-3 ${panelClass}`}>
                  <CheckCircle2 className={`w-5 h-5 ${item.done ? 'text-emerald-400' : 'text-gray-600'}`} />
                  <span className={item.done ? strongTextClass : mutedTextClass}>{item.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className={subtleCardClass}>
            <div className="flex items-center gap-3 mb-4">
              <Store className={`w-6 h-6 ${usage.storeConnected ? 'text-emerald-400' : 'text-amber-300'}`} />
              <h2 className="text-xl font-bold">Go live later, not first</h2>
            </div>
            <div className={panelClass}>
              <p className={`text-sm ${mutedTextClass}`}>What belongs in this stage</p>
              <p className={`text-2xl font-bold mt-1 ${strongTextClass}`}>Preview first. Install second.</p>
              <p className={`text-sm mt-3 ${mutedTextClass}`}>
                Save your store URL now if you want, but keep domain verification, API key sharing, and storefront installation for after your internal try-on preview looks believable.
              </p>
              {usage.catalogLastSyncStatus ? (
                <p className={`text-xs mt-3 ${mutedTextClass}`}>
                  Catalog sync: {usage.catalogLastSyncStatus}
                  {usage.catalogLastSyncedAt ? ` | ${new Date(usage.catalogLastSyncedAt).toLocaleString()}` : ''}
                </p>
              ) : null}
            </div>
            <div className={`${panelClass} mt-4`}>
              <p className={`text-sm ${mutedTextClass}`}>Current rollout state</p>
              <p className={`text-lg font-semibold mt-1 ${strongTextClass}`}>
                {usage.storeConnected ? 'Store verified and ready when you are' : usage.domain && usage.domain !== '*' ? 'Store URL saved. Verify ownership before checkout' : 'No live store setup yet'}
              </p>
              <p className={`text-sm mt-3 ${mutedTextClass}`}>
                {usage.domain && usage.domain !== '*'
                  ? usage.domain
                  : 'That is okay. You can still finish product prep and internal testing before connecting a live storefront.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 mt-4">
              <Link prefetch={false} href="/settings" className={`inline-flex items-center gap-2 ${actionClass}`}>
                <Store className="w-4 h-4" />
                Store Settings
              </Link>
              <Link href="/help" className={`inline-flex items-center gap-2 ${actionClass}`}>
                <ExternalLink className="w-4 h-4" />
                Full Help
              </Link>
              <Link prefetch={false} href="/subscription" className={`inline-flex items-center gap-2 ${actionClass}`}>
                <ExternalLink className="w-4 h-4" />
                Plans
              </Link>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <div className={subtleCardClass}>
            <p className={`text-sm ${mutedTextClass}`}>Plan</p>
            <p className={`text-2xl font-bold capitalize ${strongTextClass}`}>{usage.planName || usage.planType}</p>
            {usage.planType === 'trial' && usage.selectedPlanName ? (
              <p className={`text-xs mt-2 ${mutedTextClass}`}>Trial is currently linked to {usage.selectedPlanName}.</p>
            ) : null}
          </div>
          <div className={subtleCardClass}>
            <p className={`text-sm ${mutedTextClass}`}>Renders Used</p>
            <p className={`text-2xl font-bold ${strongTextClass}`}>
              {usage.rendersUsed} {!metered && <span className={`text-sm ${mutedTextClass}`}>/ {usage.quota}</span>}
            </p>
          </div>
          <div className={subtleCardClass}>
            {metered ? <Link prefetch={false} className="underline" href="/subscription#metered-api">View monthly API usage and bills</Link> : <>
            <p className={`text-sm ${mutedTextClass}`}>Quota Remaining</p>
            <p className={`text-2xl font-bold ${isQuotaExhausted ? (themePreference === 'light' ? 'text-rose-700' : 'text-rose-300') : strongTextClass}`}>{usage.quotaRemaining}</p>
            {!!usage.purchasedCredits && <p className="mt-2 text-sm">
              Includes {usage.purchasedCredits} purchased credits. One Standard delivery uses one credit.
              {usage.nextCreditExpiry && ' Next expiry on ' + new Date(usage.nextCreditExpiry).toLocaleDateString() + '.'}
              {' '}The earliest expiry is used first.
            </p>}
            {(usage.quotaReserved || 0) > 0 && <p className={`mt-2 text-xs ${mutedTextClass}`}>{usage.quotaReserved} try-on(s) are in progress or awaiting confirmation. They are not yet counted as completed usage. Contact support if they remain pending.</p>}
            <p className={`text-xs mt-2 ${isQuotaExhausted ? (themePreference === 'light' ? 'text-rose-700' : 'text-rose-300') : isQuotaLow ? (themePreference === 'light' ? 'text-amber-700' : 'text-amber-300') : mutedTextClass}`}>
              {isQuotaExhausted ? 'Upgrade required before more try-ons can run' : isQuotaLow ? 'Plan is close to its limit' : 'Current period remaining'}
            </p></>}
          </div>
          <div className={subtleCardClass}>
            {metered ? <><p>Monthly billing date</p><strong>1st · India time</strong></> : <>
            <p className={`text-sm ${mutedTextClass}`}>{usage.planType === 'trial' ? 'Trial Days Left' : 'Days Until Renewal'}</p>
            <p className={`text-2xl font-bold ${strongTextClass}`}>
              {usage.planType === 'trial'
                ? usage.trialDaysLeft
                : usage.subscriptionCurrentPeriodEndsAt
                  ? Math.max(
                      0,
                      Math.ceil(
                        (new Date(usage.subscriptionCurrentPeriodEndsAt).getTime() - Date.now()) /
                          (1000 * 60 * 60 * 24)
                      )
                    )
                  : '--'}
            </p></>}
          </div>
        </div>

        <div id="storefront-key-controls" className={`${cardClass} mb-8`}>
          <h2 className="text-xl font-bold mb-2">Technical install details</h2>
          <p className={`mb-4 ${mutedTextClass}`}>{storefrontKeyExists ? 'Your store has an active server key.' : 'Create a server key to connect your store.'}</p>
          <Link prefetch={false} href="/settings#server-key" className={actionClass}>Manage server key</Link>
        </div>

        <div className={`${cardClass} mb-8`}>
          <h2 className="text-xl font-bold mb-2">Live storefront domain</h2>
          <p className={`mb-4 ${mutedTextClass}`}>This matters only when you are close to launch. If you are still testing image quality and product prep, you can leave live domain work inside Settings for later.</p>
          <div className="flex gap-4">
            <div>
              <p>{usage.domain || 'No store domain saved yet.'}</p>
              <Link prefetch={false} href="/settings#store-basics" className="inline-flex min-h-11 items-center font-semibold underline">Edit and verify store domain in Settings</Link>
            </div>
          </div>
        </div>

        <div className={`${cardClass} mb-8`}>
          <h2 className="text-xl font-bold mb-4">Daily Try-On Traffic</h2>
          <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
            {(usage.dailyUsage || []).slice(-7).map((d) => (
              <div key={d.date} className={`${panelClass} text-center`}>
                <p className={`text-xs ${mutedTextClass}`}>{d.date.slice(5)}</p>
                <p className={`text-2xl font-bold ${strongTextClass}`}>{d.count}</p>
              </div>
            ))}
          </div>
        </div>

        <div className={`${cardClass} mb-8`}>
          <div className="flex items-center gap-3 mb-4">
            <UploadCloud className="w-6 h-6 text-[#31725b]" />
            <h2 className="text-xl font-bold">Recent Try-On Activity</h2>
          </div>
          {!usage.recentRenders || usage.recentRenders.length === 0 ? (
            <p className={`text-sm ${mutedTextClass}`}>No try-on history yet. Once your store is connected and requests run, recent jobs will appear here.</p>
          ) : (
            <div className="space-y-3">
              {usage.recentRenders.map((render) => (
                <div key={render.id} className={`flex flex-col md:flex-row md:items-center md:justify-between gap-3 ${panelClass}`}>
                  <div>
                    <p className={`text-sm font-medium ${strongTextClass}`}>Job #{render.id}{render.productId ? ` - ${render.productId}` : ''}</p>
                    <p className={`text-xs mt-1 ${mutedTextClass}`}>{new Date(render.createdAt).toLocaleString()}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`text-xs px-2 py-1 rounded-full border ${
                        render.status === 'complete'
                          ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-100'
                          : render.status === 'failed'
                            ? 'border-rose-400/30 bg-rose-400/10 text-rose-100'
                            : 'border-white/10 bg-white/5 text-gray-300'
                      }`}
                    >
                      {render.status}
                    </span>
                    {render.outputUrl ? (
                      <Link prefetch={false} href={dashboardApiPath(`sdk/result/${render.id}`)} className="text-sm text-[#8fc4a8] hover:text-[#b4d8c3]">
                        Open result
                      </Link>
                    ) : null}
                    {render.error ? <span className="text-xs text-rose-200">{render.error}</span> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div id="garment-onboarding" className={`${cardClass} mb-8`}>
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-bold">Product and garment prep</h2>
            {garments.some((g) => g.status === 'missing') ? (
              <span className="text-xs px-2 py-1 rounded-full bg-red-500/20 border border-red-500/30 text-red-200">
                Missing: {garments.filter((g) => g.status === 'missing').length}
              </span>
            ) : null}
          </div>
          <ShopifySetupSteps page="dashboard" />
          <p className={`mb-4 ${mutedTextClass}`}>
            {garmentSummary} For one SKU, <Link href="/onboarding" className="font-semibold underline">use guided setup</Link> to match the photo automatically after approval.
          </p>
          <div id="mapping-flow" className={`mb-6 ${panelClass}`}>
            <p className={`text-sm font-medium mb-3 ${strongTextClass}`}>From product photo to storefront</p>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 text-sm">
              {[
                {
                  title: '1. Upload a photo',
                  body: 'Use a photo of one garment. We keep the original so we can prepare it again if needed.',
                },
                {
                  title: '2. Check the image',
                  body: 'DrapixAI checks the photo and removes the background when needed.',
                },
                {
                  title: '3. Match the product',
                  body: 'Once the photo is ready, check the product name, style and color before confirming the match.',
                },
                {
                  title: '4. Review the result',
                  body: 'Run a private preview. Products need approval before shoppers can try them on.',
                },
                {
                  title: '5. Keep photos current',
                  body: 'If you change the product photo, check its status and confirm the match again before using it in your store.',
                },
              ].map((item) => (
                <div key={item.title} className={`rounded-md border p-4 ${themePreference === 'light' ? 'border-sky-100 bg-white/80' : 'border-white/10 bg-black/20'}`}>
                  <p className={`font-medium mb-2 ${strongTextClass}`}>{item.title}</p>
                  <p className={mutedTextClass}>{item.body}</p>
                </div>
              ))}
            </div>
          </div>
          <div className={`mb-6 ${panelClass}`}>
            <p className={`text-sm font-medium mb-3 ${strongTextClass}`}>Garment photo requirements</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div>
                <p className={`mb-2 font-medium ${strongTextClass}`}>Use these</p>
                <ul className={`space-y-2 ${mutedTextClass}`}>
                  <li>Garment-only product image</li>
                  <li>Plain, white, or transparent background</li>
                  <li>One centered garment per file, with every edge visible</li>
                  <li>Sharp image, at least 512x512</li>
                  <li>A full front view, from the neckline or waistband to the hem, with sleeves and legs in frame</li>
                </ul>
              </div>
              <div>
                <p className={`mb-2 font-medium ${strongTextClass}`}>Do not upload these</p>
                <ul className={`space-y-2 ${mutedTextClass}`}>
                  <li className="font-semibold">{unsupportedGarmentNotice}</li>
                  <li>Photos with a person wearing the garment</li>
                  <li>Visible face, arms, hands, legs, or torso in the garment file</li>
                  <li>Images with a cropped hem or another garment in the frame</li>
                  <li>Busy lifestyle shots, mannequins, or multi-product layouts</li>
                  <li>Dark, blurry, or heavily shadowed catalog images</li>
                </ul>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
            <div className={panelClass}>
              <p className={`text-sm font-medium mb-2 ${strongTextClass}`}>1. Garment upload and validation</p>
              <p className={`text-sm mb-3 ${mutedTextClass}`}>
                Choose one family and product type per batch. Upload up to 20 photos. After review, check and confirm each match yourself.
              </p>
              <input aria-label="Garment photos for bulk upload"
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => setBulkGarmentFiles(Array.from(e.target.files || []))}
                className={`p-2 text-sm ${mutedTextClass}`}
              />
              <select
                aria-label="Bulk garment type" value={bulkGarmentType}
                onChange={e => {
                  const family = e.target.value as GarmentFamily;
                  setBulkGarmentType(family);
                  setBulkCategory(family === 'upper' ? '' : uploadCategories(family)[0].value);
                }}
                className={`${inputClass} mt-3 w-full`}
              >
                {familyOptions}
              </select>
              <select aria-label="Bulk garment category" className={`${inputClass} mt-3 w-full`} value={bulkCategory} onChange={e => setBulkCategory(e.target.value)}>
                {categoryOptions(bulkGarmentType)}
              </select>
              {bulkGarmentFiles.length ? (
                <p className={`text-xs mt-2 ${mutedTextClass}`}>
                  Selected files: {bulkGarmentFiles.slice(0, 4).map((file) => file.name).join(', ')}
                  {bulkGarmentFiles.length > 4 ? ` +${bulkGarmentFiles.length - 4} more` : ''}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-3 mt-3">
                <button onClick={handleBulkGarmentUpload} className={actionClass}>
                  Validate and Upload Garments
                </button>
              </div>
              {bulkGarmentStatus ? <p className={`text-xs mt-3 ${mutedTextClass}`}>{bulkGarmentStatus}</p> : null}
            </div>

            <div className={panelClass}>
              <p className={`text-sm font-medium mb-2 ${strongTextClass}`} id="catalog-import">2. Import your catalog</p>
              <p className={`text-sm mb-3 ${mutedTextClass}`}>
                Upload a CSV with <span className="font-mono">productId</span> and optional <span className="font-mono">productName</span>, <span className="font-mono">category</span>, or <span className="font-mono">garmentType</span>. Use upper, lower or one-piece for garmentType. Match each photo to a product in the same family.
              </p>
              <input aria-label="Catalog CSV file"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setCatalogCsvFile(e.target.files?.[0] || null)}
                className={`p-2 text-sm ${mutedTextClass}`}
              />
              <div className="flex flex-wrap gap-3 mt-3">
                <button onClick={handleCatalogSync} className={actionClass}>
                  Run Catalog Discovery
                </button>
                <button
                  onClick={() => {
                    const sample = [
                      'productId,productName,category,garmentType',
                      'shirt-001,Blue Oxford Shirt,Shirts,upper',
                      'hoodie-017,Black Hoodie,Hoodies,upper',
                      'jeans-002,Blue Jeans,jeans,lower',
                      'dress-003,Green Dress,dress,one-piece',
                    ].join('\n');
                    const blob = new Blob([sample], { type: 'text/csv' });
                    const url = URL.createObjectURL(blob);
                    const anchor = document.createElement('a');
                    anchor.href = url;
                    anchor.download = 'drapixai-catalog-template.csv';
                    anchor.click();
                    URL.revokeObjectURL(url);
                  }}
                  className={actionClass}
                >
                  Download Template
                </button>
              </div>
              {catalogSyncStatus ? <p className={`text-xs mt-3 ${mutedTextClass}`}>{catalogSyncStatus}</p> : null}
            </div>
          </div>
          <div className={`mb-6 ${panelClass}`}>
            <p className={`text-sm mb-3 ${mutedTextClass}`}>
              Choose the garment family, then the product type. Use one clear photo. You can match this photo to a product after approval.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4 text-sm">
              <div className={`rounded-md border p-4 ${themePreference === 'light' ? 'border-emerald-100 bg-emerald-50/70' : 'border-emerald-500/20 bg-emerald-500/10'}`}>
                <p className={`font-medium mb-2 ${strongTextClass}`}>Tops for review</p>
                <p className={mutedTextClass}>Recommended product types include {readyTops.join(', ')}.</p>
              </div>
              <div className={`rounded-md border p-4 ${themePreference === 'light' ? 'border-amber-100 bg-amber-50/70' : 'border-amber-500/20 bg-amber-500/10'}`}>
                <p className={`font-medium mb-2 ${strongTextClass}`}>Beta</p>
                <p className={mutedTextClass}>Short kurtis, hoodies, and sweatshirts are still supported, but they need cleaner assets and closer review.</p>
              </div>
              <div className={`rounded-md border p-4 ${themePreference === 'light' ? 'border-rose-100 bg-rose-50/70' : 'border-rose-500/20 bg-rose-500/10'}`}>
                <p className={`font-medium mb-2 ${strongTextClass}`}>Blocked</p>
                <p className={mutedTextClass}>{unsupportedGarmentNotice} Long kurtas are also excluded.</p>
              </div>
            </div>
            <div className="flex flex-col md:flex-row md:flex-wrap gap-3 [&>*]:max-w-full">
              <input
                type="text"
                aria-label="Garment asset label (optional)" value={garmentUploadId}
                onChange={(e) => setGarmentUploadId(e.target.value)}
                placeholder="asset label (optional)"
                className={inputClass}
              />
              <select aria-label="Garment type" value={garmentUploadType} className={inputClass}
                onChange={e => {
                  const family = e.target.value as GarmentFamily;
                  setGarmentUploadType(family);
                  setGarmentUploadCategory(family === 'upper' ? '' : uploadCategories(family)[0].value);
                }}>
                {familyOptions}
              </select>
              <select aria-label="Garment category" value={garmentUploadCategory}
                onChange={e => setGarmentUploadCategory(e.target.value)} className={inputClass}>
                {categoryOptions(garmentUploadType)}
              </select>
              <input aria-label="Garment photo"
                type="file"
                accept="image/*"
                onChange={(e) => setGarmentFile(e.target.files?.[0] || null)}
                className={`p-2 text-sm ${mutedTextClass}`}
              />
              <button
                onClick={() => void runAction(async () => {
                  if (!apiKey || !garmentFile) {
                    setGarmentStatus('Please provide a garment image.');
                    return;
                  }
                  setGarmentStatus('Uploading...');
                  const form = new FormData();
                  if (garmentUploadId.trim()) {
                    form.append('garment_id', garmentUploadId.trim());
                  }
                  if (garmentUploadCategory.trim()) {
                    form.append('category', garmentUploadCategory.trim());
                  }
                  form.append('garment_type', garmentUploadType);
                  form.append('cloth_image', garmentFile);
                  const res = await fetch(dashboardApiPath('sdk/garments'), {
                    method: 'POST',

                    body: form
    });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok) {
                    const message = getApiErrorMessage(data, 'Upload failed.');
                    setGarmentStatus(message);
                    setToast(message, 'error');
                    return;
                  }
                  const warningSuffix =
                    Array.isArray(data?.warnings) && data.warnings.length
                      ? ' Review the preparation warnings before using this garment in a preview.'
                      : '';
                  setGarmentStatus(
                    data?.status === 'catalog_only' ? catalogOnlyMessage : `Uploaded ${data?.displayName || data?.garmentId || 'garment'} as ${data?.category || garmentUploadCategory || garmentFamilies[garmentUploadType]} and refreshed suggestions.${warningSuffix}`
                  );
                  setToast('Garment uploaded successfully.');
                  setGarmentUploadId('');
                  setGarmentUploadCategory('');
                  setGarmentFile(null);
                  await Promise.all([refreshUsage(), refreshGarments(), refreshCatalog()]);
                })}
                disabled={actionBusy}
                className={actionClass}
              >
                Upload
              </button>
            </div>
            {garmentStatus ? <p className={`text-xs mt-2 ${mutedTextClass}`}>{garmentStatus}</p> : null}
          </div>
          {garments.length === 0 ? (
            <p className={`text-sm ${mutedTextClass}`} id="product-matches">No garments uploaded yet.</p>
          ) : (
            <>
              <div className={`mb-6 ${panelClass}`}>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <p className={`text-sm font-medium ${strongTextClass}`} id="product-matches">3. Check suggestions and 4. Confirm bulk matches</p>
                  <span className={`text-xs px-2 py-1 rounded-full ${themePreference === 'light' ? 'bg-sky-50 text-slate-900 border border-sky-100' : 'bg-white/10 text-gray-200 border border-white/10'}`}>
                    {catalogProducts.length
                      ? `${catalogProducts.length} discovered products loaded`
                      : 'Run catalog discovery to unlock suggestions'}
                  </span>
                </div>
                <p className={`text-sm ${mutedTextClass}`}>
                  Check each suggested SKU and color. Confirm bulk photos after approval. Catalog-only photos cannot be matched or previewed.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4 text-sm">
                  <div className={`rounded-md border p-4 ${themePreference === 'light' ? 'border-sky-100 bg-white/80' : 'border-white/10 bg-black/20'}`}>
                    <p className={`font-medium mb-2 ${strongTextClass}`}>Suggested matches</p>
                    <p className={mutedTextClass}>
                      {hasSuggestedMatches
                        ? `${usage.suggestedMatchCount || 0} garment${(usage.suggestedMatchCount || 0) === 1 ? '' : 's'} currently have a product suggestion.`
                        : 'Suggestions appear after at least one garment is validated and catalog discovery has run.'}
                    </p>
                  </div>
                  <div className={`rounded-md border p-4 ${themePreference === 'light' ? 'border-sky-100 bg-white/80' : 'border-white/10 bg-black/20'}`}>
                    <p className={`font-medium mb-2 ${strongTextClass}`}>Manual confirmation</p>
                    <p className={mutedTextClass}>
                      {hasConfirmedMappings
                        ? `${usage.confirmedMatchCount || 0} garment${(usage.confirmedMatchCount || 0) === 1 ? '' : 's'} are confirmed for storefront use.`
                        : 'A human still needs to approve the final pairings before the storefront depends on them.'}
                    </p>
                  </div>
                  <div className={`rounded-md border p-4 ${themePreference === 'light' ? 'border-sky-100 bg-white/80' : 'border-white/10 bg-black/20'}`}>
                    <p className={`font-medium mb-2 ${strongTextClass}`}>SDK live behavior</p>
                    <p className={mutedTextClass}>
                      {readyForGoLive
                        ? 'Your storefront can now resolve product IDs through confirmed garment mappings.'
                        : 'Keep the SDK in preview mode until at least one garment is confirmed.'}
                    </p>
                  </div>
                </div>
                {matchStatusMessage ? <p className={`text-xs mt-4 ${mutedTextClass}`}>{matchStatusMessage}</p> : null}
              </div>

              <nav aria-label="Garment pages" className="mb-4 flex flex-wrap items-center gap-3">
                <button className={actionClass} disabled={paging || garmentPage === 0} onClick={() => setGarmentPage(p => p - 1)}>Previous</button>
                <span>Page {garmentPage + 1}</span>
                <button className={actionClass} disabled={paging || ((garmentPage + 1) * 6 >= garments.length && !garmentCursor)} onClick={nextGarments}>Next</button>
                {catalogCursor && <button className={actionClass} disabled={paging} onClick={async () => {
                  setPaging(true);
                  try { await refreshCatalog(catalogCursor); }
                  catch (error) { setToast(userError(error, 'Could not load more products.'), 'error'); }
                  finally { setPaging(false); }
                }}>Load more product choices</button>}
              </nav>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {garments.slice(garmentPage * 6, (garmentPage + 1) * 6).map((g) => (
                  <div key={g.garmentId} className={panelClass}>
                    <div className="mb-3">
                      <img
                        loading="lazy" decoding="async"
                        src={dashboardApiPath(`sdk/garments/${encodeURIComponent(g.garmentId)}/thumbnail`)}
                        alt={g.garmentId}
                        className={`w-full h-40 object-contain rounded-md ${themePreference === 'light' ? 'bg-slate-50 border border-sky-100' : 'bg-white/5 border border-white/10'}`}
                        onError={(e) => {
                          e.currentTarget.hidden = true;
                        }}
                      />
                    </div>
                    <p className={`text-sm ${mutedTextClass}`}>Garment asset</p>
                    <p className={`text-base font-semibold ${strongTextClass}`}>{g.displayName || g.productName || humanizeGarmentId(g.garmentId)}</p>
                    <p className={`text-xs font-mono mt-1 ${mutedTextClass}`}>{g.garmentId}</p>
                    {g.category ? <p className={`text-xs mt-1 ${mutedTextClass}`}>Category: {g.category}</p> : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <span className={`text-xs px-2 py-1 rounded-full border ${themePreference === 'light' ? 'border-sky-100 bg-sky-50 text-slate-700' : 'border-white/10 bg-white/5 text-gray-300'}`}>
                        Garment uploaded
                      </span>
                      <span className={`text-xs px-2 py-1 rounded-full border ${g.status !== 'missing' ? (themePreference === 'light' ? 'border-emerald-100 bg-emerald-50 text-emerald-800' : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-200') : (themePreference === 'light' ? 'border-amber-100 bg-amber-50 text-amber-800' : 'border-amber-500/20 bg-amber-500/10 text-amber-200')}`}>
                        Preprocessing {g.status !== 'missing' ? 'complete' : 'pending'}
                      </span>
                      <span className={`text-xs px-2 py-1 rounded-full border ${g.cacheKey && g.status === 'ready' ? (themePreference === 'light' ? 'border-emerald-100 bg-emerald-50 text-emerald-800' : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-200') : (themePreference === 'light' ? 'border-amber-100 bg-amber-50 text-amber-800' : 'border-amber-500/20 bg-amber-500/10 text-amber-200')}`}>
                        {g.status === 'catalog_only' ? 'Preview unavailable' : g.cacheKey && g.status === 'ready' ? 'Preview ready' : 'Needs review'}
                      </span>
                      <span className={`text-xs px-2 py-1 rounded-full border ${g.status === 'rejected' ? (themePreference === 'light' ? 'border-rose-100 bg-rose-50 text-rose-800' : 'border-rose-500/20 bg-rose-500/10 text-rose-200') : g.status === 'ready' ? (themePreference === 'light' ? 'border-emerald-100 bg-emerald-50 text-emerald-800' : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-200') : (themePreference === 'light' ? 'border-amber-100 bg-amber-50 text-amber-800' : 'border-amber-500/20 bg-amber-500/10 text-amber-200')}`}>
                        {g.status === 'catalog_only' ? 'Catalog only' : g.status === 'rejected' ? 'Rejected' : g.status === 'ready' ? 'Approved' : 'Awaiting review'}
                      </span>
                    </div>
                    <p className={`text-xs mt-2 ${mutedTextClass}`}>Raw status: {g.status}</p>
                    {g.cacheKey ? <p className={`text-xs mt-1 font-mono ${mutedTextClass}`}>Cache: {g.cacheKey}</p> : null}
                    <p className={`text-xs mt-1 ${mutedTextClass}`}>Suggested product: {g.suggestedProductName || g.suggestedProductId || 'No confident suggestion yet'}</p>
                    <p className={`text-xs mt-1 ${mutedTextClass}`}>Confirmed product: {g.confirmedProductName || g.confirmedProductId || 'Not confirmed yet'}</p>
                    {g.matchConfidence ? (
                      <p className={`text-xs mt-1 ${mutedTextClass}`}>Match confidence: {Math.round(g.matchConfidence * 100)}%</p>
                    ) : null}
                    {g.matchReason ? <p className={`text-xs mt-2 ${mutedTextClass}`}>{g.matchReason}</p> : null}
                    <div className="mt-4 flex flex-col gap-3">
                      <CatalogProductSelect products={matchableProducts.filter(p => (p.garmentType ?? 'upper') === (g.garmentType ?? 'upper'))} value={selectedProducts[g.garmentId] || ''}
                        className={inputClass} onChange={productId =>
                          setSelectedProducts(current => ({ ...current, [g.garmentId]: productId }))} />
                      <div className="flex flex-wrap gap-3">
                        <button
                          onClick={() => handleConfirmMatch(g.garmentId)}
                          disabled={g.status !== 'ready' || !g.cacheKey || !matchableProducts.some(p => (p.garmentType ?? 'upper') === (g.garmentType ?? 'upper') && p.productId === selectedProducts[g.garmentId]) || activeMatchGarmentId === g.garmentId}
                          className={actionClass}
                        >
                          {activeMatchGarmentId === g.garmentId ? 'Saving...' : 'Confirm Mapping'}
                        </button>
                        {g.confirmedProductId ? (
                          <button
                            onClick={() => handleClearConfirmedMatch(g.garmentId)}
                            disabled={activeMatchGarmentId === g.garmentId}
                            className={actionClass}
                          >
                            Clear Confirmation
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <div id="plugin-demo" className={`${cardClass} mb-8`}>
          <h2 className="text-xl font-bold mb-4">Try-On Modal Preview</h2>
          <p className={`mb-4 ${mutedTextClass}`}>This is the milestone to aim for first: one believable internal preview before anything goes live on your store.</p>
          <div className={panelClass}>
            {previewProductId ? (
              <div data-preview-status={previewStatus} aria-live="polite">
                <div id="drapixai-dashboard-demo"></div>
                {previewStatus === 'loading' ? <p className={`mt-3 text-sm ${mutedTextClass}`}>Loading secure SDK preview...</p> : null}
                {previewStatus === 'ready' ? <p className={`mt-3 text-sm ${mutedTextClass}`}>Secure SDK preview ready.</p> : null}
                {previewStatus === 'error' ? (
                  <p role="alert" className="mt-3 text-sm text-rose-500">Preview unavailable: {previewError}</p>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col items-start gap-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className={`font-semibold ${strongTextClass}`}>Confirm a ready product mapping to unlock preview</p>
                  <p className={`mt-1 text-sm ${mutedTextClass}`}>DrapixAI uses a short-lived preview credential; permanent dashboard and storefront keys stay private.</p>
                </div>
                <button
                  type="button"
                  onClick={() => document.getElementById('garment-onboarding')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className={actionClass}
                >
                  Open product prep
                </button>
              </div>
            )}
          </div>
        </div>

        <div className={cardClass}>
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
            <h2 className="text-xl font-bold">Storefront Install Snippet</h2>
            <Link href="/help" className={`inline-flex items-center gap-2 ${actionClass}`}>
              <ExternalLink className="w-4 h-4" />
              Open Full Help
            </Link>
          </div>
          <p className={`mb-4 ${mutedTextClass}`}>
            This example uses approved tops. Embed the launcher on a single product page or attach it to eligible product cards across your storefront.
          </p>
          <pre tabIndex={0} role="region" aria-label="Storefront integration example" className={`p-4 rounded-lg overflow-x-auto text-sm ${themePreference === 'light' ? 'bg-slate-950 text-slate-100 border border-slate-800' : 'bg-white/5 border border-white/10'}`}>
{`<script src="${getSdkScriptUrl()}"></script>

<!-- Single product mode -->
<div id="drapixai-container"></div>
<script>
  DrapixAI.init({
    tokenProvider: async function (productId) {
      const response = await fetch('/api/drapixai-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }), credentials: 'same-origin', cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || !payload.token) throw new Error('TOKEN_UNAVAILABLE');
      return payload.token;
    },
    productId: 'your-product-id',
    containerId: 'drapixai-container',
    baseUrl: '${PUBLIC_API_BASE_URL}',
    garmentType: 'upper',
    quality: 'standard',
    timeoutMs: 20000,
    enableDownload: true
  });
</script>

<!-- Auto-attach mode -->
<div data-drapix-product-id="shirt-001">
  <div data-drapix-button-slot></div>
</div>
<script>
  DrapixAI.init({
    tokenProvider: async function (productId) {
      const response = await fetch('/api/drapixai-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId }), credentials: 'same-origin', cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok || !payload.token) throw new Error('TOKEN_UNAVAILABLE');
      return payload.token;
    },
    autoAttach: true,
    productSelector: '[data-drapix-product-id]',
    productIdAttribute: 'data-drapix-product-id',
    buttonTargetSelector: '[data-drapix-button-slot]',
    baseUrl: '${PUBLIC_API_BASE_URL}',
    garmentType: 'upper',
    quality: 'standard',
    timeoutMs: 20000,
    enableDownload: true
  });
</script>`}
          </pre>
        </div>
      </main>
    </div>
  );
}
