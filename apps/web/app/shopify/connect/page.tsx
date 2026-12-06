import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import ShopifyConnectClient from './ShopifyConnectClient';

export const metadata: Metadata = {
  title: 'Connect Shopify',
  description: 'Securely attach an authorized Shopify store to a DrapixAI brand workspace.',
};

export default async function ShopifyConnectPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<'installation' | 'token' | 'error' | 'connected', string | string[]>>>;
}) {
  const params = await searchParams;
  if (params.connected === '1' && !params.installation && !params.token && !params.error) {
    redirect('/sdk-install');
  }
  const installation = typeof params.installation === 'string' ? params.installation : '';
  const token = typeof params.token === 'string' ? params.token : '';
  const error = typeof params.error === 'string' ? params.error : '';
  return <ShopifyConnectClient key={JSON.stringify([installation, token, error])} installation={installation} token={token} error={error} />;
}
