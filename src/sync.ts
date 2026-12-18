import type { AppState, CostSheet, ProductId, Sale } from './types';
import { getSupabase, supabaseConfigured } from './supabase';
import { mergeCostSheets, mergeSales, nextSaleNumber } from './storage';
import { PRODUCTS } from './products';

export type SyncResult = { ok: true; state: AppState; message: string } | { ok: false; message: string };

function toSaleRow(s: Sale) {
  return {
    id: s.id,
    sale_no: s.saleNo,
    timestamp: s.timestamp,
    items: s.items,
    total: s.total,
    device_id: s.deviceId,
    deleted: !!s.deleted,
  };
}

function fromSaleRow(r: any): Sale {
  return {
    id: String(r.id),
    saleNo: Number(r.sale_no) || 0,
    timestamp: String(r.timestamp),
    items: Array.isArray(r.items) ? r.items : [],
    total: Number(r.total) || 0,
    deviceId: String(r.device_id || ''),
    deleted: !!r.deleted,
  };
}

function toCostRow(c: CostSheet) {
  return {
    product_id: c.productId,
    units_produced: c.unitsProduced,
    elements: c.elements,
    updated_at: c.updatedAt,
  };
}

function fromCostRow(r: any): CostSheet {
  return {
    productId: r.product_id as ProductId,
    unitsProduced: Number(r.units_produced) || 0,
    elements: Array.isArray(r.elements) ? r.elements : [],
    updatedAt: String(r.updated_at || new Date().toISOString()),
  };
}

export async function syncNow(local: AppState): Promise<SyncResult> {
  if (!supabaseConfigured) {
    return { ok: false, message: 'Sync not configured. Add Supabase keys in .env (see README).' };
  }
  const sb = getSupabase();
  if (!sb) return { ok: false, message: 'Sync not configured.' };

  try {
    // 1) Push local sales
    if (local.sales.length > 0) {
      const { error: upErr } = await sb.from('sales').upsert(local.sales.map(toSaleRow), { onConflict: 'id' });
      if (upErr) throw new Error('Push sales failed: ' + upErr.message);
    }

    // 2) Push local cost sheets
    const costRows = PRODUCTS.map((p) => toCostRow(local.costSheets[p.id]));
    const { error: costErr } = await sb.from('cost_sheets').upsert(costRows, { onConflict: 'product_id' });
    if (costErr) throw new Error('Push costs failed: ' + costErr.message);

    // 3) Pull remote sales
    const { data: remoteSalesData, error: rsErr } = await sb.from('sales').select('*');
    if (rsErr) throw new Error('Pull sales failed: ' + rsErr.message);
    const remoteSales: Sale[] = (remoteSalesData || []).map(fromSaleRow);

    // 4) Pull remote cost sheets
    const { data: remoteCostData, error: rcErr } = await sb.from('cost_sheets').select('*');
    if (rcErr) throw new Error('Pull costs failed: ' + rcErr.message);
    const remoteCosts: Partial<Record<ProductId, CostSheet>> = {};
    for (const r of remoteCostData || []) {
      const c = fromCostRow(r);
      remoteCosts[c.productId] = c;
    }

    const mergedSales = mergeSales(local.sales, remoteSales);
    const mergedCosts = mergeCostSheets(local.costSheets, remoteCosts);
    const merged: AppState = {
      ...local,
      sales: mergedSales,
      costSheets: mergedCosts,
      nextSaleNo: Math.max(nextSaleNumber({ ...local, sales: mergedSales }), local.nextSaleNo),
      lastSyncedAt: new Date().toISOString(),
    };

    return { ok: true, state: merged, message: `Synced (${mergedSales.filter(s=>!s.deleted).length} sales)` };
  } catch (e: any) {
    return { ok: false, message: e?.message || 'Sync failed' };
  }
}
