'use client';

import { useState, type ReactNode } from 'react';
import { topUp } from '../lib/launch-info';

export default function QualityComparison({ children }: { children: ReactNode }) {
  const [hd, setHd] = useState(false);
  return (
    <div className="mt-6">
      <div role="group" aria-label="Compare try-on quality" className="inline-flex border border-[#183f32]">
        {['Standard', 'HD'].map((label, index) => (
          <button type="button" key={label} aria-pressed={hd === Boolean(index)}
            onClick={() => setHd(Boolean(index))}
            className="min-h-11 min-w-24 px-5 text-sm font-semibold text-[#183f32] hover:underline aria-pressed:bg-[#183f32] aria-pressed:text-white focus-visible:outline-2 focus-visible:outline-offset-4">
            {label}
          </button>
        ))}
      </div>
      <p role="status" className="mt-3 text-sm leading-6 text-[#4d5a50]">
        {hd ? 'HD is in private testing. Pricing, monthly allowances and generation times are pending benchmarks.'
          : 'Standard pricing applies to confirmed deliveries. Failed previews and duplicate retries are free.'}
      </p>
      <div hidden={hd}>{children}</div>
      {hd && <div className="mt-6 border border-black/15 bg-white p-6">
        <h3 className="text-xl font-bold">HD subscriptions are not open yet</h3>
        <p className="mt-3 max-w-2xl leading-7">Each subscription will include one quality level. Changes will take effect at your next renewal. A pack of {topUp.minimum} credits will cover {Math.floor(topUp.minimum / topUp.hd)} HD try-ons. The monthly estimate below is for Standard.</p>
        <button type="button" className="mt-4 min-h-11 font-semibold text-[#183f32] underline" onClick={() => setHd(false)}>View Standard plans</button>
      </div>}
    </div>
  );
}
