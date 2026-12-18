import type { AppState, CostSheet, ProductId, Sale } from './types';
import { PRODUCTS } from './products';

const KEY = 'pos.v1';

function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'id-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
}

export function newId(): string {
  return uid();
}

function defaultCostSheets(): Record<ProductId, CostSheet> {
  const now = new Date().toISOString();
  const sheets = {} as Record<ProductId, CostSheet>;
  for (const p of PRODUCTS) {
    sheets[p.id] = { productId: p.id, unitsProduced: 0, elements: [], updatedAt: now };
  }
  return sheets;
}

function defaultState(): AppState {
  return {
    version: 1,
    deviceId: uid(),
    nextSaleNo: 1,
    sales: [],
    costSheets: defaultCostSheets(),
    lastSyncedAt: null,
  };
}

function migrate(parsed: any): AppState {
  const base = defaultState();
  if (!parsed || typeof parsed !== 'object') return base;
  const state: AppState = {
    ...base,
    ...parsed,
    version: 1,
    deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : base.deviceId,
    nextSaleNo: typeof parsed.nextSaleNo === 'number' ? parsed.nextSaleNo : base.nextSaleNo,
    sales: Array.isArray(parsed.sales) ? parsed.sales : [],
    costSheets: { ...base.costSheets, ...(parsed.costSheets || {}) },
    lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
  };
  // ensure all products present
  for (const p of PRODUCTS) {
    if (!state.costSheets[p.id]) {
      state.costSheets[p.id] = { productId: p.id, unitsProduced: 0, elements: [], updatedAt: new Date().toISOString() };
    }
  }
  return state;
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    return migrate(JSON.parse(raw));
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
      // merge: a tombstone (deleted) wins; otherwise keep the one with later timestamp
      if (s.deleted && !existing.deleted) {
        map.set(s.id, { ...existing, deleted: true });
      } else if (!s.deleted && existing.deleted) {
        // keep existing deleted
      } else {
        // both same deleted state: keep the more recent by timestamp/saleNo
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
  local: Record<ProductId, CostSheet>,
  remote: Partial<Record<ProductId, CostSheet>>,
): Record<ProductId, CostSheet> {
  const out = { ...local };
  for (const p of PRODUCTS) {
    const r = remote[p.id];
    const l = local[p.id];
    if (!r) continue;
    if (!l) {
      out[p.id] = r;
      continue;
    }
    const lt = new Date(l.updatedAt || 0).getTime();
    const rt = new Date(r.updatedAt || 0).getTime();
    // last write wins; prefer remote if newer or equal but has content
    if (rt >= lt) out[p.id] = r;
  }
  return out;
}

export function nextSaleNumber(state: AppState): number {
  const maxLocal = state.sales.reduce((m, s) => Math.max(m, s.saleNo || 0), 0);
  return Math.max(state.nextSaleNo, maxLocal + 1);
}
