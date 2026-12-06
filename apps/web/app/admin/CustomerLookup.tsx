import { useState, type FormEvent } from 'react';
import type { createAdminFetch } from '@/app/lib/admin-fetch';

type CustomerRecord = {
  customerId: string;
  companyName: string | null;
  email: string;
  mobileNumber: string | null;
  planName: string;
  active: boolean;
  subscriptionStatus: string | null;
  validUntil: string | null;
};

export default function CustomerLookup({ adminFetch }: { adminFetch: ReturnType<typeof createAdminFetch> }) {
  const [query, setQuery] = useState('');
  const [customer, setCustomer] = useState<CustomerRecord | null>(null);
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCustomer(null);
    setMessage('');
    setPending(true);
    try {
      const response = await adminFetch('customers/lookup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId: query.trim() }),
      });
      if (response.status === 401 || response.status === 403) return;
      if (response.status === 404) {
        setMessage('No merchant has that customer ID.');
      } else if (response.status === 400) {
        setMessage('Enter the full customer ID shown in the merchant’s profile.');
      } else if (response.ok) {
        setCustomer(await response.json());
      } else {
        setMessage('Customer lookup is unavailable. Try again in a moment.');
      }
    } catch {
      setMessage('Customer lookup is unavailable. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="customer-lookup-title" className="mb-8 border border-black/10 bg-white p-6">
      <h2 id="customer-lookup-title" className="mb-4 text-xl font-bold">Customer lookup</h2>
      <form onSubmit={lookup} className="max-w-xl">
        <label className="block text-sm font-semibold" htmlFor="lookup-customer-id">Customer ID</label>
        <div className="mt-2 flex flex-wrap gap-3">
          <input id="lookup-customer-id" className="min-w-0 flex-1 border border-[#929c93] px-3 py-2 font-mono"
            value={query} required autoComplete="off" spellCheck={false} disabled={pending}
            onChange={event => { setQuery(event.target.value); setCustomer(null); setMessage(''); }} />
          <button type="submit" disabled={pending || !query.trim()} className="bg-[#183f32] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {pending ? 'Searching…' : 'Find customer'}
          </button>
        </div>
      </form>
      <div aria-live="polite" aria-atomic="true">
        {message && <p className="mt-4 text-sm">{message}</p>}
        {customer && (
          <dl className="mt-5 grid gap-4 border-t border-black/10 pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Customer ID', customer.customerId], ['Business name', customer.companyName],
              ['Email', customer.email], ['Mobile', customer.mobileNumber],
              ['Plan', customer.planName], ['Service access', customer.active ? 'Active' : 'Inactive'],
              ['Subscription status', customer.subscriptionStatus?.replace(/_/g, ' ')],
              ['Valid until', customer.validUntil ? new Date(customer.validUntil).toLocaleString() : null],
            ].map(([label, value]) => (
              <div key={label}><dt className="text-[#536057]">{label}</dt><dd className="mt-1 break-words font-semibold">{value || '—'}</dd></div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}
