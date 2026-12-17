'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import FeedbackMessage, { useFeedback } from './FeedbackMessage';
import release from '@/app/lib/storefront-installer-release.json';
import { copyText } from '@/app/lib/user-feedback';

// Commands may only reference the DrapixAI website or the developer's loopback preview.
function installerOrigin(value: string | undefined) {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return '';
    const official = url.protocol === 'https:' && /^(?:[a-z0-9-]+\.)*drapixai\.com$/.test(url.hostname);
    const local = ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return official || local ? url.origin : '';
  } catch {
    return '';
  }
}

export default function AgentInstallGuide() {
  const [origin, setOrigin] = useState(() => installerOrigin(process.env.NEXT_PUBLIC_WEB_BASE_URL));
  const { feedback, notify, run } = useFeedback();
  useEffect(() => {
    setOrigin(installerOrigin(window.location.origin) || installerOrigin(process.env.NEXT_PUBLIC_WEB_BASE_URL));
  }, []);
  const inspect = origin && `npx --yes --ignore-scripts "${origin}${release.archivePath}"`;
  const install = inspect && `${inspect} --apply`;
  const instructions = [
    'Add DrapixAI virtual try-on beside Add to cart on this storefront. Work in the storefront project and keep the changes local for review.',
    `From the storefront package directory, run ${inspect} --json to detect the platform and inspect the proposed changes.`,
    'For a supported Next.js App Router store, find the product page and the field holding its confirmed DrapixAI catalog ID. Put // drapixai:import on its own line in the import section and {/* drapixai:try-on */} on its own line beside Add to cart. Rerun the command with --apply --page "<actual page path>" --product-field <actual.field> in place of --json. Preserve template directives and existing checkout behavior. If the field is ambiguous, ask which ID matches the catalog.',
    'For another platform, follow the detected integration route. For Shopify use the official app and theme editor.',
    'Keep DRAPIXAI_SERVER_KEY in server secrets. Ask the merchant to enter it there privately and set STOREFRONT_ORIGIN to the verified store origin. Use one approved top for the preview.',
    'Build the storefront, show the changed files and check the button on the correct product in preview. Report which checks passed and any remaining merchant steps. Leave publishing to the merchant.',
  ].join('\n\n');
  const copy = (value: string, message: string) => run(async () => {
    await copyText(value);
    notify(message, 'success');
  });
  return <section id="agent-install" aria-labelledby="agent-install-title" className="mx-auto max-w-[1440px] scroll-mt-6 px-5 py-12 sm:px-8 lg:px-12">
    <div className="max-w-4xl border-l-2 border-[#31725b] bg-[#f2f5ef] p-5 sm:p-8">
      <h2 id="agent-install-title" className="font-serif text-3xl text-[#172019]">Install with your coding agent</h2>
      <p className="mt-3 max-w-2xl leading-7 text-[#47554b]">Open your storefront project in your coding agent and paste the instructions below. For Next.js App Router stores, the installer adds the try-on component and its server route. Your agent can then place the button beside Add to cart.</p>
      {install ? <>
        <button type="button" onClick={() => copy(instructions, 'Instructions copied. Paste them into the agent working on your storefront.')} className="mt-5 inline-flex min-h-11 items-center bg-[#183f32] px-5 text-sm font-bold text-white">Copy agent instructions</button>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold text-[#183f32]">Read the agent instructions</summary>
          <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6">{instructions}</p>
        </details>
        <h3 className="mt-6 font-semibold">Prefer a terminal?</h3>
        <p className="mt-1 text-sm leading-6 text-[#47554b]">Run this from the storefront package directory with Node.js 20.19 or newer and npm. It adds the integration files and prints the next steps for your product page. Omit <code>--apply</code> to see the plan first.</p>
        <pre className="mt-3 whitespace-pre-wrap break-all bg-[#172019] p-4 text-sm leading-6 text-white"><code>{install}</code></pre>
        <button type="button" onClick={() => copy(install, 'Install command copied.')} className="mt-3 min-h-11 border border-[#7b8d80] bg-white px-4 text-sm font-bold text-[#183f32]">Copy install command</button>
      </> : <p className="mt-4 text-sm leading-6">Open the guide on the DrapixAI website or download the installer to run it locally.</p>}
      <FeedbackMessage feedback={feedback} />
      <p className="mt-4 text-sm leading-6 text-[#47554b]"><a href={release.archivePath} download className="font-semibold underline">Download installer v{release.version}</a><span className="mx-2" aria-hidden="true">·</span><Link prefetch={false} className="font-semibold underline" href="/sdk-install">Shopify and manual setup</Link></p>
    </div>
  </section>;
}
