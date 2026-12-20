import type { AppState, CostSheet, ExportProfile, Product, ProfitSplit, Reconciliation, Sale } from './types';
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

export function defaultReconciliation(date: string): Reconciliation {
  const now = new Date().toISOString();
  return {
    date,
    lines: [
      { id: uid(), method: 'transfer', label: 'Transfer', amount: 0 },
      { id: uid(), method: 'cash', label: 'Cash', amount: 0 },
    ],
    updatedAt: now,
  };
}

function normalizeReconciliations(input: any): Record<string, Reconciliation> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, Reconciliation> = {};
  for (const [key, raw] of Object.entries(input as Record<string, any>)) {
    if (!raw || typeof raw !== 'object') continue;
    const date = typeof raw.date === 'string' ? raw.date : key;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const lines = Array.isArray(raw.lines)
      ? raw.lines
          .filter((l: any) => l && typeof l === 'object')
          .map((l: any) => ({
            id: typeof l.id === 'string' ? l.id : uid(),
            method: (['transfer', 'cash', 'card', 'other'].includes(l.method) ? l.method : 'other') as Reconciliation['lines'][number]['method'],
            label: typeof l.label === 'string' ? l.label : '',
            amount: Math.max(0, Math.floor(Number(l.amount) || 0)),
          }))
      : [];
    out[date] = {
      date,
      lines: lines.length > 0 ? lines : defaultReconciliation(date).lines,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    };
  }
  return out;
}

export function defaultExportProfile(): ExportProfile {
  return { eventName: 'Lifeline POS', preparedBy: '', note: '' };
}

function normalizeExportProfile(input: any): ExportProfile {
  const d = defaultExportProfile();
  if (!input || typeof input !== 'object') return d;
  return {
    eventName: typeof input.eventName === 'string' && input.eventName.trim() ? input.eventName : d.eventName,
    preparedBy: typeof input.preparedBy === 'string' ? input.preparedBy : '',
    note: typeof input.note === 'string' ? input.note : '',
  };
}

export function defaultProfitSplit(): ProfitSplit {
  return {
    basisAmount: 0,
    rows: [
      { id: uid(), name: 'Person 1', percent: 50 },
      { id: uid(), name: 'Person 2', percent: 50 },
    ],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeProfitSplit(input: any): ProfitSplit {
  const d = defaultProfitSplit();
  if (!input || typeof input !== 'object') return d;
  const rows = Array.isArray(input.rows)
    ? input.rows
        .filter((r: any) => r && typeof r === 'object')
        .map((r: any, i: number) => ({
          id: typeof r.id === 'string' ? r.id : uid(),
          name: typeof r.name === 'string' && r.name.trim() ? r.name : `Person ${i + 1}`,
          percent: Math.max(0, Math.min(100, Number(r.percent) || 0)),
        }))
    : d.rows;
  return {
    basisAmount: Math.max(0, Math.floor(Number(input.basisAmount) || 0)),
    rows: rows.length > 0 ? rows : d.rows,
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : new Date().toISOString(),
  };
}

function defaultState(): AppState {
  const products = DEFAULT_PRODUCTS.map(normalizeProduct);
  return {
    version: 4,
    deviceId: uid(),
    nextSaleNo: 1,
    products,
    sales: [],
    costSheets: ensureCostSheets(products, {}),
    reconciliations: {},
    exportProfile: defaultExportProfile(),
    profitSplit: defaultProfitSplit(),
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

  // v1/v2/v3 migration: may lack products, reconciliations, exportProfile, profitSplit
  const products = normalizeProducts(parsed.products);
  const sales: Sale[] = Array.isArray(parsed.sales) ? parsed.sales : [];

  const state: AppState = {
    version: 4,
    deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : base.deviceId,
    nextSaleNo: typeof parsed.nextSaleNo === 'number' ? parsed.nextSaleNo : base.nextSaleNo,
    products,
    sales,
    costSheets: ensureCostSheets(products, parsed.costSheets && typeof parsed.costSheets === 'object' ? parsed.costSheets : {}),
    reconciliations: normalizeReconciliations(parsed.reconciliations),
    exportProfile: normalizeExportProfile(parsed.exportProfile),
    profitSplit: normalizeProfitSplit(parsed.profitSplit),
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

export function parseBackup(raw: string): AppState {
  const parsed = JSON.parse(raw);
  const migrated = migrate(parsed);
  // Basic sanity check
  if (!migrated || !Array.isArray(migrated.products) || !Array.isArray(migrated.sales)) {
    throw new Error('Invalid backup file.');
  }
  return migrated;
}

export function downloadBackup(state: AppState): void {
  const stamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `lifeline-pos-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser time to start the download before releasing the URL.
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function clearLocalData(options: { keepProducts: boolean; keepCosts: boolean }): AppState {
  const base = defaultState();
  const current = loadState();
  if (options.keepProducts) {
    base.products = current.products;
    base.costSheets = ensureCostSheets(current.products, options.keepCosts ? current.costSheets : {});
  }
  // keep deviceId stable
  base.deviceId = current.deviceId;
  return base;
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

export function mergeReconciliations(
  local: Record<string, Reconciliation>,
  remote: Record<string, Reconciliation>,
): Record<string, Reconciliation> {
  const out: Record<string, Reconciliation> = { ...local };
  const ids = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const id of ids) {
    const r = remote[id];
    const l = local[id];
    if (!r) continue;
    if (!l) { out[id] = r; continue; }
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
