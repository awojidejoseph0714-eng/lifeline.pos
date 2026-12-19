import type { Product } from './types';

export const DEFAULT_PRODUCTS: Product[] = [
  { id: 'zobo', name: 'Zobo', unit: 'cup', unitPrice: 200 },
  { id: 'puffpuff', name: 'Puff-Puff', unit: 'piece', unitPrice: 50 },
  { id: 'popcorn', name: 'Pop-corn', unit: 'pack', unitPrice: 200 },
  { id: 'water', name: 'Water', unit: 'piece', unitPrice: 50, bundleQty: 3, bundlePrice: 100 },
];

export function makeProductId(): string {
  return 'p_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

export function normalizeProduct(input: Partial<Product> & { id: string }): Product {
  const unitPrice = Math.max(0, Math.floor(Number(input.unitPrice) || 0));
  const bundleQty = Math.floor(Number(input.bundleQty) || 0);
  const bundlePrice = Math.max(0, Math.floor(Number(input.bundlePrice) || 0));
  const hasBundle = bundleQty > 1 && bundlePrice > 0;
  return {
    id: input.id,
    name: (input.name || '').trim() || 'Product',
    unit: (input.unit || '').trim() || 'piece',
    unitPrice,
    ...(hasBundle ? { bundleQty, bundlePrice } : {}),
  };
}

export function lineTotalForProduct(product: Product, qty: number): number {
  if (qty <= 0) return 0;
  if (product.bundleQty && product.bundlePrice && product.bundleQty > 1) {
    const bundles = Math.floor(qty / product.bundleQty);
    const rest = qty % product.bundleQty;
    return bundles * product.bundlePrice + rest * product.unitPrice;
  }
  return qty * product.unitPrice;
}

export function priceLabel(product: Product): string {
  const base = `₦${product.unitPrice.toLocaleString('en-NG')} / ${product.unit || 'unit'}`;
  if (product.bundleQty && product.bundlePrice && product.bundleQty > 1) {
    return `${base} · ${product.bundleQty} for ₦${product.bundlePrice.toLocaleString('en-NG')}`;
  }
  return base;
}

export function formatNaira(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(Math.round(amount));
  return sign + '₦' + abs.toLocaleString('en-NG');
}

export function todayKey(d: Date = new Date()): string {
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
