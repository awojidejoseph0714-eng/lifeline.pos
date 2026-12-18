import { useEffect, useMemo, useState } from 'react';
import './styles.css';
import type { AppState, CartItem, CostElement, CostSheet, ProductId, Sale } from './types';
import { PRODUCTS, formatDateTime, formatNaira, formatTime, isSameLocalDay, lineTotal, todayKey } from './products';
import { loadState, newId, nextSaleNumber, saveState } from './storage';
import { supabaseConfigured } from './supabase';
import { syncNow } from './sync';

type View = 'sell' | 'report' | 'costs';

function emptyCart(): Record<ProductId, number> {
  return { zobo: 0, puffpuff: 0, popcorn: 0, water: 0 };
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [view, setView] = useState<View>('sell');
  const [settingsOpen, setSettingsOpen] = useState(false);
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
    const t = setTimeout(() => setNotice(null), 2400);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSettingsOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen]);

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
    setConfirmClear(false);
    setNotice(`Sale #${saleNo} saved · ${formatNaira(sale.total)}`);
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
    setNotice(`Sale #${last.saleNo} undone`);
  }

  function deleteSale(id: string) {
    const sale = state.sales.find((s) => s.id === id);
    if (!sale || sale.deleted) return;
    if (!window.confirm(`Delete sale #${sale.saleNo} (${formatNaira(sale.total)})? This removes it from reports.`)) return;
    setState((s) => ({
      ...s,
      sales: s.sales.map((x) => (x.id === id ? { ...x, deleted: true } : x)),
    }));
    setNotice(`Sale #${sale.saleNo} deleted`);
  }

  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    setNotice('Syncing…');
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
  const reportSalesAllForRange = useMemo(() => {
    return reportRange === 'today' ? activeSales.filter((s) => isSameLocalDay(s.timestamp, today)) : activeSales;
  }, [activeSales, reportRange, today]);

  const visibleSales = useMemo(() => {
    return [...reportSalesAllForRange].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [reportSalesAllForRange]);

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

  function openView(next: View) {
    setView(next);
    setSettingsOpen(false);
  }

  return (
    <div className="app">
      <header className="header">
        <div className="brand" onClick={() => setView('sell')} role="button" tabIndex={0}>
          <div className="brand-mark" aria-hidden="true">
            <span className="brand-dot" />
          </div>
          <div>
            <div className="brand-title">Event POS</div>
            <div className="brand-sub">{view === 'sell' ? 'Ready to sell' : view === 'report' ? 'Sales report' : 'Costs & profit'}</div>
          </div>
        </div>
        <button className="btn btn-ghost settings-btn" onClick={() => setSettingsOpen(true)} aria-label="Open settings">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" stroke="currentColor" strokeWidth="1.7"/>
            <path d="M4.5 12a7.5 7.5 0 0 1 .1-1.2l-2.1-1.7 1.8-3.1 2.5 1a7.6 7.6 0 0 1 2.1-1.2l.4-2.7h3.6l.4 2.7c.8.3 1.5.7 2.1 1.2l2.5-1 1.8 3.1-2.1 1.7a7.7 7.7 0 0 1 0 2.4l2.1 1.7-1.8 3.1-2.5-1a7.6 7.6 0 0 1-2.1 1.2l-.4 2.7H9.3l-.4-2.7a7.6 7.6 0 0 1-2.1-1.2l-2.5 1-1.8-3.1 2.1-1.7A7.5 7.5 0 0 1 4.5 12Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/>
          </svg>
          <span className="settings-label">Settings</span>
        </button>
      </header>

      {notice && <div className="notice" role="status"><span className="notice-dot" />{notice}</div>}

      {view === 'sell' && (
        <main className="sell-layout">
          <section className="products" aria-label="Products">
            {PRODUCTS.map((p) => {
              const qty = cart[p.id] || 0;
              const lt = lineTotal(p.id, qty);
              return (
                <div key={p.id} className={`product-card ${qty > 0 ? 'has-qty' : ''}`}>
                  <button className="product-hit" onClick={() => bump(p.id, 1)} aria-label={`Add one ${p.name}`}>
                    <div className="product-top">
                      <div className="product-name">{p.name}</div>
                      {qty > 0 && <div className="qty-badge">{qty}</div>}
                    </div>
                    <div className="product-price">{p.priceLabel}</div>
                    <div className="product-tap">Tap to add</div>
                  </button>
                  <div className="stepper">
                    <button className="step-btn" onClick={() => bump(p.id, -1)} aria-label={`Remove one ${p.name}`}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
                    </button>
                    <input
                      className="qty-input"
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={qty}
                      onChange={(e) => setQty(p.id, Number(e.target.value))}
                      aria-label={`${p.name} quantity`}
                    />
                    <button className="step-btn step-btn-plus" onClick={() => bump(p.id, 1)} aria-label={`Add one ${p.name}`}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
                    </button>
                  </div>
                  <div className="line-total">{qty > 0 ? formatNaira(lt) : <span className="muted">₦0</span>}</div>
                </div>
              );
            })}
          </section>

          <section className="order-panel" aria-label="Current order">
            <div className="order-header">
              <div>
                <p className="eyebrow">Current order</p>
                <div className="order-sub">{cartCount} item{cartCount === 1 ? '' : 's'}</div>
              </div>
              <div className="order-total-wrap">
                <span className="order-total-label">Total</span>
                <div className="order-total">{formatNaira(cartTotal)}</div>
              </div>
            </div>

            <div className="order-lines">
              {cartItems.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-icon" aria-hidden="true"><span /></div>
                  <p className="empty-title">No items yet</p>
                  <p className="empty-text">Tap a product to start an order.</p>
                </div>
              ) : (
                cartItems.map((it) => (
                  <div key={it.productId} className="order-line">
                    <span className="order-line-name">{it.name} <span className="muted">× {it.qty}</span></span>
                    <span className="order-line-amt">{formatNaira(it.lineTotal)}</span>
                  </div>
                ))
              )}
            </div>

            <button className="btn btn-primary btn-huge" onClick={completeSale} disabled={cartItems.length === 0}>
              <span>Complete sale</span>
              <span className="btn-total">{formatNaira(cartTotal)}</span>
            </button>

            <div className="order-actions">
              {!confirmClear ? (
                <button className="btn btn-secondary" onClick={() => setConfirmClear(true)} disabled={cartItems.length === 0}>Clear cart</button>
              ) : (
                <button className="btn btn-secondary btn-confirm" onClick={clearCart}>Tap to confirm clear</button>
              )}
              <button className="btn btn-secondary" onClick={undoLastSale}>Undo last sale</button>
            </div>
            <p className="hint">Each sale is saved with an ID and timestamp.</p>
          </section>
        </main>
      )}

      {view === 'report' && (
        <main className="page-layout">
          <div className="page-top">
            <button className="btn btn-ghost back-btn" onClick={() => setView('sell')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 19l-7-7 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
              Back
            </button>
            <div className="page-heading">
              <p className="eyebrow">Overview</p>
              <h1 className="page-title">Sales report</h1>
            </div>
            <div className="segmented">
              <button className={`seg ${reportRange === 'today' ? 'active' : ''}`} onClick={() => setReportRange('today')}>Today</button>
              <button className={`seg ${reportRange === 'all' ? 'active' : ''}`} onClick={() => setReportRange('all')}>All time</button>
            </div>
          </div>

          <div className="summary-grid">
            <div className="summary-card accent">
              <div className="summary-label">Total revenue</div>
              <div className="summary-value">{formatNaira(totals.revenue)}</div>
              <div className="summary-meta">{reportRange === 'today' ? today : 'All recorded sales'}</div>
            </div>
            <div className="summary-card">
              <div className="summary-label">Orders</div>
              <div className="summary-value">{totals.orders}</div>
              <div className="summary-meta">Completed sales</div>
            </div>
            <div className="summary-card">
              <div className="summary-label">Items sold</div>
              <div className="summary-value">{totals.items}</div>
              <div className="summary-meta">Across all products</div>
            </div>
          </div>

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">Totals per product</h2>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Product</th><th className="num">Qty sold</th><th className="num">Revenue</th></tr>
                </thead>
                <tbody>
                  {PRODUCTS.map((p) => (
                    <tr key={p.id}>
                      <td className="product-cell"><span className="cell-dot" />{p.name}</td>
                      <td className="num">{totals.perProduct[p.id].qty}</td>
                      <td className="num strong">{formatNaira(totals.perProduct[p.id].revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">Sales per customer</h2>
              <span className="panel-count">{visibleSales.length}</span>
            </div>
            {visibleSales.length === 0 ? (
              <div className="empty-inline">No sales yet.</div>
            ) : (
              <div className="sales-list">
                {visibleSales.map((s) => (
                  <div key={s.id} className="sale-row">
                    <div className="sale-main">
                      <div className="sale-id">#{s.saleNo} <span className="sale-time">{formatDateTime(s.timestamp)}</span></div>
                      <div className="sale-items">
                        {s.items.map((it) => `${it.name} ×${it.qty}`).join(', ')}
                      </div>
                    </div>
                    <div className="sale-right">
                      <div className="sale-total">{formatNaira(s.total)}</div>
                      <button className="btn-link-danger" onClick={() => deleteSale(s.id)}>Delete</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </main>
      )}

      {view === 'costs' && (
        <main className="page-layout">
          <div className="page-top">
            <button className="btn btn-ghost back-btn" onClick={() => setView('sell')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 19l-7-7 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
              Back
            </button>
            <div className="page-heading">
              <p className="eyebrow">Production</p>
              <h1 className="page-title">Costs & profit</h1>
            </div>
            <div className="segmented">
              <button className={`seg ${reportRange === 'today' ? 'active' : ''}`} onClick={() => setReportRange('today')}>Today</button>
              <button className={`seg ${reportRange === 'all' ? 'active' : ''}`} onClick={() => setReportRange('all')}>All time</button>
            </div>
          </div>

          {PRODUCTS.map((p) => {
            const sheet = state.costSheets[p.id];
            const totalCost = sheet.elements.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
            const unitsProduced = sheet.unitsProduced || 0;
            const costPerUnit = unitsProduced > 0 ? totalCost / unitsProduced : 0;
            const basePrice = p.unitPrice;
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
                    <p className="eyebrow">Product</p>
                    <h2 className="panel-title panel-title-lg">{p.name}</h2>
                    <div className="muted small">Base price {formatNaira(basePrice)} / {p.unit}{p.id === 'water' ? ' · 3 for ₦100' : ''}</div>
                  </div>
                  <div className={`profit-pill ${eventProfit < 0 ? 'neg' : 'pos'}`}>
                    <span className="profit-pill-label">Event profit</span>
                    <span className="profit-pill-value">{formatNaira(eventProfit)}</span>
                  </div>
                </div>

                <div className="cost-grid">
                  <label className="field">
                    <span className="field-label">Units produced</span>
                    <input
                      className="input"
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={unitsProduced}
                      onChange={(e) => setUnitsProduced(p.id, Number(e.target.value))}
                      placeholder="0"
                    />
                  </label>
                  <div className="field">
                    <span className="field-label">Total production cost</span>
                    <div className="field-value">{formatNaira(totalCost)}</div>
                  </div>
                  <div className="field">
                    <span className="field-label">Cost per produced unit</span>
                    <div className="field-value">{unitsProduced > 0 ? formatNaira(costPerUnit) : <span className="muted">—</span>}</div>
                  </div>
                  <div className="field">
                    <span className="field-label">Profit per unit (base)</span>
                    <div className={`field-value ${unitsProduced > 0 ? (profitPerUnit < 0 ? 'neg-text' : 'pos-text') : ''}`}>
                      {unitsProduced > 0 ? formatNaira(profitPerUnit) : <span className="muted">—</span>}
                    </div>
                  </div>
                </div>

                <div className="elements">
                  <div className="elements-head">
                    <span className="field-label">Cost elements</span>
                    <button className="btn btn-secondary btn-small" onClick={() => addCostElement(p.id)}>+ Add element</button>
                  </div>
                  {sheet.elements.length === 0 ? (
                    <div className="empty-inline">No cost elements yet. Add ingredients or materials.</div>
                  ) : (
                    <div className="elements-list">
                      {sheet.elements.map((el) => (
                        <div key={el.id} className="element-row">
                          <input
                            className="input"
                            type="text"
                            placeholder="Element name"
                            value={el.name}
                            onChange={(e) => changeCostElement(p.id, el.id, { name: e.target.value })}
                          />
                          <input
                            className="input input-amount"
                            type="number"
                            min={0}
                            inputMode="numeric"
                            placeholder="Amount (₦)"
                            value={el.amount === 0 ? '' : el.amount}
                            onChange={(e) => changeCostElement(p.id, el.id, { amount: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                          />
                          <button className="btn-link-danger" onClick={() => removeCostElement(p.id, el.id)}>Remove</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="cost-stats">
                  <div className="stat"><span className="stat-label">Units sold ({reportRange})</span><strong className="stat-value">{soldQty}</strong></div>
                  <div className="stat"><span className="stat-label">Revenue ({reportRange})</span><strong className="stat-value">{formatNaira(revenue)}</strong></div>
                  <div className="stat"><span className="stat-label">Actual avg selling price</span><strong className="stat-value">{soldQty > 0 ? formatNaira(avgSellingPrice) : '—'}</strong></div>
                  <div className="stat"><span className="stat-label">Actual profit / sold unit</span><strong className={`stat-value ${soldQty > 0 && unitsProduced > 0 ? (actualProfitPerSold < 0 ? 'neg-text' : 'pos-text') : ''}`}>{soldQty > 0 && unitsProduced > 0 ? formatNaira(actualProfitPerSold) : '—'}</strong></div>
                </div>
                {p.id === 'water' && <p className="hint">Water sells at ₦50 each or 3 for ₦100, so actual average price can vary with the mix.</p>}
              </section>
            );
          })}
        </main>
      )}

      {settingsOpen && (
        <div className="modal-backdrop" onClick={() => setSettingsOpen(false)} role="presentation">
          <div className="modal" role="dialog" aria-modal="true" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
            <div className="modal-handle" aria-hidden="true" />
            <div className="modal-head">
              <div>
                <p className="eyebrow">Workspace</p>
                <h2 className="modal-title">Settings</h2>
              </div>
              <button className="btn btn-ghost icon-btn" onClick={() => setSettingsOpen(false)} aria-label="Close settings">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
              </button>
            </div>

            <div className="modal-actions">
              <button className="modal-action" onClick={() => openView('report')}>
                <div className="modal-action-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M5 19V9m7 10V5m7 14v-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
                </div>
                <div className="modal-action-text">
                  <span className="modal-action-title">Report</span>
                  <span className="modal-action-desc">Revenue, product totals, customer sales</span>
                </div>
                <svg className="modal-action-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </button>

              <button className="modal-action" onClick={() => openView('costs')}>
                <div className="modal-action-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M8 7h9m-9 5h9m-9 5h5M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
                </div>
                <div className="modal-action-text">
                  <span className="modal-action-title">Costs & profit</span>
                  <span className="modal-action-desc">Production cost, margin, event profit</span>
                </div>
                <svg className="modal-action-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </button>

              <div className="modal-divider" />

              <button className="modal-action" onClick={handleSync} disabled={syncing}>
                <div className="modal-action-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M7 7h11l-3-3m2 13H6l3 3M20 7v5M4 17v-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </div>
                <div className="modal-action-text">
                  <span className="modal-action-title">{syncing ? 'Syncing…' : 'Sync now'}</span>
                  <span className="modal-action-desc">
                    {supabaseConfigured
                      ? (state.lastSyncedAt ? `Last synced ${formatTime(state.lastSyncedAt)}` : 'Multi-device sync is ready')
                      : 'Local only (add Supabase keys to enable)'}
                  </span>
                </div>
                <span className={`status-pill ${supabaseConfigured ? 'on' : ''}`}>{supabaseConfigured ? 'On' : 'Off'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="footer">
        <span>Saved on this device</span>
        <span className="footer-dot" aria-hidden="true" />
        <span>{activeSales.length} sale{activeSales.length === 1 ? '' : 's'} recorded</span>
      </footer>
    </div>
  );
}
