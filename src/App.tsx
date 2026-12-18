import { useEffect, useMemo, useState } from 'react';
import './styles.css';
import type { AppState, CartItem, CostElement, CostSheet, ProductId, Sale } from './types';
import { PRODUCTS, PRODUCT_MAP, formatDateTime, formatNaira, formatTime, isSameLocalDay, lineTotal, todayKey } from './products';
import { loadState, mergeSales, newId, nextSaleNumber, saveState } from './storage';
import { supabaseConfigured } from './supabase';
import { syncNow } from './sync';

type Tab = 'sell' | 'report' | 'costs';

function emptyCart(): Record<ProductId, number> {
  return { zobo: 0, puffpuff: 0, popcorn: 0, water: 0 };
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [tab, setTab] = useState<Tab>('sell');
  const [cart, setCart] = useState<Record<ProductId, number>>(emptyCart);
  const [reportRange, setReportRange] = useState<'today' | 'all'>('today');
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    saveState(state);
  }, [state]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 2600);
    return () => clearTimeout(t);
  }, [notice]);

  const cartItems: CartItem[] = useMemo(() => {
    return PRODUCTS.map((p) => {
      const qty = cart[p.id] || 0;
      return { productId: p.id, name: p.name, qty, lineTotal: lineTotal(p.id, qty) };
    }).filter((i) => i.qty > 0);
  }, [cart]);

  const cartTotal = useMemo(() => cartItems.reduce((s, i) => s + i.lineTotal, 0), [cartItems]);
  const cartCount = useMemo(() => cartItems.reduce((s, i) => s + i.qty, 0), [cartItems]);

  function bump(productId: ProductId, delta: number) {
    setCart((c) => {
      const next = Math.max(0, (c[productId] || 0) + delta);
      return { ...c, [productId]: next };
    });
  }

  function setQty(productId: ProductId, value: number) {
    const qty = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    setCart((c) => ({ ...c, [productId]: qty }));
  }

  function clearCart() {
    setCart(emptyCart());
    setConfirmClear(false);
  }

  function completeSale() {
    if (cartItems.length === 0) return;
    const now = new Date().toISOString();
    const saleNo = nextSaleNumber(state);
    const sale: Sale = {
      id: newId(),
      saleNo,
      timestamp: now,
      items: cartItems.map(({ productId, name, qty, lineTotal: lt }) => ({ productId, name, qty, lineTotal: lt })),
      total: cartTotal,
      deviceId: state.deviceId,
      deleted: false,
    };
    setState((s) => ({
      ...s,
      sales: [...s.sales, sale],
      nextSaleNo: saleNo + 1,
    }));
    setCart(emptyCart());
    setNotice(`Saved sale #${saleNo} · ${formatNaira(sale.total)}`);
  }

  function undoLastSale() {
    const active = state.sales.filter((s) => !s.deleted);
    if (active.length === 0) {
      setNotice('No sale to undo');
      return;
    }
    const last = active[active.length - 1];
    if (!window.confirm(`Undo last sale #${last.saleNo} (${formatNaira(last.total)})?`)) return;
    setState((s) => ({
      ...s,
      sales: s.sales.map((x) => (x.id === last.id ? { ...x, deleted: true } : x)),
    }));
    setNotice(`Undone sale #${last.saleNo}`);
  }

  function deleteSale(id: string) {
    const sale = state.sales.find((s) => s.id === id);
    if (!sale || sale.deleted) return;
    if (!window.confirm(`Delete sale #${sale.saleNo} (${formatNaira(sale.total)})? This removes it from reports.`)) return;
    setState((s) => ({
      ...s,
      sales: s.sales.map((x) => (x.id === id ? { ...x, deleted: true } : x)),
    }));
    setNotice(`Deleted sale #${sale.saleNo}`);
  }

  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    setNotice('Syncing...');
    const result = await syncNow(state);
    if (result.ok) {
      setState(result.state);
      setNotice(result.message);
    } else {
      setNotice(result.message);
    }
    setSyncing(false);
  }

  function updateCostSheet(productId: ProductId, updater: (c: CostSheet) => CostSheet) {
    setState((s) => {
      const current = s.costSheets[productId];
      const next = updater(current);
      return {
        ...s,
        costSheets: {
          ...s.costSheets,
          [productId]: { ...next, updatedAt: new Date().toISOString() },
        },
      };
    });
  }

  function addCostElement(productId: ProductId) {
    updateCostSheet(productId, (c) => ({
      ...c,
      elements: [...c.elements, { id: newId(), name: '', amount: 0 }],
    }));
  }

  function changeCostElement(productId: ProductId, elId: string, patch: Partial<CostElement>) {
    updateCostSheet(productId, (c) => ({
      ...c,
      elements: c.elements.map((e) => (e.id === elId ? { ...e, ...patch } : e)),
    }));
  }

  function removeCostElement(productId: ProductId, elId: string) {
    updateCostSheet(productId, (c) => ({
      ...c,
      elements: c.elements.filter((e) => e.id !== elId),
    }));
  }

  function setUnitsProduced(productId: ProductId, value: number) {
    const units = Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    updateCostSheet(productId, (c) => ({ ...c, unitsProduced: units }));
  }

  const activeSales = useMemo(() => state.sales.filter((s) => !s.deleted), [state.sales]);
  const today = todayKey();
  const visibleSales = useMemo(() => {
    const list = reportRange === 'today' ? activeSales.filter((s) => isSameLocalDay(s.timestamp, today)) : activeSales;
    return [...list].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [activeSales, reportRange, today]);

  const reportSalesAllForRange = useMemo(() => {
    return reportRange === 'today' ? activeSales.filter((s) => isSameLocalDay(s.timestamp, today)) : activeSales;
  }, [activeSales, reportRange, today]);

  const totals = useMemo(() => {
    const revenue = reportSalesAllForRange.reduce((s, x) => s + x.total, 0);
    const orders = reportSalesAllForRange.length;
    const items = reportSalesAllForRange.reduce((s, x) => s + x.items.reduce((a, i) => a + i.qty, 0), 0);
    const perProduct: Record<ProductId, { qty: number; revenue: number }> = {
      zobo: { qty: 0, revenue: 0 },
      puffpuff: { qty: 0, revenue: 0 },
      popcorn: { qty: 0, revenue: 0 },
      water: { qty: 0, revenue: 0 },
    };
    for (const sale of reportSalesAllForRange) {
      for (const it of sale.items) {
        perProduct[it.productId].qty += it.qty;
        perProduct[it.productId].revenue += it.lineTotal;
      }
    }
    return { revenue, orders, items, perProduct };
  }, [reportSalesAllForRange]);

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <div className="brand-title">Event POS</div>
          <div className="brand-sub">Fast counter · local-first</div>
        </div>
        <div className="header-actions">
          <div className={`sync-status ${supabaseConfigured ? '' : 'muted'}`}>
            {supabaseConfigured ? (state.lastSyncedAt ? `Synced ${formatTime(state.lastSyncedAt)}` : 'Not synced') : 'Local only'}
          </div>
          <button className="btn btn-secondary btn-small" onClick={handleSync} disabled={syncing}>
            {syncing ? 'Syncing…' : 'Sync'}
          </button>
        </div>
      </header>

      <nav className="tabs">
        <button className={`tab ${tab === 'sell' ? 'active' : ''}`} onClick={() => setTab('sell')}>Sell</button>
        <button className={`tab ${tab === 'report' ? 'active' : ''}`} onClick={() => setTab('report')}>Report</button>
        <button className={`tab ${tab === 'costs' ? 'active' : ''}`} onClick={() => setTab('costs')}>Costs / Profit</button>
      </nav>

      {notice && <div className="notice" role="status">{notice}</div>}

      {tab === 'sell' && (
        <main className="sell-layout">
          <section className="products">
            {PRODUCTS.map((p) => {
              const qty = cart[p.id] || 0;
              const lt = lineTotal(p.id, qty);
              return (
                <div key={p.id} className={`product-card ${qty > 0 ? 'has-qty' : ''}`}>
                  <button className="product-hit" onClick={() => bump(p.id, 1)} aria-label={`Add one ${p.name}`}>
                    <div className="product-name">{p.name}</div>
                    <div className="product-price">{p.priceLabel}</div>
                    <div className="product-tap">Tap to +1</div>
                  </button>
                  <div className="stepper">
                    <button className="step-btn" onClick={() => bump(p.id, -1)} aria-label={`Remove one ${p.name}`}>−</button>
                    <input
                      className="qty-input"
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={qty}
                      onChange={(e) => setQty(p.id, Number(e.target.value))}
                      aria-label={`${p.name} quantity`}
                    />
                    <button className="step-btn step-btn-plus" onClick={() => bump(p.id, 1)} aria-label={`Add one ${p.name}`}>+</button>
                  </div>
                  <div className="line-total">{qty > 0 ? formatNaira(lt) : <span className="muted">—</span>}</div>
                </div>
              );
            })}
          </section>

          <section className="order-panel">
            <div className="order-header">
              <div>
                <div className="order-title">Current order</div>
                <div className="order-sub">{cartCount} item{cartCount === 1 ? '' : 's'}</div>
              </div>
              <div className="order-total">{formatNaira(cartTotal)}</div>
            </div>

            <div className="order-lines">
              {cartItems.length === 0 ? (
                <div className="empty">No items yet. Tap a product to add.</div>
              ) : (
                cartItems.map((it) => (
                  <div key={it.productId} className="order-line">
                    <span className="order-line-name">{it.name} <span className="muted">x{it.qty}</span></span>
                    <span className="order-line-amt">{formatNaira(it.lineTotal)}</span>
                  </div>
                ))
              )}
            </div>

            <button className="btn btn-primary btn-huge" onClick={completeSale} disabled={cartItems.length === 0}>
              Complete sale · {formatNaira(cartTotal)}
            </button>

            <div className="order-actions">
              {!confirmClear ? (
                <button className="btn btn-secondary" onClick={() => setConfirmClear(true)} disabled={cartItems.length === 0}>Clear cart</button>
              ) : (
                <button className="btn btn-danger" onClick={clearCart}>Tap again to clear</button>
              )}
              <button className="btn btn-secondary" onClick={undoLastSale}>Undo last sale</button>
            </div>
            <div className="hint">Each completed sale is saved with an auto ID and timestamp.</div>
          </section>
        </main>
      )}

      {tab === 'report' && (
        <main className="report-layout">
          <div className="report-top">
            <div className="segmented">
              <button className={`seg ${reportRange === 'today' ? 'active' : ''}`} onClick={() => setReportRange('today')}>Today</button>
              <button className={`seg ${reportRange === 'all' ? 'active' : ''}`} onClick={() => setReportRange('all')}>All time</button>
            </div>
            <div className="muted small">{reportRange === 'today' ? `Showing ${today}` : 'Showing all records on this device/synced'}</div>
          </div>

          <div className="summary-grid">
            <div className="summary-card accent">
              <div className="summary-label">Total revenue</div>
              <div className="summary-value">{formatNaira(totals.revenue)}</div>
            </div>
            <div className="summary-card">
              <div className="summary-label">Orders</div>
              <div className="summary-value">{totals.orders}</div>
            </div>
            <div className="summary-card">
              <div className="summary-label">Items sold</div>
              <div className="summary-value">{totals.items}</div>
            </div>
          </div>

          <section className="panel">
            <h2 className="panel-title">Totals per product</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Product</th><th className="num">Qty sold</th><th className="num">Revenue</th></tr>
                </thead>
                <tbody>
                  {PRODUCTS.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="num">{totals.perProduct[p.id].qty}</td>
                      <td className="num">{formatNaira(totals.perProduct[p.id].revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <h2 className="panel-title">Sales per customer</h2>
            {visibleSales.length === 0 ? (
              <div className="empty">No sales yet.</div>
            ) : (
              <div className="sales-list">
                {visibleSales.map((s) => (
                  <div key={s.id} className="sale-row">
                    <div className="sale-main">
                      <div className="sale-id">#{s.saleNo} <span className="muted small">{formatDateTime(s.timestamp)}</span></div>
                      <div className="sale-items muted small">
                        {s.items.map((it) => `${it.name} x${it.qty}`).join(', ')}
                      </div>
                    </div>
                    <div className="sale-right">
                      <div className="sale-total">{formatNaira(s.total)}</div>
                      <button className="btn btn-link-danger" onClick={() => deleteSale(s.id)}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </main>
      )}

      {tab === 'costs' && (
        <main className="costs-layout">
          <div className="report-top">
            <div className="segmented">
              <button className={`seg ${reportRange === 'today' ? 'active' : ''}`} onClick={() => setReportRange('today')}>Today sales</button>
              <button className={`seg ${reportRange === 'all' ? 'active' : ''}`} onClick={() => setReportRange('all')}>All-time sales</button>
            </div>
            <div className="muted small">Profit uses sales in the selected range.</div>
          </div>

          {PRODUCTS.map((p) => {
            const sheet = state.costSheets[p.id];
            const totalCost = sheet.elements.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
            const unitsProduced = sheet.unitsProduced || 0;
            const costPerUnit = unitsProduced > 0 ? totalCost / unitsProduced : 0;
            const basePrice = p.unitPrice; // base selling price per unit
            const profitPerUnit = basePrice - costPerUnit;
            const soldQty = totals.perProduct[p.id].qty;
            const revenue = totals.perProduct[p.id].revenue;
            const eventProfit = revenue - totalCost;
            const avgSellingPrice = soldQty > 0 ? revenue / soldQty : 0;
            const actualProfitPerSold = soldQty > 0 ? avgSellingPrice - costPerUnit : 0;

            return (
              <section key={p.id} className="panel cost-panel">
                <div className="cost-head">
                  <div>
                    <h2 className="panel-title">{p.name}</h2>
                    <div className="muted small">Base price: {formatNaira(basePrice)} / {p.unit}{p.id === 'water' ? ' (bundle: 3 for ₦100)' : ''}</div>
                  </div>
                  <div className={`profit-pill ${eventProfit < 0 ? 'neg' : 'pos'}`}>
                    Event profit: {formatNaira(eventProfit)}
                  </div>
                </div>

                <div className="cost-grid">
                  <label className="field">
                    <span className="field-label">Units produced (yield)</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={unitsProduced}
                      onChange={(e) => setUnitsProduced(p.id, Number(e.target.value))}
                    />
                  </label>
                  <div className="field">
                    <span className="field-label">Total production cost</span>
                    <div className="field-value">{formatNaira(totalCost)}</div>
                  </div>
                  <div className="field">
                    <span className="field-label">Cost per produced unit</span>
                    <div className="field-value">{unitsProduced > 0 ? formatNaira(costPerUnit) : <span className="muted">Enter units produced</span>}</div>
                  </div>
                  <div className="field">
                    <span className="field-label">Profit per unit (base price)</span>
                    <div className={`field-value ${unitsProduced > 0 ? (profitPerUnit < 0 ? 'neg-text' : 'pos-text') : ''}`}>
                      {unitsProduced > 0 ? formatNaira(profitPerUnit) : <span className="muted">—</span>}
                    </div>
                  </div>
                </div>

                <div className="elements">
                  <div className="elements-head">
                    <span className="field-label">Cost elements (manual)</span>
                    <button className="btn btn-secondary btn-small" onClick={() => addCostElement(p.id)}>+ Add element</button>
                  </div>
                  {sheet.elements.length === 0 ? (
                    <div className="empty small">No cost elements yet. Add ingredients/materials (e.g. sugar, oil, cups).</div>
                  ) : (
                    <div className="elements-list">
                      {sheet.elements.map((el) => (
                        <div key={el.id} className="element-row">
                          <input
                            className="input"
                            type="text"
                            placeholder="Element name (e.g. sugar)"
                            value={el.name}
                            onChange={(e) => changeCostElement(p.id, el.id, { name: e.target.value })}
                          />
                          <input
                            className="input input-amount"
                            type="number"
                            min={0}
                            inputMode="numeric"
                            placeholder="Amount"
                            value={el.amount === 0 ? '' : el.amount}
                            onChange={(e) => changeCostElement(p.id, el.id, { amount: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                          />
                          <button className="btn btn-link-danger" onClick={() => removeCostElement(p.id, el.id)}>Remove</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="cost-stats">
                  <div className="stat"><span className="muted">Units sold ({reportRange})</span><strong>{soldQty}</strong></div>
                  <div className="stat"><span className="muted">Revenue ({reportRange})</span><strong>{formatNaira(revenue)}</strong></div>
                  <div className="stat"><span className="muted">Actual avg selling price</span><strong>{soldQty > 0 ? formatNaira(avgSellingPrice) : '—'}</strong></div>
                  <div className="stat"><span className="muted">Actual profit / sold unit</span><strong className={soldQty > 0 && unitsProduced > 0 ? (actualProfitPerSold < 0 ? 'neg-text' : 'pos-text') : ''}>{soldQty > 0 && unitsProduced > 0 ? formatNaira(actualProfitPerSold) : '—'}</strong></div>
                </div>
                {p.id === 'water' && <div className="hint">Water sells at ₦50 each or 3 for ₦100, so the actual average selling price can be below ₦50 depending on sales mix.</div>}
              </section>
            );
          })}
        </main>
      )}

      <footer className="footer">
        <span>Data saved on this device{supabaseConfigured ? ' · use Sync for multi-device' : ''}.</span>
      </footer>
    </div>
  );
}
