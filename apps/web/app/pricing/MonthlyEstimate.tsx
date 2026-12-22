'use client';

import { useState } from 'react';
import { catalog as plans, monthlyPlans, inr } from '../lib/product-info';
import { topUp } from '../lib/launch-info';

export function TopUpEstimate() {
  const [value, setValue] = useState('100');
  const credits = Number(value);
  const valid = /^\d+$/.test(value) && credits >= topUp.minimum && credits <= 2147483647;
  const hdRemainder = credits % topUp.hd;
  return (
    <div className="grid gap-4 bg-[#eef2ec] p-5 sm:grid-cols-[1fr_2fr] sm:items-center">
      <label className="text-sm font-semibold" htmlFor="credit-count">
        Top-up credits
        <input id="credit-count" inputMode="numeric" autoComplete="off" value={value}
          aria-invalid={!valid} aria-describedby="credit-equivalent" onChange={e=>setValue(e.currentTarget.value.trim())}
          className="mt-2 block min-h-12 w-full border border-[#65786b] bg-white px-4 text-xl tabular-nums" />
      </label>
      <output id="credit-equivalent" htmlFor="credit-count" aria-live="polite" aria-atomic="true">
        {valid ? <>
          <strong className="text-lg text-[#183f32]">{Math.floor(credits / topUp.standard).toLocaleString('en-US')} Standard or {Math.floor(credits / topUp.hd).toLocaleString('en-US')} HD try-ons</strong>
          <span className="block text-sm">{hdRemainder ? 'One credit remains after the HD try-ons. ' : ''}Estimate only. Top-ups are unavailable during the free pilot.</span>
        </> : <span className="font-semibold text-[#902827]">{credits > 2147483647 ? 'That amount is too large for this estimate.' : `Enter a whole number of at least ${topUp.minimum} without commas.`}</span>}
      </output>
    </div>
  );
}

export default function MonthlyEstimate() {
  const [value, setValue] = useState(String(plans.starter.quota));
  const valid = /^\d{1,7}$/.test(value);
  const quantity = Number(value);
  const matchingPlan = monthlyPlans.find(plan => quantity <= plan.quota);
  const estimate = (plan: typeof plans.starter) => quantity > plan.quota
    ? 'Exceeds plan limit'
    : inr(plan.monthlyAmountMinor.INR);

  return (
    <section aria-labelledby="estimate-title" id="calculator" className="mt-8 scroll-mt-24 border border-black/15 bg-[#eef2ec] p-5 sm:p-8">
      <div className="grid items-center gap-6 lg:grid-cols-[1fr_1.5fr]">
        <div>
          <h3 id="estimate-title" className="font-serif text-3xl">Estimate Standard costs</h3>
          <label className="mt-4 block text-sm font-semibold" htmlFor="estimate-count">Successful try-ons per month</label>
          <input id="estimate-count" type="text" inputMode="numeric" autoComplete="off" value={value} aria-invalid={!valid}
            aria-describedby="estimate-note" className="mt-2 min-h-12 w-full max-w-xs border border-[#65786b] bg-white px-4 text-xl tabular-nums"
            onChange={e => setValue(e.currentTarget.value.trim())} />
        </div>
        <output htmlFor="estimate-count" aria-live="polite" aria-atomic="true" className="block">
          {valid ? <span className="grid gap-4 sm:grid-cols-3">
            {[...monthlyPlans.map(plan => [plan.name, estimate(plan)]), ['API only', inr(quantity * plans.apiMetered.unitAmountMinor)]].map(([label, cost]) =>
              <span key={label} className="border-t border-black/15 pt-3"><span className="block text-sm">{label}</span>
                <strong className="mt-1 block break-words text-xl text-[#183f32]">{cost}</strong></span>)}
          </span> : <span className="font-semibold text-[#902827]">Enter a whole number from 0 to 9,999,999 without commas.</span>}
        </output>
      </div>
      <p id="estimate-note" className="mt-5 text-sm leading-6 text-[#46554c]">Estimated monthly costs in INR exclude discounts and top-ups. Subscriptions have a fixed monthly fee. API-only pricing includes applicable taxes and applies to confirmed deliveries.</p>
      {valid && quantity > 0 ? <p className="mt-3 text-sm leading-6 text-[#183f32]">
        {matchingPlan ? <>The smallest storefront plan that covers this volume is <strong>{matchingPlan.name}</strong>.{' '}
          <a href={`/auth/register?plan=${matchingPlan.key}`} className="font-semibold underline underline-offset-4">Set {matchingPlan.name} as my preference</a></>
          : <>This volume exceeds the monthly storefront plans. <a href="mailto:support@drapixai.com?subject=DrapixAI%20Enterprise%20Sales%20Inquiry" className="font-semibold underline underline-offset-4">Ask about Enterprise</a></>}
      </p> : null}
    </section>
  );
}
