import type { Product, ProductId } from './types';

export const PRODUCTS: Product[] = [
  { id: 'zobo', name: 'Zobo', unit: 'cup', unitPrice: 200, priceLabel: '₦200 / cup' },
  { id: 'puffpuff', name: 'Puff-Puff', unit: 'piece', unitPrice: 50, priceLabel: '₦50 / piece' },
  { id: 'popcorn', name: 'Pop-corn', unit: 'pack', unitPrice: 200, priceLabel: '₦200 / pack' },
  {
    id: 'water',
    name: 'Water',
    unit: 'piece',
    unitPrice: 50,
    priceLabel: '₦50 each · 3 for ₦100',
    bundleQty: 3,
    bundlePrice: 100,
  },
];

export const PRODUCT_MAP: Record<ProductId, Product> = PRODUCTS.reduce((acc, p) => {
  acc[p.id] = p;
  return acc;
}, {} as Record<ProductId, Product>);

export function lineTotal(productId: ProductId, qty: number): number {
  if (qty <= 0) return 0;
  const p = PRODUCT_MAP[productId];
  if (p.bundleQty && p.bundlePrice) {
    const bundles = Math.floor(qty / p.bundleQty);
    const rest = qty % p.bundleQty;
    return bundles * p.bundlePrice + rest * p.unitPrice;
  }
  return qty * p.unitPrice;
}

export function formatNaira(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(Math.round(amount));
  return sign + '₦' + abs.toLocaleString('en-NG');
}

export function todayKey(d: Date = new Date()): string {
  // Local date YYYY-MM-DD
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function isSameLocalDay(iso: string, dayKey: string): boolean {
  const d = new Date(iso);
  return todayKey(d) === dayKey;
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
