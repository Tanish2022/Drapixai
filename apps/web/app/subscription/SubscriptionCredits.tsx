'use client';

import { useEffect, useRef, useState } from 'react';
import { requestJson } from '../lib/user-feedback';

const api = '/api/dashboard/proxy/billing/razorpay/';
type Change = { plan: string; quality: string; amountMinor: number };
type Account = {
  plan: string; quality: string; available: number; unit: number | null; minimum: number;
  periodEnd: string; currency: 'INR' | 'USD'; offers: Change[];
  change: (Change & { status: string; effectiveAt: string }) | null;
  history: { id: string; createdAt: string; credits: number; remaining: number; amountMinor: number;
    expiresAt?: string; voidedAt?: string; status: string }[];
};
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, {dateStyle:'medium'});
const button = 'min-h-11 rounded border px-4 text-sm font-semibold disabled:opacity-50';

export default function SubscriptionCredits() {
  const [data, setData] = useState<Account>();
  const [count, setCount] = useState('');
  const [version, refresh] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const keys = useRef(new Map<string,string>());
  useEffect(() => {
    const controller = new AbortController();
    requestJson<Account>(api+'credits', {cache:'no-store', signal:controller.signal})
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(() => { if (!controller.signal.aborted) setMessage('Test billing is unavailable. Refresh to check again.'); });
    return () => controller.abort();
  }, [version]);

  async function submit(action: 'top-up' | 'switch', values: object) {
    if (sending.current || !data) return;
    sending.current = true;
    setBusy(true);
    setMessage('');
    const body = JSON.stringify({...values, confirm:true, currency:data.currency});
    const slot = 'drapixai.test.' + action + '.' + body;
    let key = keys.current.get(slot);
    try { key ??= sessionStorage.getItem(slot) ?? undefined; } catch { /* private browsing */ }
    key ??= crypto.randomUUID();
    keys.current.set(slot,key);
    try { sessionStorage.setItem(slot,key); } catch { /* retain in memory */ }
    try {
      const result = await requestJson<{id:string; status:string}>(api+action, {
        method:'POST', headers:{'Content-Type':'application/json','Idempotency-Key':key}, body,
      });
      if (action==='top-up' && ['created','paid','refunded','forfeited'].includes(result.status)) {
        keys.current.delete(slot);
        try { sessionStorage.removeItem(slot); } catch { /* private browsing */ }
      }
      if (action==='top-up' && result.status==='created') {
        window.location.assign('/subscription/top-up?id='+encodeURIComponent(result.id));
        return;
      }
      setMessage(result.status==='scheduled' ? 'Change scheduled. Your current plan stays active until renewal.'
        : result.status==='rejected' ? 'The provider could not schedule this change. Your plan is unchanged.'
        : 'Check the latest status below before trying again.');
    } catch { setMessage('Could not confirm the request. Check the status before retrying.'); }
    finally { sending.current=false; setBusy(false); refresh(v=>v+1); }
  }

  if (!data) return <p className="mt-4 text-sm" role="status">{message || 'Checking credits…'}</p>;
  const money = (minor:number) => new Intl.NumberFormat(undefined,{style:'currency',currency:data.currency}).format(minor/100);
  const credits = Number(count);
  const total = credits * (data.unit ?? 0);
  const valid = /^\d+$/.test(count) && credits >= data.minimum && total > 0 && total <= 2147483647;
  return <section className="mt-6 space-y-4 border-t pt-5 text-sm" aria-label="Test subscription and credit packs">
    <h3 className="text-lg font-bold capitalize">{data.plan} · {data.quality} · Test mode</h3>
    <p>Current period ends {date(data.periodEnd)}. A change takes effect only after a verified renewal. No mid-cycle charge or quota reset.</p>
    {data.change ? <p className="capitalize">{data.change.plan} · {data.change.quality} · {money(data.change.amountMinor)}/month · {data.change.status} · {date(data.change.effectiveAt)}</p>
      : data.offers.map(offer => <button type="button" key={offer.plan+offer.quality} className={button+' capitalize'}
        disabled={busy} onClick={()=>submit('switch',{...offer,effectiveAt:data.periodEnd})}>
        Schedule {offer.plan} {offer.quality} at {money(offer.amountMinor)}/month
      </button>)}
    <h3 className="text-lg font-bold">{data.available} top-up credits available</h3>
    <p>Standard uses 1 credit per delivery. HD uses 2 when available. Credits expire 90 days after purchase or when cancellation takes effect, whichever comes first. The earliest expiry is used first.</p>
    {data.unit && <form className="flex flex-wrap items-end gap-3" onSubmit={e=>{
      e.preventDefault();
      if (valid) void submit('top-up',{credits,amountMinor:total});
    }}>
      <label>Credits (minimum {data.minimum}) · {money(data.unit)} each
        <input className="mt-1 block min-h-11 w-40 rounded border bg-transparent px-3" type="number" inputMode="numeric"
          min={data.minimum} step="1" required value={count} onChange={e=>setCount(e.target.value)}/>
      </label>
      <button className={button} disabled={!valid || busy}>Review test order {valid && money(total)}</button>
    </form>}
    <p role="status">{message}</p>
    <div className="flex flex-wrap items-center justify-between gap-2"><strong>Latest 25 orders</strong>
      <button type="button" className={button} disabled={busy} onClick={()=>{setMessage('');refresh(v=>v+1);}}>Refresh balance</button></div>
    {!data.history.length && <p>No top-ups yet.</p>}
    <ul>{data.history.map(order=><li key={order.id} className="border-t py-3">
      {date(order.createdAt)} · {order.credits} credits · {money(order.amountMinor)} · {order.status}
      {order.expiresAt && <p>{order.remaining} available · Valid until {date(order.voidedAt && order.voidedAt < order.expiresAt ? order.voidedAt : order.expiresAt)}</p>}
      {order.status==='created' && data.unit && <a className="block py-2 underline" href={'/subscription/top-up?id='+encodeURIComponent(order.id)}>Resume test checkout</a>}
    </li>)}</ul>
  </section>;
}
