export type ProductId = string;

export interface Product {
  id: ProductId;
  name: string;
  unit: string; // cup, piece, pack, etc.
  unitPrice: number; // base selling price per unit (Naira)
  bundleQty?: number; // e.g. 3
  bundlePrice?: number; // e.g. 100
}

export interface CartItem {
  productId: ProductId;
  name: string;
  qty: number;
  lineTotal: number;
}

export interface SaleItem {
  productId: ProductId;
  name: string;
  qty: number;
  lineTotal: number;
}

export interface Sale {
  id: string; // uuid, stable across devices
  saleNo: number; // friendly display number
  timestamp: string; // ISO
  items: SaleItem[];
  total: number;
  deviceId: string;
  deleted?: boolean; // tombstone for sync
}

export interface CostElement {
  id: string;
  name: string;
  amount: number; // Naira
}

export interface CostSheet {
  productId: ProductId;
  unitsProduced: number;
  elements: CostElement[];
  updatedAt: string; // ISO
}

export type PaymentMethod = 'transfer' | 'cash' | 'card' | 'other';

export interface PaymentLine {
  id: string;
  method: PaymentMethod;
  label: string;
  amount: number; // Naira
}

export interface Reconciliation {
  date: string; // YYYY-MM-DD (local day)
  lines: PaymentLine[];
  updatedAt: string; // ISO
}

export interface ExportProfile {
  eventName: string;
  preparedBy: string;
  note: string;
}

export interface ProfitSplitRow {
  id: string;
  name: string;
  percent: number; // 0-100
}

export interface ProfitSplit {
  basisAmount: number;
  rows: ProfitSplitRow[];
  updatedAt: string; // ISO
}

export interface AppState {
  version: 4;
  deviceId: string;
  nextSaleNo: number;
  products: Product[];
  sales: Sale[];
  costSheets: Record<string, CostSheet>;
  reconciliations: Record<string, Reconciliation>; // keyed by date
  exportProfile: ExportProfile;
  profitSplit: ProfitSplit;
  lastSyncedAt: string | null;
}
