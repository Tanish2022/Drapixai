export default function Loading() {
  return (
    <main id="main-content" tabIndex={-1} className="min-h-screen bg-[var(--background)] px-5 py-12 text-[var(--foreground)]">
      <div className="mx-auto max-w-6xl">
        <p role="status" className="text-sm">Preparing the next view...</p>
        <section aria-busy="true" aria-hidden="true" className="workspace-skeleton mt-6 space-y-5">
          <h2 className="h-8 w-2/5 rounded" />
          <div className="grid gap-4 sm:grid-cols-3">
            {[0, 1, 2].map(item => <div key={item} className="h-28 rounded border border-current/10" />)}
          </div>
          <p className="h-5 w-3/4 rounded" />
          <p className="h-5 w-1/2 rounded" />
        </section>
      </div>
    </main>
  );
}
