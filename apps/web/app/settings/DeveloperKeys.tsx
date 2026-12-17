'use client';

import { useEffect, useState } from 'react';
import { timedFetch } from '@/app/lib/user-feedback';
import { inr } from '@/app/lib/product-info';

const endpoint = '/api/dashboard/proxy/analytics/developer-keys';
type Account = {
  wallet: { available: number; held: number };
  keys: { id: number; fundingMode: string; monthlyLimitMinor: number; deliveryPausedAt: string | null }[];
};

export default function DeveloperKeys({ publicKey, factor, onChange }: {
  publicKey: string; factor: string; onChange: (encrypted?: string) => void;
}) {
  const [account, setAccount] = useState<Account>();
  const [funding, setFunding] = useState('prepaid');
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const valid = /^\d{1,8}(\.\d{1,2})?$/.test(limit) && Number(limit) <= 21474836.47;
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    timedFetch(endpoint, {cache:'no-store'}).then(async r => {
      if (!r.ok) throw Error();
      const body = await r.json();
      if (!body?.wallet || !Array.isArray(body.keys)) throw Error();
      if (current) setAccount(body);
    }).catch(() => { if (current) setMessage('Unable to load the latest balance. Refresh before making a change.'); });
    return () => { current = false; };
  }, [refresh]);

  async function manage(action: 'create' | 'limit' | 'revoke', keyId?: number) {
    if (busy || !factor || (!valid && action !== 'revoke')) return;
    if (action === 'revoke' && !window.confirm('Revoke key ' + keyId + ' and its outstanding access tokens?')) return;
    setBusy(true);
    try {
      const result = await timedFetch(endpoint + '/' + action, {method:'POST', headers:{'content-type':'application/json'},
        body: JSON.stringify({keyId, mfaCode:factor, monthlyLimitMinor:Math.round(Number(limit)*100),
          ...(action === 'create' && {fundingMode:funding, quality:'standard', publicKey:publicKey.trim()})})});
      const body = await result.json();
      if (!result.ok) {
        setMessage(body?.error === 'AUTOPAY_REQUIRED' ? 'Postpaid requires an active verified AutoPay mandate.'
          : body?.error === 'KEY_LIMIT' ? 'The account has reached its key limit.'
          : 'Change declined. Check your authenticator, account permissions and billing settings.');
        return;
      }
      onChange(body.encryptedKey);
      setMessage(action === 'create' ? 'Key created. Copy the encrypted value above and decrypt it on your server.' : 'Key updated.');
    } catch { setMessage('The response was interrupted. Check the key list before trying again.'); }
    finally { setBusy(false); setRefresh(n=>n+1); }
  }

  return <section className="mt-5 space-y-3 border-t pt-4 text-sm">
    <h3 className="font-semibold">Developer keys · Standard</h3>
    <p>Up to ten keys. Prepaid keys share a wallet. Postpaid keys require verified AutoPay and share a monthly bill. To change billing method, create a new key.</p>
    <p>Use the public key and fresh authenticator code above. Spending limits include tax and pending work. A zero limit stops new requests.</p>
    <p role="status">{message}</p>
    {account && <>
      <p>Shared wallet · {inr(account.wallet.available)} available · {inr(account.wallet.held)} reserved</p>
      <label className="block">Funding for a new key
        <select className="ml-2 rounded border bg-transparent p-2" value={funding} onChange={e=>setFunding(e.target.value)}>
          <option value="prepaid">Prepaid</option><option value="postpaid">Postpaid</option>
        </select>
      </label>
      <label className="block">New monthly limit in INR
        <input inputMode="decimal" className="ml-2 w-36 rounded border bg-transparent p-2" value={limit} onChange={e=>setLimit(e.target.value)} />
      </label>
      <button type="button" className="min-h-11 rounded border px-3 disabled:opacity-60"
        disabled={busy || !valid || !factor || !publicKey || account.keys.length >= 10} onClick={()=>manage('create')}>Create Standard API key</button>
      <ul>{account.keys.map(key=><li key={key.id} className="border-t py-3">
        Key {key.id} · {key.fundingMode} · {inr(key.monthlyLimitMinor)} per month {key.deliveryPausedAt && '· Delivery paused'}
        <div className="flex flex-wrap gap-4">
          <button type="button" className="min-h-11 underline" disabled={busy || !factor || !valid}
            onClick={()=>manage('limit',key.id)}>Set new limit for key {key.id}</button>
          <button type="button" className="min-h-11 underline" disabled={busy || !factor}
            onClick={()=>manage('revoke',key.id)}>Revoke key {key.id}</button>
        </div>
      </li>)}</ul>
    </>}
  </section>;
}
