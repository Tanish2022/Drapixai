'use client';

import { useEffect, useState } from 'react';
import { requestJson, userError } from '../lib/user-feedback';
import catalog from '../../../api/src/lib/product-catalog';

type Bill = { id: string; periodStart: string; units: number; amountMinor: number; paidAt: string | null; refundedMinor: number };
type Statement = {
  currency: string; unitAmountMinor: number;
  enabled: boolean; enrolled: boolean; testPayments: boolean; customerId: string;
  current: { units: number; amountMinor: number }; bills: Bill[];
};
const endpoint = '/api/dashboard/proxy/billing/metered';
const rate = catalog.apiMetered.unitAmountMinor;
const money = (minor: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
const month = (date: string) => new Date(date).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

export default function MeteredApiBilling() {
  const [statement, setStatement] = useState<Statement>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    requestJson<Statement>(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (data.currency !== catalog.apiMetered.currency || data.unitAmountMinor !== rate) {
          setStatement(undefined);
          setError('The API price has changed. Refresh to review the current offer.');
          return;
        }
        setStatement(data);
      })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load your API billing details.'); });
    return () => controller.abort();
  }, [reload]);

  async function submit(billId?: string) {
    setBusy(true);
    setError('');
    try {
      if (billId) {
        const { url } = await requestJson<{ url: string }>(endpoint + '/pay', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ billId }) });
        if (!/^https:\/\/rzp\.io\/(?:rzp|i)\/[A-Za-z0-9]+$/.test(url)) throw Error('Invalid payment link');
        window.location.assign(url);
      } else {
        await requestJson(endpoint + '/enroll', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ consent: true, unitAmountMinor: rate, currency: 'INR' }) });
        window.location.reload();
      }
    } catch (cause) { setError(userError(cause, 'Could not complete the billing request.')); }
    finally { setBusy(false); }
  }

  return <section id="metered-api" className="my-8 border border-black/15 bg-white p-6 text-[#172019]">
    <h2 id="metered-heading" className="text-2xl font-bold">{catalog.apiMetered.name} billing</h2>
    <p className="mt-2">{money(rate)} per confirmed API delivery. Monthly bills are issued on the 1st of each month in India time. Pending reservations are excluded until confirmed.</p>
    {statement?.enrolled && <p className="mt-3 font-semibold">This month: {statement.current.units} successful try-ons · {money(statement.current.amountMinor)}</p>}
    {statement && !statement.enrolled && (statement.enabled ?
      <form className="mt-4" aria-labelledby="metered-heading" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="block"><input type="checkbox" required className="mr-2" />I agree to pay {money(rate)} for each successful API try-on, billed monthly.</label>
        <button disabled={busy} className="mt-3 bg-[#183f32] px-4 py-3 text-white" type="submit">Enable monthly API billing</button>
      </form> : <p className="mt-3">Enrollment is currently closed.</p>)}
    {statement?.enrolled && !statement.bills.length && <p className="mt-3">No monthly bills issued yet.</p>}
    {statement && statement.bills.length > 0 && <ul className="mt-4 divide-y">
      {statement.bills.map(bill => <li className="py-3" key={bill.id}>
        <strong>{month(bill.periodStart)}</strong> · {bill.units} try-ons · {money(bill.amountMinor)} · {bill.paidAt ? 'Paid' : 'Issued'}
        <p className="text-sm">Bill {bill.id} · Customer {statement.customerId}</p>
        {bill.refundedMinor > 0 && <p>Refunded {money(bill.refundedMinor)}</p>}
        {statement.testPayments && !bill.paidAt && <button disabled={busy} className="py-2 underline" onClick={() => void submit(bill.id)}>Pay bill in Razorpay Test Mode</button>}
      </li>)}
    </ul>}
    {error && <p role="alert">{error} <button className="underline" onClick={() => { setError(''); setReload(n => n + 1); }}>Refresh details</button></p>}
  </section>;
}
