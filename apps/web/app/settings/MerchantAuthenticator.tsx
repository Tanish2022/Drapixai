'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { requestJson, userError } from '@/app/lib/user-feedback';

type Setup = { secret: string; recoveryCodes: string[]; ticket: string };
type Security = { enabled: boolean; available: boolean; operator: boolean };
const endpoint = '/api/dashboard/proxy/account/security';

export default function MerchantAuthenticator({ email }: { email: string }) {
  const [security, setSecurity] = useState<Security>();
  const [setup, setSetup] = useState<Setup>();
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    requestJson<Security>(endpoint, { signal: abort.signal, cache: 'no-store' }).then(setSecurity)
      .catch(error => { if (!abort.signal.aborted) setMessage(userError(error)); });
    return () => abort.abort();
  }, []);

  function clearForm() {
    setPassword(''); setCode(''); setSetup(undefined); setEditing(false);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !security) return;
    const action = security.enabled ? 'disable' : setup ? 'confirm' : 'setup';
    setBusy(true); setMessage('');
    try {
      const result = await requestJson<Setup | { signInRequired: true }>(endpoint + '/authenticator/' + action, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password, code, ticket: setup?.ticket }),
      });
      if ('ticket' in result) setSetup(result);
      else {
        clearForm(); setFinished(true);
        setMessage(action === 'confirm' ? 'Two-factor authentication is on. Sign in with a fresh code.' : 'Two-factor authentication is off. Sign in again.');
      }
    } catch (error) { setMessage(userError(error)); }
    finally { setBusy(false); }
  }

  const button = 'rounded-md border border-current px-4 py-2 text-sm font-semibold disabled:opacity-50';
  const field = 'mt-1 block w-full max-w-md rounded-md border border-current bg-transparent px-3 py-2';
  return <section id="two-factor" className="mb-8 space-y-4 rounded-lg border border-[color:var(--border-soft)] bg-[var(--surface)] p-6">
    <h2 className="text-2xl font-semibold">Two-factor authentication</h2>
    <p role="status">{message || (!security ? 'Checking security settings…' : security.operator ? 'Your administrator authenticator is managed separately.' :
      security.enabled ? 'On. Your account requires a second factor at sign-in.' :
      security.available ? 'Off. Add an authenticator app to protect your account and API keys.' : 'Enrollment is currently unavailable.')}</p>
    {finished ? <Link className="underline" href="/auth/login?next=/settings">Sign in again</Link> :
      security && !security.operator && (security.enabled || security.available) && (!editing ?
        <button className={button} onClick={() => setEditing(true)}>{security.enabled ? 'Turn off two-factor authentication' : 'Set up authenticator'}</button> :
        <form onSubmit={submit} className="space-y-4">
          <label className="block">Current password
            <input className={field} type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
          </label>
          {!security.enabled && !setup && <p className="text-sm">If you joined with Google, use the password reset option to set a DrapixAI password first.</p>}
          {setup && <div className="space-y-3">
            <p>In your authenticator, add a time-based entry for DrapixAI ({email}) with this setup key.</p>
            <code className="block break-all select-all">{setup.secret}</code>
            <p>Save these six single-use recovery codes in your password manager before continuing.</p>
            <ul className="font-mono text-sm">{setup.recoveryCodes.map(item => <li key={item} className="break-all">{item}</li>)}</ul>
            <label className="block"><input type="checkbox" required /> I saved my recovery codes.</label>
          </div>}
          {(security.enabled || setup) && <label className="block">{setup ? 'Six-digit authenticator code' : 'Authenticator or recovery code'}
            <input className={field} required autoComplete="one-time-code" spellCheck={false} maxLength={48} value={code} onChange={e => setCode(e.target.value)} />
          </label>}
          <button className={button} disabled={busy}>{security.enabled ? 'Confirm and turn off' : setup ? 'Verify and turn on' : 'Get setup key'}</button>
          <button className="ml-4 underline" type="button" disabled={busy} onClick={() => { clearForm(); setMessage(''); }}>Cancel</button>
        </form>)}
  </section>;
}
