import { NextResponse } from 'next/server';

import { SERVER_API_BASE_URL } from '@/app/lib/server-env';

export const dynamic = 'force-dynamic';

// Docker and load balancers poll this route. Keep it independent of storage.
export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const response = await fetch(`${SERVER_API_BASE_URL}/health`, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 200 && (await response.json())?.status === 'ok') {
      return NextResponse.json({ status: 'ok' }, { headers });
    }
  } catch {
    // Keep transport errors and upstream response details private.
  }
  return NextResponse.json({ status: 'unavailable' }, { status: 503, headers });
}
