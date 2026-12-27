'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LoaderCircle, Store, TriangleAlert } from 'lucide-react';
import BrandLogo from '@/app/components/BrandLogo';
import ShopifySetupSteps from '@/app/components/ShopifySetupSteps';
import { claimShopifyStep } from '@/app/lib/shopify-setup';

type Props = { installation: string; token: string; error: string };
type ConnectState =
  | { step: 'checking' | 'linking' }
  | { step: 'confirm'; shopDomain: string }
  | { step: 'error'; code: string };

const connectionMessageFor = (code: string) => {
  switch (code) {
    case 'SHOPIFY_LINK_MISSING':
      return 'Open Shopify setup to start a new connection.';
    case 'SHOPIFY_AUTH_FAILED':
      return 'Shopify could not authorize the connection. Open Shopify setup and try again.';
    case 'SHOPIFY_LINK_EXPIRED':
      return 'This secure connection link has expired. Open Shopify setup to start again.';
    case 'SHOPIFY_LINK_INVALID':
      return 'This link is invalid for the current workspace. Open Shopify setup to start again.';
    case 'SHOPIFY_STORE_ALREADY_LINKED':
      return 'This store already belongs to another DrapixAI workspace. Contact support if you need to transfer it.';
    default:
      return 'We could not verify the connection. Open Shopify setup to check your store’s status and try again.';
  }
};

export default function ShopifyConnectClient({ installation, token, error }: Props) {
  const router = useRouter();
  const requests = useRef<AbortController | null>(null);
  const initialError = error || (!installation || !token ? 'SHOPIFY_LINK_MISSING' : '');
  const guide = !installation && !token && !error;
  const returnPath = `/shopify/connect?installation=${encodeURIComponent(installation)}&token=${encodeURIComponent(token)}`;
  const loginHref = `/auth/login?next=${encodeURIComponent(returnPath)}`;
  const [state, setState] = useState<ConnectState>(
    initialError ? { step: 'error', code: initialError } : { step: 'checking' },
  );

  useEffect(() => {
    if (initialError) return;
    const controller = new AbortController();
    const { signal } = controller;
    requests.current = controller;

    const preview = async () => {
      const response = await fetch('/api/dashboard/proxy/shopify/link-preview', {
        method: 'POST',
        mode: 'same-origin', referrerPolicy: 'origin', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ installationId: Number(installation), token }),
        signal,
      });
      if (signal.aborted) return;
      if (response.status === 401) {
        router.replace(loginHref);
        return;
      }
      const payload = await response.json();
      if (signal.aborted) return;
      if (!response.ok || typeof payload?.shopDomain !== 'string' || !payload.shopDomain) {
        setState({ step: 'error', code: payload?.error || 'SHOPIFY_LINK_FAILED' });
        return;
      }
      setState({ step: 'confirm', shopDomain: payload.shopDomain });
    };

    void preview().catch(() => {
      if (!signal.aborted) setState({ step: 'error', code: 'SHOPIFY_LINK_FAILED' });
    });
    return () => controller.abort();
  }, [initialError, installation, loginHref, router, token]);

  const confirmConnection = async () => {
    const signal = requests.current?.signal;
    if (state.step !== 'confirm' || !signal || signal.aborted) return;
    setState({ step: 'linking' });
    try {
      const response = await fetch('/api/dashboard/proxy/shopify/link', {
        method: 'POST',
        mode: 'same-origin', referrerPolicy: 'origin', redirect: 'error', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ installationId: Number(installation), token }),
        signal,
      });
      if (signal.aborted) return;
      if (response.status === 401) {
        router.replace(loginHref);
        return;
      }
      const payload = await response.json();
      if (signal.aborted) return;
      if (!response.ok || payload?.ok !== true) {
        setState({ step: 'error', code: payload?.error || 'SHOPIFY_LINK_FAILED' });
        return;
      }
      // /link already requests the initial sync, even if it is still pending.
      if (payload.sync) claimShopifyStep(Number(installation), 'sync');
      if (payload.sync?.status === 'pending') claimShopifyStep(Number(installation), 'pending-sync');
      router.replace('/sdk-install');
    } catch {
      if (!signal.aborted) setState({ step: 'error', code: 'SHOPIFY_LINK_FAILED' });
    }
  };

  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[#f4f6f2] text-[#172019]">
      <header className="border-b border-black/10 bg-[#fbfcf9]">
        <div className="mx-auto flex min-h-20 max-w-[1440px] items-center px-5 sm:px-8 lg:px-12">
          <Link prefetch={false} href="/dashboard" aria-label="DrapixAI dashboard"><BrandLogo className="h-9 w-auto" /></Link>
        </div>
      </header>
      <section className="mx-auto max-w-2xl px-5 py-14 sm:px-8 lg:py-20">
        {guide || state.step === 'confirm' ? <Store aria-hidden="true" className="h-7 w-7 text-[#31725b]" /> :
          state.step === 'error' ? <TriangleAlert aria-hidden="true" className="h-7 w-7 text-[#9a6a1d]" /> :
          <LoaderCircle aria-hidden="true" className="h-7 w-7 animate-spin text-[#31725b]" />}
        <h1 className="mt-5 font-serif text-4xl leading-tight text-[#101712] sm:text-5xl">{{
          checking: 'Checking your Shopify store…',
          confirm: 'Connect your Shopify store',
          linking: 'Connecting your store…',
          error: guide ? 'How to connect Shopify' : 'Check your Shopify connection',
        }[state.step]}</h1>
        <div role="status" className="mt-5 leading-7 text-[#515e55]">
          {state.step === 'error' && (guide ? 'Open Shopify setup to check access or install the app for private testing.' : connectionMessageFor(state.code))}
          {state.step === 'confirm' && <p>Connect <strong className="break-all text-[#172019]">{state.shopDomain}</strong> to your signed-in DrapixAI workspace? This starts catalog sync. You decide when to publish.</p>}
          {state.step === 'linking' && 'Shopify setup will open when your store is connected.'}
        </div>
        {state.step === 'confirm' && <>
          <button type="button" onClick={confirmConnection} className="mt-6 inline-flex min-h-12 items-center justify-center bg-[#183f32] px-5 text-sm font-bold text-white hover:bg-[#245a48] focus-visible:outline-2 focus-visible:outline-offset-4">Connect this store to my workspace</button>
          <p className="mt-4 text-sm">Wrong workspace? <Link prefetch={false} href="/dashboard" className="underline">Return to your dashboard</Link>.</p>
        </>}
        {state.step === 'error' && <Link prefetch={false} href="/sdk-install" className="mt-6 inline-flex min-h-12 items-center justify-center bg-[#183f32] px-5 text-sm font-bold text-white hover:bg-[#245a48]">Open Shopify setup</Link>}
        {(state.step === 'error' || state.step === 'confirm') && <ShopifySetupSteps page="connect" />}
      </section>
    </main>
  );
}
