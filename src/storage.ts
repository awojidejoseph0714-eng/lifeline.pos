import type { AppState, CostSheet, Product, Sale } from './types';
import { DEFAULT_PRODUCTS, normalizeProduct } from './products';

const KEY = 'pos.v2';
const OLD_KEY = 'pos.v1';

function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
}

export function newId(): string {
  return uid();
}

function ensureCostSheets(products: Product[], existing: Record<string, CostSheet> | undefined): Record<string, CostSheet> {
  const now = new Date().toISOString();
  const out: Record<string, CostSheet> = { ...(existing || {}) };
  for (const p of products) {
    if (!out[p.id]) {
      out[p.id] = { productId: p.id, unitsProduced: 0, elements: [], updatedAt: now };
    } else {
      out[p.id] = { ...out[p.id], productId: p.id };
    }
  }
  return out;
}

function defaultState(): AppState {
  const products = DEFAULT_PRODUCTS.map(normalizeProduct);
  return {
    version: 2,
    deviceId: uid(),
    nextSaleNo: 1,
    products,
    sales: [],
    costSheets: ensureCostSheets(products, {}),
    lastSyncedAt: null,
  };
}

function normalizeProducts(input: any): Product[] {
  if (!Array.isArray(input) || input.length === 0) return DEFAULT_PRODUCTS.map(normalizeProduct);
  const seen = new Set<string>();
  const products: Product[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id : makeFallbackId();
    if (seen.has(id)) continue;
    seen.add(id);
    products.push(normalizeProduct({ ...raw, id }));
  }
  return products.length > 0 ? products : DEFAULT_PRODUCTS.map(normalizeProduct);
}

function makeFallbackId(): string {
  return 'p_' + Math.random().toString(36).slice(2, 10);
}

function migrate(parsed: any): AppState {
  const base = defaultState();
  if (!parsed || typeof parsed !== 'object') return base;

  // v1 migration: had fixed costSheets keyed by known ids, no products array
  const products = normalizeProducts(parsed.products);
  const sales: Sale[] = Array.isArray(parsed.sales) ? parsed.sales : [];

  const state: AppState = {
    version: 2,
    deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : base.deviceId,
    nextSaleNo: typeof parsed.nextSaleNo === 'number' ? parsed.nextSaleNo : base.nextSaleNo,
    products,
    sales,
    costSheets: ensureCostSheets(products, parsed.costSheets && typeof parsed.costSheets === 'object' ? parsed.costSheets : {}),
    lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
  };
  return state;
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw));
    const old = localStorage.getItem(OLD_KEY);
    if (old) {
      const migrated = migrate(JSON.parse(old));
      localStorage.setItem(KEY, JSON.stringify(migrated));
      return migrated;
    }
    return defaultState();
  } catch {
    return defaultState();
  }
}

export function saveState(state: AppState): void {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function mergeSales(local: Sale[], remote: Sale[]): Sale[] {
  const map = new Map<string, Sale>();
  for (const s of local) map.set(s.id, s);
  for (const s of remote) {
    const existing = map.get(s.id);
    if (!existing) {
      map.set(s.id, s);
    } else {
      if (s.deleted && !existing.deleted) {
        map.set(s.id, { ...existing, deleted: true });
      } else if (!s.deleted && existing.deleted) {
        // keep existing deleted
      } else {
        const a = new Date(existing.timestamp).getTime();
        const b = new Date(s.timestamp).getTime();
        if (b >= a) map.set(s.id, { ...existing, ...s });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const ta = new Date(a.timestamp).getTime();
    const tb = new Date(b.timestamp).getTime();
    if (ta !== tb) return ta - tb;
    return a.saleNo - b.saleNo;
  });
}

export function mergeCostSheets(
  local: Record<string, CostSheet>,
  remote: Record<string, CostSheet>,
): Record<string, CostSheet> {
  const out: Record<string, CostSheet> = { ...local };
  const ids = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const id of ids) {
    const r = remote[id];
    const l = local[id];
    if (!r) continue;
    if (!l) {
      out[id] = r;
      continue;
    }
    const lt = new Date(l.updatedAt || 0).getTime();
    const rt = new Date(r.updatedAt || 0).getTime();
    if (rt >= lt) out[id] = r;
  }
  return out;
}

export function mergeProducts(local: Product[], remote: Product[]): Product[] {
  // Merge by id. Prefer remote version when it exists (so edits sync), but keep local-only products.
  // Also preserve local ordering; append remote-only products at end.
  const remoteMap = new Map(remote.map((p) => [p.id, normalizeProduct(p)]));
  const seen = new Set<string>();
  const merged: Product[] = [];
  for (const p of local) {
    seen.add(p.id);
    merged.push(remoteMap.get(p.id) ? normalizeProduct(remoteMap.get(p.id) as Product) : normalizeProduct(p));
  }
  for (const p of remote) {
    if (!seen.has(p.id)) merged.push(normalizeProduct(p));
  }
  return merged.length > 0 ? merged : DEFAULT_PRODUCTS.map(normalizeProduct);
}

export function nextSaleNumber(state: AppState): number {
  const maxLocal = state.sales.reduce((m, s) => Math.max(m, s.saleNo || 0), 0);
  return Math.max(state.nextSaleNo, maxLocal + 1);
}
