type Page<T> = { items: T[]; nextCursor?: string | null };

// Setup screens need every option for matching. Fetch bounded pages so an
// approved product on a later page is still eligible for installation.
export async function readCatalogPages<T>(path: string, read: (url: string) => Promise<Page<T>>, stop?: (item: T) => boolean) {
  const items: T[] = [];
  const seen = new Set<string>();
  let url = path;
  for (;;) {
    const page = await read(url);
    if (!Array.isArray(page?.items)) throw new Error('Invalid catalog response');
    items.push(...page.items);
    if (!page.nextCursor || (stop && page.items.some(stop))) return { items };
    if (seen.has(page.nextCursor)) throw new Error('Catalog cursor repeated');
    seen.add(page.nextCursor);
    url = path + '?cursor=' + encodeURIComponent(page.nextCursor);
  }
}
