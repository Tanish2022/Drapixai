'use client';

import { useEffect, useMemo, useState } from 'react';

type Product = { productId: string; productName?: string | null };
const pageSize = 50;

export default function CatalogProductSelect({ products, value, onChange, className }: {
  products: Product[]; value: string; onChange: (value: string) => void; className: string;
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => { setPage(0); setQuery(search); }, 180);
    return () => clearTimeout(timer);
  }, [search, query]);
  const large = products.length > pageSize;
  const filtered = useMemo(() => {
    const term = large && query.trim().toLowerCase();
    return term ? products.filter(p => p.productId.toLowerCase().includes(term)
      || p.productName?.toLowerCase().includes(term)) : products;
  }, [large, products, query]);
  const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const current = Math.min(page, lastPage);
  const visible = filtered.slice(current * pageSize, (current + 1) * pageSize);
  const chosen = value && !visible.some(p => p.productId === value) && products.find(p => p.productId === value);
  return <>
    {large && <label>Search loaded products
      <input type="search" className={className} value={search} onChange={event => setSearch(event.target.value)} />
    </label>}
    <select aria-label="Product to match with this garment" className={className}
      value={value} onChange={event => onChange(event.target.value)}>
      <option value="">Choose discovered product</option>
      {(chosen ? [chosen, ...visible] : visible).map(p =>
        <option key={p.productId} value={p.productId}>{p.productName ? p.productName + ' (' + p.productId + ')' : p.productId}</option>)}
    </select>
    {large && <div className="flex flex-wrap items-center gap-3 text-sm">
      <span role="status">{filtered.length ? 'Product page ' + (current + 1) + ' of ' + (lastPage + 1) : 'No matching loaded products'}</span>
      {lastPage > 0 && <>
        <button type="button" disabled={current===0} onClick={() => setPage(current-1)}>Previous products</button>
        <button type="button" disabled={current===lastPage} onClick={() => setPage(current+1)}>Next products</button>
      </>}
    </div>}
  </>;
}
