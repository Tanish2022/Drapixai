'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';

const SupportConversation = dynamic(() => import('./SupportConversation'), {
  loading: () => <p role="status" className="p-5">Loading support…</p>,
});

export default function SupportAssistant() {
  const pathname = usePathname();
  if (pathname.startsWith('/auth/') || pathname.startsWith('/admin') || pathname.startsWith('/shopify/')
      || ['/dashboard', '/sdk-install', '/settings', '/subscription'].includes(pathname)) return null;
  return <Launcher />;
}

function Launcher() {
  const [isOpen, setIsOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      triggerRef.current?.focus();
    };
  }, [isOpen]);
  const [hasOpened, setHasOpened] = useState(false);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => { setHasOpened(true); setIsOpen(true); }}
        className={isOpen ? 'hidden' : 'flex min-h-12 w-full items-center justify-center gap-2 border-t border-black/15 bg-[#fbfcf9] text-sm font-semibold text-[#1f6048] transition-colors hover:bg-[#e7eee8] lg:fixed lg:bottom-6 lg:right-6 lg:z-[70] lg:h-12 lg:w-12 lg:rounded-full lg:border lg:shadow-[0_12px_36px_rgba(24,40,31,0.18)]'}
        aria-label="Open support assistant"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? 'support-assistant-dialog' : undefined}
        title={isOpen ? 'Close support assistant' : 'Open support assistant'}
      >
        <MessageSquare aria-hidden="true" className="h-5 w-5" />
        <span className="lg:hidden">Open support assistant</span>
      </button>

      {hasOpened ? (
        <dialog ref={dialogRef} id="support-assistant-dialog" aria-labelledby="support-assistant-heading" aria-modal="true" onCancel={() => setIsOpen(false)} onClose={() => setIsOpen(false)} onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex="0"]')).filter((element) => element.getClientRects().length > 0);
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }} className="fixed inset-x-3 bottom-3 top-3 m-0 z-[70] open:flex flex-col overflow-hidden rounded-lg border border-black/15 bg-[#fbfcf9] text-[#172019] shadow-[0_24px_70px_rgba(24,40,31,0.22)] backdrop:bg-black/30 sm:inset-x-auto sm:bottom-24 sm:right-6 sm:top-auto sm:max-h-[calc(100vh-7rem)] sm:w-[420px]">
          <div className="border-b border-black/10 bg-[#b8d8c7] px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase text-[#276149]">Support</p>
                <h2 id="support-assistant-heading" className="mt-1 text-lg font-semibold text-[#172019]">DrapixAI assistant</h2>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center border border-black/15 bg-white/50 text-[#475349] transition-colors hover:bg-white"
                aria-label="Close support assistant"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <SupportConversation visible={isOpen} />
        </dialog>
      ) : null}
    </>
  );
}
