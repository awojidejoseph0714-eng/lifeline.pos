export type ProductId = 'zobo' | 'puffpuff' | 'popcorn' | 'water';

export interface Product {
  id: ProductId;
  name: string;
  unit: string; // cup, piece, pack
  unitPrice: number; // base selling price per unit (Naira)
  priceLabel: string;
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

export interface AppState {
  version: 1;
  deviceId: string;
  nextSaleNo: number;
  sales: Sale[];
  costSheets: Record<ProductId, CostSheet>;
  lastSyncedAt: string | null;
}
