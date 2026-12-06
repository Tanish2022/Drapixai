import { useState } from 'react';
import { Copy } from 'lucide-react';
import { copyText } from '@/app/lib/user-feedback';

export default function CustomerId({ value }: { value?: string | null }) {
  const [message, setMessage] = useState('');

  async function copyId() {
    if (!value) return;
    try {
      await copyText(value);
      setMessage('Customer ID copied.');
    } catch {
      setMessage('Select the customer ID and copy it manually.');
    }
  }

  return (
    <div>
      <p className="text-sm font-medium">Customer ID</p>
      <div className="flex flex-wrap items-center gap-x-3">
        <span className="select-all break-all font-mono">{value || 'Unavailable'}</span>
        {value && (
          <button type="button" onClick={copyId} aria-label="Copy customer ID" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline underline-offset-2">
            <Copy size={15} aria-hidden="true" /> Copy
          </button>
        )}
      </div>
      <p role="status" className="text-sm">{message}</p>
    </div>
  );
}
