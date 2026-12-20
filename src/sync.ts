import type { AppState, CostSheet, Product, Reconciliation, Sale } from './types';
import { authEnabled, getSupabase, supabaseConfigured } from './supabase';
import { mergeCostSheets, mergeProducts, mergeReconciliations, mergeSales, nextSaleNumber } from './storage';
import { normalizeProduct } from './products';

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
    productId: String(r.product_id),
    unitsProduced: Number(r.units_produced) || 0,
    elements: Array.isArray(r.elements) ? r.elements : [],
    updatedAt: String(r.updated_at || new Date().toISOString()),
  };
}

function toProductRow(p: Product) {
  return {
    id: p.id,
    name: p.name,
    unit: p.unit,
    unit_price: p.unitPrice,
    bundle_qty: p.bundleQty ?? null,
    bundle_price: p.bundlePrice ?? null,
    updated_at: new Date().toISOString(),
  };
}

function fromProductRow(r: any): Product {
  return normalizeProduct({
    id: String(r.id),
    name: String(r.name || ''),
    unit: String(r.unit || 'piece'),
    unitPrice: Number(r.unit_price) || 0,
    bundleQty: r.bundle_qty == null ? undefined : Number(r.bundle_qty),
    bundlePrice: r.bundle_price == null ? undefined : Number(r.bundle_price),
  });
}

function toReconRow(r: Reconciliation) {
  return {
    date: r.date,
    lines: r.lines,
    updated_at: r.updatedAt,
  };
}

function fromReconRow(r: any): Reconciliation | null {
  const date = typeof r.date === 'string' ? r.date : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const lines = Array.isArray(r.lines) ? r.lines.map((l: any) => ({
    id: String(l?.id || ''),
    method: (['transfer', 'cash', 'card', 'other'].includes(l?.method) ? l.method : 'other'),
    label: typeof l?.label === 'string' ? l.label : '',
    amount: Math.max(0, Math.floor(Number(l?.amount) || 0)),
  })) : [];
  return { date, lines, updatedAt: typeof r.updated_at === 'string' ? r.updated_at : new Date().toISOString() };
}

export async function syncNow(local: AppState): Promise<SyncResult> {
  if (!supabaseConfigured) {
    return { ok: false, message: 'Sync not configured. Add Supabase keys in .env (see README).' };
  }
  if (!authEnabled) {
    return { ok: false, message: 'Sync needs sign-in. Set VITE_AUTH_ENABLED=true to turn it on.' };
  }
  const sb = await getSupabase();
  if (!sb) return { ok: false, message: 'Sync not configured.' };

  const { data: authData, error: authError } = await sb.auth.getUser();
  if (authError || !authData.user) {
    return { ok: false, message: 'Sign in before syncing.' };
  }

  try {
    // Push products
    if (local.products.length > 0) {
      const { error } = await sb.from('products').upsert(local.products.map(toProductRow), { onConflict: 'id' });
      // If products table doesn't exist yet (older schema), don't fail the whole sync.
      if (error && !/relation .*products.* does not exist/i.test(error.message)) {
        // ignore missing-table for backward compat; otherwise surface
        // but also ignore schema cache errors gently
        if (!/Could not find the table/i.test(error.message)) throw new Error('Push products failed: ' + error.message);
      }
    }

    // Push sales
    if (local.sales.length > 0) {
      const { error: upErr } = await sb.from('sales').upsert(local.sales.map(toSaleRow), { onConflict: 'id' });
      if (upErr) throw new Error('Push sales failed: ' + upErr.message);
    }

    // Push cost sheets
    const costRows = Object.values(local.costSheets).map(toCostRow);
    if (costRows.length > 0) {
      const { error: costErr } = await sb.from('cost_sheets').upsert(costRows, { onConflict: 'product_id' });
      if (costErr) throw new Error('Push costs failed: ' + costErr.message);
    }

    // Push reconciliations (cash up)
    const reconRows = Object.values(local.reconciliations || {}).map(toReconRow);
    if (reconRows.length > 0) {
      const { error: recErr } = await sb.from('reconciliations').upsert(reconRows, { onConflict: 'date' });
      if (recErr && !/relation .*reconciliations.* does not exist/i.test(recErr.message) && !/Could not find the table/i.test(recErr.message)) {
        throw new Error('Push cash-up failed: ' + recErr.message);
      }
    }

    // Pull remote sales
    const { data: remoteSalesData, error: rsErr } = await sb.from('sales').select('*');
    if (rsErr) throw new Error('Pull sales failed: ' + rsErr.message);
    const remoteSales: Sale[] = (remoteSalesData || []).map(fromSaleRow);

    // Pull remote cost sheets
    const { data: remoteCostData, error: rcErr } = await sb.from('cost_sheets').select('*');
    if (rcErr) throw new Error('Pull costs failed: ' + rcErr.message);
    const remoteCosts: Record<string, CostSheet> = {};
    for (const r of remoteCostData || []) {
      const c = fromCostRow(r);
      remoteCosts[c.productId] = c;
    }

    // Pull remote reconciliations (optional / backward compat)
    let remoteRecons: Record<string, Reconciliation> = {};
    const { data: remoteReconData, error: rrErr } = await sb.from('reconciliations').select('*');
    if (!rrErr && Array.isArray(remoteReconData)) {
      for (const r of remoteReconData) {
        const rec = fromReconRow(r);
        if (rec) remoteRecons[rec.date] = rec;
      }
    }

    // Pull remote products (optional / backward compat)
    let remoteProducts: Product[] = [];
    const { data: remoteProductsData, error: rpErr } = await sb.from('products').select('*');
    if (!rpErr && Array.isArray(remoteProductsData)) {
      remoteProducts = remoteProductsData.map(fromProductRow);
    }

    const mergedSales = mergeSales(local.sales, remoteSales);
    const mergedCosts = mergeCostSheets(local.costSheets, remoteCosts);
    const mergedProducts = remoteProducts.length > 0 ? mergeProducts(local.products, remoteProducts) : local.products;
    const mergedRecons = mergeReconciliations(local.reconciliations || {}, remoteRecons);
    const merged: AppState = {
      ...local,
      products: mergedProducts,
      sales: mergedSales,
      costSheets: mergedCosts,
      reconciliations: mergedRecons,
      nextSaleNo: Math.max(nextSaleNumber({ ...local, sales: mergedSales }), local.nextSaleNo),
      lastSyncedAt: new Date().toISOString(),
    };

    return { ok: true, state: merged, message: `Synced (${mergedSales.filter((s) => !s.deleted).length} sales)` };
  } catch (e: any) {
    return { ok: false, message: e?.message || 'Sync failed' };
  }
}
