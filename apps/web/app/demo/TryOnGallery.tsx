'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import original from './examples/original-wearer.webp';
import garment from './examples/green-shirt.webp';
import shirt from './examples/green-shirt-result.webp';
import blouse from './examples/teal-blouse-result.webp';

const options = ['Green shirt', 'Teal blouse'];
const size = '(min-width: 1024px) 440px, (min-width: 768px) 48vw, 90vw';

export default function TryOnGallery() {
  const [selected, select] = useState(0);
  const [amount, setAmount] = useState(50);

  useEffect(() => {
    // A fragment can arrive before the streamed gallery. Respect an existing
    // scroll position, including the one restored by the Back button.
    if (window.location.hash !== '#examples') return;
    const frame = window.requestAnimationFrame(() => {
      if (window.location.hash === '#examples' && window.scrollY === 0) {
        document.getElementById('examples')?.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  return (
    <section id="examples" aria-labelledby="examples-heading" className="scroll-mt-6 border-b border-black/10 bg-[#eef2ec]">
      <div className="mx-auto grid max-w-6xl items-center gap-5 px-5 py-6 sm:px-8 md:grid-cols-2 md:gap-x-8 md:py-12 lg:gap-x-16 lg:py-16">
        <div className="md:self-end">
          <p className="text-xs font-bold uppercase tracking-wider text-[#31725b]">Example gallery</p>
          <h2 id="examples-heading" className="mt-3 font-serif text-4xl leading-tight sm:text-5xl">See the try-on.</h2>
          <p className="mt-3 leading-6 text-[#48594e]">{selected === 0 ? 'Move the slider to compare the original photo with the saved result.' : 'This saved result shows the blouse. The original photos are unavailable.'}</p>
          <div role="group" aria-label="Choose an example" className="mt-4 flex flex-wrap gap-2">
            {options.map((label, index) => (
              <button key={label} type="button" aria-pressed={index === selected} aria-controls="example-details example-photo"
                className="min-h-11 border border-[#183f32] px-4 text-sm font-semibold text-[#183f32] aria-pressed:bg-[#183f32] aria-pressed:text-white"
                onClick={() => select(index)}>{label}</button>
            ))}
          </div>
        </div>
        <figure id="example-photo" className="mx-auto w-full max-w-[440px] md:col-start-2 md:row-span-2 md:row-start-1">
          <div className="relative aspect-[3/4] overflow-hidden border border-black/10 bg-[#dde3de]">
            {selected === 0 ? <>
              <Image src={original} fill sizes={size} alt="Before try-on, a man in a white tank top and jeans" className="object-cover" />
              <div className="absolute inset-0" style={{ clipPath: 'inset(0 ' + (100 - amount) + '% 0 0)' }}>
                <Image src={shirt} fill sizes={size} alt="After try-on, the same wearer in the green shirt" className="object-cover" />
              </div>
              {amount > 0 && amount < 100 && <span aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: amount + '%' }} />}
            </> : <Image src={blouse} fill sizes={size} alt="Woman in a teal button-front blouse with three-quarter sleeves and black trousers" className="object-contain" />}
          </div>
          <figcaption className="mt-3 text-sm text-[#34483b]">
            {selected === 0 ? <>
              <label htmlFor="result-share" className="flex justify-between font-semibold"><span>Result on left</span><span>Original on right</span></label>
              <input className="block h-11 w-full cursor-pointer accent-[#183f32]" id="result-share" type="range" min="0" max="100" value={amount}
                aria-valuetext={amount + '% result, ' + (100 - amount) + '% original'} onChange={e => setAmount(e.currentTarget.valueAsNumber)} />
              <div className="flex justify-between gap-2">
                {['Original', 'Split view', 'Result'].map((label, i) => <button type="button" key={label} aria-pressed={amount === i * 50}
                  className="min-h-11 px-2 font-semibold underline-offset-4 hover:underline aria-pressed:underline" onClick={() => setAmount(i * 50)}>{label}</button>)}
              </div>
            </> : 'Teal blouse · AI preview'}
          </figcaption>
        </figure>
        <div className="border-t border-black/15 pt-5 text-sm leading-6 md:self-start">
          <div id="example-details" aria-live="polite">
            {selected === 0 ? <>
              <a href={garment.src} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-4 font-semibold text-[#183f32] underline underline-offset-4">
                <Image src={garment} alt="Green button-front shirt with a chest badge and turned-up cuffs" sizes="80px" className="h-24 w-20 bg-white object-contain" />
                View catalog shirt in a new tab
              </a>
              <p className="mt-3"><strong>SH-1042.</strong> Both hands remain visible. The open collar and curved hem carry through, but the badge loses detail and the left cuff flares out.</p>
            </> : <p><strong>SH-2071 · Result only.</strong> Both wrists are visible and hair partly covers the collar. We don’t have the original photos to verify the color, weave or likeness.</p>}
          </div>
          <p className="mt-3 text-[#48594e]">These saved examples use no credits or personal uploads. The original model version is unconfirmed.</p>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href="/pricing#monthly-plans" className="inline-flex min-h-11 items-center justify-center bg-[#183f32] px-5 py-3 font-bold text-white hover:bg-[#245a48]">Compare plans</a>
            <a href="/auth/register" className="inline-flex min-h-11 items-center font-semibold text-[#183f32] underline underline-offset-4">Create a workspace</a>
          </div>
        </div>
      </div>
    </section>
  );
}
