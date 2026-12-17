const PAGE_SIZE = 50;

export function readCatalogCursor(raw: unknown) {
  if (raw === undefined) return {};
  const match = typeof raw === 'string' && /^(\d{1,15}):([1-9]\d{0,9})$/.exec(raw);
  if (!match || Number(match[2]) > 2147483647) return null;
  const updatedAt = new Date(Number(match[1]));
  return { OR: [{ updatedAt: { lt: updatedAt } }, { updatedAt, id: { lt: Number(match[2]) } }] };
}

export const catalogOrder = [{ updatedAt: 'desc' }, { id: 'desc' }] as const;
export const catalogFetchSize = PAGE_SIZE + 1;

export function catalogPage<T extends { updatedAt: Date; id: number }>(rows: T[]) {
  const items = rows.slice(0, PAGE_SIZE);
  const last = items[items.length - 1];
  const nextCursor = rows.length > PAGE_SIZE && last ? `${last.updatedAt.getTime()}:${last.id}` : null;
  return { items, nextCursor };
}
