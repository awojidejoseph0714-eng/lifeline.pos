import { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import './styles.css';
import AuthScreen from './AuthScreen';
import type { AppState, CartItem, CostElement, CostSheet, PaymentLine, PaymentMethod, Product, Reconciliation, Sale } from './types';
import { DEFAULT_PRODUCTS, formatDateTime, formatNaira, formatTime, isSameLocalDay, lineTotalForProduct, makeProductId, normalizeProduct, priceLabel, todayKey } from './products';
import { defaultExportProfile, defaultProfitSplit, defaultReconciliation, downloadBackup, loadState, newId, nextSaleNumber, parseBackup, saveState } from './storage';
import { authEnabled, getSupabase, supabaseConfigured } from './supabase';
import { syncNow } from './sync';

type View = 'sell' | 'report' | 'costs' | 'products' | 'help' | 'cashup';
type NoticeKind = 'ok' | 'error' | 'info';
type Notice = { text: string; kind: NoticeKind };
type SettingsGroup = 'daily' | 'money' | 'setup' | 'data';

function emptyCart(products: Product[]): Record<string, number> {
  const cart: Record<string, number> = {};
  for (const p of products) cart[p.id] = 0;
  return cart;
}

type ExportSection = 'dashboard' | 'sales' | 'cashup' | 'byProduct' | 'costs' | 'profitSplit';

const DEFAULT_EXPORT_SECTIONS: Record<ExportSection, boolean> = {
  dashboard: true,
  sales: true,
  cashup: true,
  byProduct: false,
  costs: true,
  profitSplit: true,
};

function methodLabel(m: PaymentMethod): string {
  if (m === 'transfer') return 'Transfer';
  if (m === 'cash') return 'Cash';
  if (m === 'card') return 'Card / POS';
  return 'Other';
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [view, setView] = useState<View>('sell');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cart, setCart] = useState<Record<string, number>>(() => emptyCart(loadState().products));
  const [reportRange, setReportRange] = useState<'today' | 'all'>('today');
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [openSettingsGroup, setOpenSettingsGroup] = useState<SettingsGroup | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [authSession, setAuthSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(authEnabled && supabaseConfigured);
  const [reportProductFilter, setReportProductFilter] = useState<string | null>(null);
  const [reconDate, setReconDate] = useState<string>(() => todayKey());
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportSections, setExportSections] = useState<Record<ExportSection, boolean>>(DEFAULT_EXPORT_SECTIONS);
  const [exportRange, setExportRange] = useState<'day' | 'all'>('day');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  function notify(text: string, kind: NoticeKind = 'ok') {
    setNotice({ text, kind });
  }

  useEffect(() => {
    const mq = window.matchMedia?.('(display-mode: standalone)');
    const updateInstalled = () => setIsInstalled(Boolean((navigator as any).standalone) || Boolean(mq?.matches));
    updateInstalled();
    const onBeforeInstall = (e: any) => { e.preventDefault(); setInstallPrompt(e); };
    const onInstalled = () => { setIsInstalled(true); setInstallPrompt(null); };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    mq?.addEventListener?.('change', updateInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      mq?.removeEventListener?.('change', updateInstalled);
    };
  }, []);

  async function handleInstallApp() {
    if (!installPrompt) {
      notify('Install not available. Use your browser menu: “Add to Home screen”.', 'info');
      return;
    }
    installPrompt.prompt();
    try { await installPrompt.userChoice; } catch {}
    setInstallPrompt(null);
  }

  useEffect(() => {
    saveState(state);
  }, [state]);

  useEffect(() => {
    if (!authEnabled || !supabaseConfigured) return;

    let mounted = true;
    let unsubscribe: (() => void) | undefined;

    (async () => {
      const sb = await getSupabase();
      if (!mounted) return;
      if (!sb) {
        setAuthSession(null);
        setAuthLoading(false);
        return;
      }

      const { data } = await sb.auth.getSession();
      if (!mounted) return;
      setAuthSession(data.session);
      setAuthLoading(false);

      const { data: authListener } = sb.auth.onAuthStateChange((_event, session) => {
        if (!mounted) return;
        setAuthSession(session);
        setAuthLoading(false);
      });
      unsubscribe = () => authListener.subscription.unsubscribe();
    })();

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), notice.kind === 'error' ? 7000 : 4500);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSettingsOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen]);

  // Keep cart in sync when products change (add/remove)
  useEffect(() => {
    setCart((prev) => {
      const next: Record<string, number> = {};
      for (const p of state.products) next[p.id] = prev[p.id] || 0;
      return next;
    });
  }, [state.products]);

  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of state.products) map.set(p.id, p);
    return map;
  }, [state.products]);

  const cartItems: CartItem[] = useMemo(() => {
    return state.products.map((p) => {
      const qty = cart[p.id] || 0;
      return { productId: p.id, name: p.name, qty, lineTotal: lineTotalForProduct(p, qty) };
    }).filter((i) => i.qty > 0);
  }, [cart, state.products]);

  const cartTotal = useMemo(() => cartItems.reduce((s, i) => s + i.lineTotal, 0), [cartItems]);
  const cartCount = useMemo(() => cartItems.reduce((s, i) => s + i.qty, 0), [cartItems]);

  function bump(productId: string, delta: number) {
    setCart((c) => {
      const next = Math.max(0, (c[productId] || 0) + delta);
      return { ...c, [productId]: next };
    });
  }

  function setQty(productId: string, value: number) {
    const qty = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    setCart((c) => ({ ...c, [productId]: qty }));
  }

  function clearCart() {
    setCart(emptyCart(state.products));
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
    setCart(emptyCart(state.products));
    setConfirmClear(false);
    notify(`Sale #${saleNo} saved · ${formatNaira(sale.total)}`);
  }

  function undoLastSale() {
    const active = state.sales.filter((s) => !s.deleted);
    if (active.length === 0) {
      notify('No sale to undo', 'info');
      return;
    }
    const last = active[active.length - 1];
    if (!window.confirm(`Undo last sale #${last.saleNo} (${formatNaira(last.total)})?`)) return;
    setState((s) => ({
      ...s,
      sales: s.sales.map((x) => (x.id === last.id ? { ...x, deleted: true } : x)),
    }));
    notify(`Sale #${last.saleNo} undone`);
  }

  function deleteSale(id: string) {
    const sale = state.sales.find((s) => s.id === id);
    if (!sale || sale.deleted) return;
    if (!window.confirm(`Delete sale #${sale.saleNo} (${formatNaira(sale.total)})? This removes it from reports.`)) return;
    setState((s) => ({
      ...s,
      sales: s.sales.map((x) => (x.id === id ? { ...x, deleted: true } : x)),
    }));
    notify(`Sale #${sale.saleNo} deleted`);
  }

  async function handleSync() {
    if (syncing) return;
    if (!supabaseConfigured) {
      const message = 'Sync is not set up. The site needs Supabase keys before sync can work.';
      setSyncError(message);
      notify(message, 'error');
      return;
    }
    if (!authEnabled || !authSession) {
      const message = 'Sync is off until sign-in is enabled and you are signed in.';
      setSyncError(message);
      notify(message, 'error');
      return;
    }
    setSyncing(true);
    setSyncError(null);
    notify('Syncing…', 'info');
    const result = await syncNow(state);
    if (result.ok) {
      setState(result.state);
      notify(result.message);
    } else {
      setSyncError(result.message);
      notify(result.message, 'error');
    }
    setSyncing(false);
  }

  async function handleSignOut() {
    const sb = await getSupabase();
    if (!sb) return;
    const { error } = await sb.auth.signOut();
    if (error) {
      notify(error.message || 'Could not sign out.', 'error');
      return;
    }
    setSettingsOpen(false);
    setView('sell');
    notify('Signed out.');
  }

  function updateCostSheet(productId: string, updater: (c: CostSheet) => CostSheet) {
    setState((s) => {
      const current = s.costSheets[productId] || { productId, unitsProduced: 0, elements: [], updatedAt: new Date().toISOString() };
      const next = updater(current);
      return {
        ...s,
        costSheets: {
          ...s.costSheets,
          [productId]: { ...next, productId, updatedAt: new Date().toISOString() },
        },
      };
    });
  }

  function addCostElement(productId: string) {
    updateCostSheet(productId, (c) => ({
      ...c,
      elements: [...c.elements, { id: newId(), name: '', amount: 0 }],
    }));
  }

  function changeCostElement(productId: string, elId: string, patch: Partial<CostElement>) {
    updateCostSheet(productId, (c) => ({
      ...c,
      elements: c.elements.map((e) => (e.id === elId ? { ...e, ...patch } : e)),
    }));
  }

  function removeCostElement(productId: string, elId: string) {
    updateCostSheet(productId, (c) => ({
      ...c,
      elements: c.elements.filter((e) => e.id !== elId),
    }));
  }

  function setUnitsProduced(productId: string, value: number) {
    const units = Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    updateCostSheet(productId, (c) => ({ ...c, unitsProduced: units }));
  }

  function updateProduct(id: string, patch: Partial<Product>) {
    setState((s) => ({
      ...s,
      products: s.products.map((p) => {
        if (p.id !== id) return p;
        const next = { ...p, ...patch, id };
        return {
          ...next,
          name: next.name ?? '',
          unit: next.unit ?? '',
          unitPrice: Math.max(0, Math.floor(Number(next.unitPrice) || 0)),
          bundleQty: next.bundleQty === undefined || next.bundleQty === null || (next.bundleQty as any) === '' ? undefined : Math.max(0, Math.floor(Number(next.bundleQty) || 0)),
          bundlePrice: next.bundlePrice === undefined || next.bundlePrice === null || (next.bundlePrice as any) === '' ? undefined : Math.max(0, Math.floor(Number(next.bundlePrice) || 0)),
        };
      }),
    }));
  }

  function addProduct() {
    const p: Product = { id: makeProductId(), name: 'New product', unit: 'piece', unitPrice: 0 };
    setState((s) => ({
      ...s,
      products: [...s.products, p],
      costSheets: {
        ...s.costSheets,
        [p.id]: { productId: p.id, unitsProduced: 0, elements: [], updatedAt: new Date().toISOString() },
      },
    }));
  }

  function removeProduct(id: string) {
    const p = state.products.find((x) => x.id === id);
    if (!p) return;
    if (state.products.length <= 1) {
      notify('You need at least 1 product', 'info');
      return;
    }
    if (!window.confirm(`Remove "${p.name}"? Past sales will still keep this product's history.`)) return;
    setState((s) => ({
      ...s,
      products: s.products.filter((x) => x.id !== id),
    }));
    setCart((c) => {
      const next = { ...c };
      delete next[id];
      return next;
    });
    notify(`${p.name} removed`);
  }

  function resetProductsToDefault() {
    if (!window.confirm('Reset products to the original 4 (Zobo, Puff-Puff, Pop-corn, Water)? Your sales and cost records will stay.')) return;
    setState((s) => {
      const defaults = DEFAULT_PRODUCTS.map(normalizeProduct);
      const costSheets = { ...s.costSheets };
      for (const p of defaults) {
        if (!costSheets[p.id]) costSheets[p.id] = { productId: p.id, unitsProduced: 0, elements: [], updatedAt: new Date().toISOString() };
      }
      return { ...s, products: defaults, costSheets };
    });
    notify('Products reset to default');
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
    const perProduct: Record<string, { qty: number; revenue: number }> = {};
    for (const p of state.products) perProduct[p.id] = { qty: 0, revenue: 0 };
    for (const sale of reportSalesAllForRange) {
      for (const it of sale.items) {
        if (!perProduct[it.productId]) perProduct[it.productId] = { qty: 0, revenue: 0 };
        perProduct[it.productId].qty += it.qty;
        perProduct[it.productId].revenue += it.lineTotal;
      }
    }
    return { revenue, orders, items, perProduct };
  }, [reportSalesAllForRange, state.products]);

  const filteredSales = useMemo(() => {
    if (!reportProductFilter) return visibleSales;
    return visibleSales.filter((s) => s.items.some((it) => it.productId === reportProductFilter && it.qty > 0));
  }, [visibleSales, reportProductFilter]);

  const filterStats = useMemo(() => {
    if (!reportProductFilter) return null;
    let buyers = 0;
    let qty = 0;
    let revenue = 0;
    for (const s of visibleSales) {
      const match = s.items.filter((it) => it.productId === reportProductFilter);
      if (match.length === 0) continue;
      buyers += 1;
      for (const it of match) {
        qty += it.qty;
        revenue += it.lineTotal;
      }
    }
    const avg = buyers > 0 ? qty / buyers : 0;
    const name = state.products.find((p) => p.id === reportProductFilter)?.name || 'Product';
    return { name, buyers, qty, revenue, avg };
  }, [visibleSales, reportProductFilter, state.products]);

  function toggleProductFilter(id: string) {
    setReportProductFilter((cur) => (cur === id ? null : id));
  }

  function getRecon(date: string): Reconciliation {
    return state.reconciliations[date] || defaultReconciliation(date);
  }

  function updateRecon(date: string, updater: (r: Reconciliation) => Reconciliation) {
    setState((s) => {
      const current = s.reconciliations[date] || defaultReconciliation(date);
      const next = updater(current);
      return { ...s, reconciliations: { ...s.reconciliations, [date]: { ...next, updatedAt: new Date().toISOString() } } };
    });
  }

  function addPaymentLine(date: string) {
    updateRecon(date, (r) => ({ ...r, lines: [...r.lines, { id: newId(), method: 'transfer', label: '', amount: 0 }] }));
  }

  function updatePaymentLine(date: string, lineId: string, patch: Partial<PaymentLine>) {
    updateRecon(date, (r) => ({
      ...r,
      lines: r.lines.map((l) => (l.id === lineId ? { ...l, ...patch, amount: patch.amount !== undefined ? Math.max(0, Math.floor(Number(patch.amount) || 0)) : l.amount } : l)),
    }));
  }

  function removePaymentLine(date: string, lineId: string) {
    updateRecon(date, (r) => {
      const next = r.lines.filter((l) => l.id !== lineId);
      return { ...r, lines: next.length > 0 ? next : r.lines };
    });
  }

  function resetRecon(date: string) {
    if (!window.confirm('Reset this cash-up to the default (Transfer + Cash, zero amounts)?')) return;
    setState((s) => ({ ...s, reconciliations: { ...s.reconciliations, [date]: defaultReconciliation(date) } }));
  }

  function handleBackup() {
    try {
      downloadBackup(state);
      setLastBackupAt(new Date().toISOString());
      notify('Backup downloaded. Check your Downloads folder.');
    } catch (e: any) {
      notify(e?.message || 'Backup failed. Please try again.', 'error');
    }
  }

  async function handleRestore(file: File) {
    try {
      const text = await file.text();
      const restored = parseBackup(text);
      if (!window.confirm('Restore this backup? This will replace the data on this device with the backup.')) return;
      const next = { ...restored, deviceId: state.deviceId };
      setState(next);
      saveState(next);
      setCart(emptyCart(next.products));
      notify(`Backup restored · ${next.sales.filter((s) => !s.deleted).length} sale(s) loaded.`);
      setSettingsOpen(false);
    } catch (e: any) {
      notify('Could not restore backup. Use a Lifeline POS backup file.', 'error');
    }
  }

  function handleClearLocalData() {
    if (!window.confirm('Clear local sales/cash-up/cost data on this device? This cannot be undone. (Products will be kept.)')) return;
    const next: AppState = {
      ...state,
      sales: [],
      reconciliations: {},
      costSheets: Object.fromEntries(state.products.map((p) => [p.id, { productId: p.id, unitsProduced: 0, elements: [], updatedAt: new Date().toISOString() }])),
      nextSaleNo: 1,
      lastSyncedAt: null,
      profitSplit: defaultProfitSplit(),
    };
    setState(next);
    setCart(emptyCart(next.products));
    setConfirmClearAll(false);
    notify('Local data cleared. Products were kept.');
  }

  function updateExportProfile(patch: Partial<import('./types').ExportProfile>) {
    setState((s) => ({ ...s, exportProfile: { ...(s.exportProfile || defaultExportProfile()), ...patch } }));
  }

  function updateProfitSplit(patch: Partial<import('./types').ProfitSplit>) {
    setState((s) => ({ ...s, profitSplit: { ...(s.profitSplit || defaultProfitSplit()), ...patch, updatedAt: new Date().toISOString() } }));
  }

  function setProfitRow(id: string, patch: Partial<import('./types').ProfitSplitRow>) {
    setState((s) => {
      const ps = s.profitSplit || defaultProfitSplit();
      return { ...s, profitSplit: { ...ps, rows: ps.rows.map((r) => r.id === id ? { ...r, ...patch, percent: patch.percent !== undefined ? Math.max(0, Math.min(100, Number(patch.percent) || 0)) : r.percent } : r), updatedAt: new Date().toISOString() } };
    });
  }

  function addProfitRow() {
    setState((s) => {
      const ps = s.profitSplit || defaultProfitSplit();
      return { ...s, profitSplit: { ...ps, rows: [...ps.rows, { id: newId(), name: `Person ${ps.rows.length + 1}`, percent: 0 }], updatedAt: new Date().toISOString() } };
    });
  }

  function removeProfitRow(id: string) {
    setState((s) => {
      const ps = s.profitSplit || defaultProfitSplit();
      const rows = ps.rows.filter((r) => r.id !== id);
      return { ...s, profitSplit: { ...ps, rows: rows.length > 0 ? rows : ps.rows, updatedAt: new Date().toISOString() } };
    });
  }

  const activeRecon = getRecon(reconDate);
  const reconSales = useMemo(() => activeSales.filter((s) => isSameLocalDay(s.timestamp, reconDate)), [activeSales, reconDate]);
  const reconExpected = useMemo(() => reconSales.reduce((sum, s) => sum + s.total, 0), [reconSales]);
  const reconReceived = useMemo(() => activeRecon.lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0), [activeRecon]);
  const reconByMethod = useMemo(() => {
    const out: Record<PaymentMethod, number> = { transfer: 0, cash: 0, card: 0, other: 0 };
    for (const l of activeRecon.lines) out[l.method] = (out[l.method] || 0) + (Number(l.amount) || 0);
    return out;
  }, [activeRecon]);
  const reconDiff = reconReceived - reconExpected;

  function salesForRange(range: 'day' | 'all', day: string): Sale[] {
    const list = range === 'day' ? activeSales.filter((s) => isSameLocalDay(s.timestamp, day)) : activeSales;
    return [...list].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  function totalsForSales(sales: Sale[]) {
    const revenue = sales.reduce((sum, s) => sum + s.total, 0);
    const orders = sales.length;
    const items = sales.reduce((sum, s) => sum + s.items.reduce((a, i) => a + i.qty, 0), 0);
    const perProduct: Record<string, { qty: number; revenue: number }> = {};
    for (const p of state.products) perProduct[p.id] = { qty: 0, revenue: 0 };
    for (const sale of sales) {
      for (const it of sale.items) {
        if (!perProduct[it.productId]) perProduct[it.productId] = { qty: 0, revenue: 0 };
        perProduct[it.productId].qty += it.qty;
        perProduct[it.productId].revenue += it.lineTotal;
      }
    }
    return { revenue, orders, items, perProduct };
  }

  async function exportWorkbook() {
    setExporting(true);
    try {
    const XLSX = await import('xlsx');
    const day = reconDate;
    const range: 'day' | 'all' = exportRange;
    const sales = salesForRange(range, day);
    const t = totalsForSales(sales);
    const recon = getRecon(day);
    const daySales = salesForRange('day', day);
    const dayTotals = totalsForSales(daySales);
    const allSales = salesForRange('all', day);
    const allTotals = totalsForSales(allSales);
    const received = recon.lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
    const byMethod: Record<PaymentMethod, number> = { transfer: 0, cash: 0, card: 0, other: 0 };
    for (const l of recon.lines) byMethod[l.method] = (byMethod[l.method] || 0) + (Number(l.amount) || 0);
    const diff = received - dayTotals.revenue;

    const wb = XLSX.utils.book_new();
    const profile = state.exportProfile || defaultExportProfile();
    const split = state.profitSplit || defaultProfitSplit();

    if (exportSections.dashboard) {
      const rows: (string | number)[][] = [
        [profile.eventName || 'Lifeline POS — Export Dashboard'],
        ['Prepared by', profile.preparedBy || ''],
        ['Note', profile.note || ''],
        ['Generated at', formatDateTime(new Date().toISOString())],
        ['Cash-up date', day],
        ['Sales range (sales sheets)', range === 'day' ? `Selected day (${day})` : 'All time'],
        [],
        ['DAY CASH-UP SUMMARY'],
        ['Expected sales (from records)', dayTotals.revenue],
        ['Total received', received],
        ['Cash at hand (cash received)', byMethod.cash],
        ['Transfer received', byMethod.transfer],
        ['Card/POS received', byMethod.card],
        ['Other received', byMethod.other],
        ['Difference (received - expected)', diff],
        ['Status', diff === 0 ? 'Balanced' : diff > 0 ? 'Surplus' : 'Deficit'],
        [],
        ['SALES SUMMARY (SELECTED DAY)'],
        ['Revenue', dayTotals.revenue],
        ['Orders', dayTotals.orders],
        ['Items sold', dayTotals.items],
        [],
        ['SALES SUMMARY (ALL TIME)'],
        ['Revenue', allTotals.revenue],
        ['Orders', allTotals.orders],
        ['Items sold', allTotals.items],
        [],
        ['COSTS & PROFIT (ALL TIME)'],
        ['Product', 'Units produced', 'Total production cost', 'Cost / unit', 'Base price', 'Profit / unit', 'Sold qty (all time)', 'Sales revenue (all time)', 'Event profit (revenue - production cost)'],
      ];

      let totalProductionCost = 0;
      let totalEventProfit = 0;
      for (const p of state.products) {
        const sheet = state.costSheets[p.id] || { unitsProduced: 0, elements: [], productId: p.id, updatedAt: '' };
        const produced = Number(sheet.unitsProduced) || 0;
        const productionCost = (sheet.elements || []).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
        const costPerUnit = produced > 0 ? productionCost / produced : 0;
        const profitPerUnit = produced > 0 ? p.unitPrice - costPerUnit : 0;
        const soldQty = allTotals.perProduct[p.id]?.qty || 0;
        const revenue = allTotals.perProduct[p.id]?.revenue || 0;
        const eventProfit = revenue - productionCost;
        totalProductionCost += productionCost;
        totalEventProfit += eventProfit;
        rows.push([p.name, produced, productionCost, Number(costPerUnit.toFixed(2)), p.unitPrice, Number(profitPerUnit.toFixed(2)), soldQty, revenue, eventProfit]);
      }
      rows.push([]);
      rows.push(['TOTAL', '', totalProductionCost, '', '', '', allTotals.items, allTotals.revenue, totalEventProfit]);

      rows.push([]);
      rows.push(['PROFIT SPLIT']);
      rows.push(['Amount to split', split.basisAmount || 0]);
      rows.push(['Name', 'Percent (%)', 'Share (Naira)']);
      for (const r of split.rows || []) {
        const share = Math.round(((split.basisAmount || 0) * (Number(r.percent) || 0)) / 100);
        rows.push([r.name || '', Number(r.percent) || 0, share]);
      }

      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 34 }, { wch: 18 }, { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 20 }, { wch: 28 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Dashboard');
    }

    if (exportSections.sales) {
      const rows: (string | number)[][] = [[
        'Sale #', 'Date/Time', 'Items', 'Total (Naira)', 'Payment/Note'
      ]];
      for (const s of sales) {
        rows.push([
          s.saleNo,
          formatDateTime(s.timestamp),
          s.items.map((it) => `${it.name} x${it.qty} (${it.lineTotal})`).join('; '),
          s.total,
          '',
        ]);
      }
      rows.push([]);
      rows.push(['TOTAL', '', '', t.revenue, '']);
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 10 }, { wch: 22 }, { wch: 60 }, { wch: 14 }, { wch: 20 }];
      XLSX.utils.book_append_sheet(wb, ws, range === 'day' ? 'Sales (Day)' : 'Sales (All)');
    }

    if (exportSections.cashup) {
      const rows: (string | number)[][] = [
        ['Cash-up date', day],
        ['Expected sales (from records)', dayTotals.revenue],
        [],
        ['Method', 'Label / Account / POS', 'Amount (Naira)'],
      ];
      for (const l of recon.lines) {
        rows.push([methodLabel(l.method), l.label || '', l.amount]);
      }
      rows.push([]);
      rows.push(['Cash at hand (cash received)', '', byMethod.cash]);
      rows.push(['Transfer received', '', byMethod.transfer]);
      rows.push(['Card/POS received', '', byMethod.card]);
      rows.push(['Other received', '', byMethod.other]);
      rows.push(['Total received', '', received]);
      rows.push(['Difference (received - expected)', '', diff]);
      rows.push(['Status', '', diff === 0 ? 'Balanced' : diff > 0 ? 'Surplus' : 'Deficit']);
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 30 }, { wch: 30 }, { wch: 18 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Cash Up');
    }

    if (exportSections.byProduct) {
      const rows: (string | number)[][] = [[
        'Product', 'Qty sold', 'Revenue (Naira)', `Range (${range === 'day' ? day : 'All time'})`
      ]];
      for (const p of state.products) {
        const row = t.perProduct[p.id] || { qty: 0, revenue: 0 };
        rows.push([p.name, row.qty, row.revenue, '']);
      }
      rows.push([]);
      rows.push(['TOTAL', t.items, t.revenue, '']);
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 24 }, { wch: 12 }, { wch: 16 }, { wch: 24 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Sales by Product');
    }

    if (exportSections.costs) {
      const rows: (string | number)[][] = [[
        'Product', 'Units produced', 'Cost element', 'Amount (Naira)', 'Total production cost', 'Cost / unit', 'Base price', 'Profit / unit', 'Sold qty (all time)', 'Sales revenue (all time)', 'Event profit'
      ]];
      for (const p of state.products) {
        const sheet = state.costSheets[p.id] || { unitsProduced: 0, elements: [], productId: p.id, updatedAt: '' };
        const produced = Number(sheet.unitsProduced) || 0;
        const productionCost = (sheet.elements || []).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
        const costPerUnit = produced > 0 ? productionCost / produced : 0;
        const profitPerUnit = produced > 0 ? p.unitPrice - costPerUnit : 0;
        const soldQty = allTotals.perProduct[p.id]?.qty || 0;
        const revenue = allTotals.perProduct[p.id]?.revenue || 0;
        const eventProfit = revenue - productionCost;
        const elements = sheet.elements && sheet.elements.length > 0 ? sheet.elements : [{ id: '_none', name: '(no cost elements)', amount: 0 }];
        elements.forEach((el, idx) => {
          rows.push([
            idx === 0 ? p.name : '',
            idx === 0 ? produced : '',
            el.name,
            el.amount,
            idx === 0 ? productionCost : '',
            idx === 0 ? Number(costPerUnit.toFixed(2)) : '',
            idx === 0 ? p.unitPrice : '',
            idx === 0 ? Number(profitPerUnit.toFixed(2)) : '',
            idx === 0 ? soldQty : '',
            idx === 0 ? revenue : '',
            idx === 0 ? eventProfit : '',
          ]);
        });
      }
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 18 }, { wch: 14 }, { wch: 24 }, { wch: 14 }, { wch: 18 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 18 }, { wch: 16 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Costs & Profit');
    }

    if (exportSections.profitSplit) {
      const rows: (string | number)[][] = [
        ['Amount to split', split.basisAmount || 0],
        [],
        ['Name', 'Percent (%)', 'Share (Naira)'],
      ];
      let totalPct = 0;
      let totalShare = 0;
      for (const r of split.rows || []) {
        const pct = Number(r.percent) || 0;
        const share = Math.round(((split.basisAmount || 0) * pct) / 100);
        totalPct += pct;
        totalShare += share;
        rows.push([r.name || '', pct, share]);
      }
      rows.push([]);
      rows.push(['TOTAL', totalPct, totalShare]);
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 28 }, { wch: 14 }, { wch: 16 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Profit Split');
    }

    if (wb.SheetNames.length === 0) {
      notify('Pick at least one section to export.', 'error');
      return;
    }

    const name = `lifeline-pos-${range === 'day' ? day : 'all-time'}.xlsx`;
    XLSX.writeFile(wb, name);
    setExportOpen(false);
    notify(`Excel file downloaded · ${wb.SheetNames.length} sheet(s). Check your Downloads folder.`);
    } catch (e: any) {
      notify(e?.message || 'Excel export failed. Please try again.', 'error');
    } finally {
      setExporting(false);
    }
  }

  function openView(next: View) {
    setView(next);
    setSettingsOpen(false);
  }

  if (authEnabled) {
    if (authLoading) return <AuthScreen mode="loading" />;
    if (!supabaseConfigured) return <AuthScreen mode="setup" />;
    if (!authSession) return <AuthScreen mode="login" />;
  }

  const productCount = state.products.length;
  const syncReady = supabaseConfigured && authEnabled && Boolean(authSession);
  const gridClass = productCount <= 1 ? 'products cols-1' : productCount <= 2 ? 'products cols-2' : productCount === 3 ? 'products cols-3' : 'products cols-2';

  const subtitle = view === 'sell' ? 'CCF-NIFES' : view === 'report' ? 'Sales report' : view === 'costs' ? 'Costs & profit' : view === 'products' ? 'Products' : view === 'cashup' ? 'Cash up' : 'Guide';

  return (
    <div className="app">
      <header className="header">
        <div className="brand" onClick={() => setView('sell')} role="button" tabIndex={0}>
          <div className="brand-mark">
            <img src="/lifeline-logo.png" alt="Lifeline logo" className="brand-logo" />
          </div>
          <div>
            <div className="brand-title">Lifeline POS</div>
            <div className="brand-sub">{subtitle}</div>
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

      {notice && (
        <div className={`toast toast-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          <span className="toast-icon" aria-hidden="true">{notice.kind === 'ok' ? '✓' : notice.kind === 'error' ? '!' : 'i'}</span>
          <span className="toast-text">{notice.text}</span>
          <button className="toast-close" onClick={() => setNotice(null)} aria-label="Dismiss message">×</button>
        </div>
      )}

      {view === 'sell' && (
        <main className="sell-layout">
          <section className={gridClass} aria-label="Products">
            {state.products.map((p) => {
              const qty = cart[p.id] || 0;
              const lt = lineTotalForProduct(p, qty);
              return (
                <div key={p.id} className={`product-card ${qty > 0 ? 'has-qty' : ''}`}>
                  <button className="product-hit" onClick={() => bump(p.id, 1)} aria-label={`Add one ${p.name}`}>
                    <div className="product-top">
                      <div className="product-name">{p.name}</div>
                      {qty > 0 && <div className="qty-badge">{qty}</div>}
                    </div>
                    <div className="product-price">{priceLabel(p)}</div>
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
            <p className="hint">Each sale is saved with an ID and time.</p>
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
              <span className="panel-count subtle">Tap a product to filter customers</span>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Product</th><th className="num">Qty sold</th><th className="num">Revenue</th></tr>
                </thead>
                <tbody>
                  {state.products.map((p) => {
                    const row = totals.perProduct[p.id] || { qty: 0, revenue: 0 };
                    const active = reportProductFilter === p.id;
                    return (
                      <tr key={p.id} className={`click-row ${active ? 'active' : ''}`} onClick={() => toggleProductFilter(p.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleProductFilter(p.id); } }} tabIndex={0} role="button" aria-pressed={active}>
                        <td className="product-cell"><span className={`cell-dot ${active ? 'active' : ''}`} />{p.name}{active && <span className="filter-tag">filtered</span>}</td>
                        <td className="num">{row.qty}</td>
                        <td className="num strong">{formatNaira(row.revenue)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {filterStats && (
            <section className="panel filter-summary">
              <div className="panel-head">
                <h2 className="panel-title">{filterStats.name} — customer breakdown</h2>
                <button className="btn btn-secondary btn-small" onClick={() => setReportProductFilter(null)}>Clear filter</button>
              </div>
              <div className="summary-grid filter-stats-grid">
                <div className="summary-card"><div className="summary-label">Buying customers</div><div className="summary-value">{filterStats.buyers}</div><div className="summary-meta">Sales that included this product</div></div>
                <div className="summary-card"><div className="summary-label">Total qty</div><div className="summary-value">{filterStats.qty}</div><div className="summary-meta">{filterStats.name}</div></div>
                <div className="summary-card accent"><div className="summary-label">Avg per buying customer</div><div className="summary-value">{Number.isInteger(filterStats.avg) ? filterStats.avg : filterStats.avg.toFixed(2)}</div><div className="summary-meta">Qty ÷ {filterStats.buyers} customer{filterStats.buyers === 1 ? '' : 's'}</div></div>
              </div>
            </section>
          )}

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">{filterStats ? `Sales per customer — ${filterStats.name}` : 'Sales per customer'}</h2>
              <div className="panel-head-right">
                {filterStats && <button className="btn-link" onClick={() => setReportProductFilter(null)}>Show all</button>}
                <span className="panel-count">{filteredSales.length}</span>
              </div>
            </div>
            {filteredSales.length === 0 ? (
              <div className="empty-inline">{filterStats ? `No customers bought ${filterStats.name} in this period.` : 'No sales yet.'}</div>
            ) : (
              <div className="sales-list">
                {filteredSales.map((s) => {
                  const matched = reportProductFilter ? s.items.filter((it) => it.productId === reportProductFilter) : [];
                  const matchedQty = matched.reduce((a, it) => a + it.qty, 0);
                  const matchedTotal = matched.reduce((a, it) => a + it.lineTotal, 0);
                  return (
                    <div key={s.id} className="sale-row">
                      <div className="sale-main">
                        <div className="sale-id">#{s.saleNo} <span className="sale-time">{formatDateTime(s.timestamp)}</span></div>
                        <div className="sale-items">
                          {s.items.map((it) => `${it.name} ×${it.qty}`).join(', ')}
                        </div>
                        {filterStats && (
                          <div className="sale-filter-note">{filterStats.name}: <strong>×{matchedQty}</strong> <span className="muted">({formatNaira(matchedTotal)})</span></div>
                        )}
                      </div>
                      <div className="sale-right">
                        <div className="sale-total">{formatNaira(s.total)}</div>
                        <button className="btn-link-danger" onClick={() => deleteSale(s.id)}>Delete</button>
                      </div>
                    </div>
                  );
                })}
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

          {state.products.map((p) => {
            const sheet = state.costSheets[p.id] || { productId: p.id, unitsProduced: 0, elements: [], updatedAt: new Date().toISOString() };
            const totalCost = sheet.elements.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
            const unitsProduced = sheet.unitsProduced || 0;
            const costPerUnit = unitsProduced > 0 ? totalCost / unitsProduced : 0;
            const basePrice = p.unitPrice;
            const profitPerUnit = basePrice - costPerUnit;
            const sold = totals.perProduct[p.id] || { qty: 0, revenue: 0 };
            const soldQty = sold.qty;
            const revenue = sold.revenue;
            const eventProfit = revenue - totalCost;
            const avgSellingPrice = soldQty > 0 ? revenue / soldQty : 0;
            const actualProfitPerSold = soldQty > 0 ? avgSellingPrice - costPerUnit : 0;

            return (
              <section key={p.id} className="panel cost-panel">
                <div className="cost-head">
                  <div>
                    <p className="eyebrow">Product</p>
                    <h2 className="panel-title panel-title-lg">{p.name}</h2>
                    <div className="muted small">Base price {formatNaira(basePrice)} / {p.unit || 'unit'}{p.bundleQty && p.bundlePrice ? ` · ${p.bundleQty} for ${formatNaira(p.bundlePrice)}` : ''}</div>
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
                {p.bundleQty && p.bundlePrice && <p className="hint">This product has a bundle deal, so the real average selling price can be different from the base price.</p>}
              </section>
            );
          })}
        </main>
      )}

      {view === 'products' && (
        <main className="page-layout">
          <div className="page-top">
            <button className="btn btn-ghost back-btn" onClick={() => setView('sell')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 19l-7-7 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
              Back
            </button>
            <div className="page-heading">
              <p className="eyebrow">Setup</p>
              <h1 className="page-title">Products</h1>
            </div>
            <div className="page-top-actions">
              <button className="btn btn-secondary" onClick={resetProductsToDefault}>Reset defaults</button>
              <button className="btn btn-primary" onClick={addProduct}>+ Add product</button>
            </div>
          </div>

          <section className="panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Your products</h2>
                <p className="muted small panel-sub">Change names, prices, and bundle deals. Changes save automatically.</p>
              </div>
            </div>

            <div className="products-editor">
              {state.products.map((p, index) => (
                <div key={p.id} className="product-edit-card">
                  <div className="product-edit-head">
                    <div className="product-edit-index">Product {index + 1}</div>
                    <button className="btn-link-danger" onClick={() => removeProduct(p.id)} disabled={state.products.length <= 1}>Remove</button>
                  </div>
                  <div className="product-edit-grid">
                    <label className="field">
                      <span className="field-label">Name</span>
                      <input className="input" type="text" value={p.name} onChange={(e) => updateProduct(p.id, { name: e.target.value })} onBlur={(e) => updateProduct(p.id, { name: e.target.value.trim() || 'Product' })} placeholder="e.g. Zobo" />
                    </label>
                    <label className="field">
                      <span className="field-label">Price per unit (₦)</span>
                      <input className="input" type="number" min={0} inputMode="numeric" value={p.unitPrice === 0 ? '' : p.unitPrice} onChange={(e) => updateProduct(p.id, { unitPrice: e.target.value === '' ? 0 : Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
                    </label>
                    <label className="field">
                      <span className="field-label">Unit name</span>
                      <input className="input" type="text" value={p.unit} onChange={(e) => updateProduct(p.id, { unit: e.target.value })} onBlur={(e) => updateProduct(p.id, { unit: e.target.value.trim() || 'piece' })} placeholder="cup / piece / pack" />
                    </label>
                    <label className="field">
                      <span className="field-label">Bundle quantity (optional)</span>
                      <input className="input" type="number" min={0} inputMode="numeric" value={p.bundleQty ?? ''} onChange={(e) => {
                        const v = e.target.value;
                        updateProduct(p.id, { bundleQty: v === '' ? undefined : Math.max(0, Math.floor(Number(v) || 0)) });
                      }} placeholder="e.g. 3" />
                    </label>
                    <label className="field">
                      <span className="field-label">Bundle price (₦, optional)</span>
                      <input className="input" type="number" min={0} inputMode="numeric" value={p.bundlePrice ?? ''} onChange={(e) => {
                        const v = e.target.value;
                        updateProduct(p.id, { bundlePrice: v === '' ? undefined : Math.max(0, Math.floor(Number(v) || 0)) });
                      }} placeholder="e.g. 100" />
                    </label>
                    <div className="field">
                      <span className="field-label">Preview</span>
                      <div className="price-preview">{priceLabel(normalizeProduct(p))}</div>
                    </div>
                  </div>
                  <p className="hint product-edit-hint">Bundle deal means: when someone buys that quantity, they pay the bundle price (example: 3 for ₦100).</p>
                </div>
              ))}
            </div>
          </section>
        </main>
      )}

      {view === 'cashup' && (() => {
        const allSalesTotals = totalsForSales(activeSales);
        let totalProductionCostAll = 0;
        for (const p of state.products) {
          const sheet = state.costSheets[p.id];
          totalProductionCostAll += (sheet?.elements || []).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
        }
        const eventProfitAll = allSalesTotals.revenue - totalProductionCostAll;
        const ps = state.profitSplit || defaultProfitSplit();
        const basis = ps.basisAmount || 0;
        const splitTotalPct = ps.rows.reduce((sum, r) => sum + (Number(r.percent) || 0), 0);
        return (
        <main className="page-layout">
          <div className="page-top">
            <button className="btn btn-ghost back-btn" onClick={() => setView('sell')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 19l-7-7 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
              Back
            </button>
            <div className="page-heading">
              <p className="eyebrow">End of day</p>
              <h1 className="page-title">Cash up / Reconciliation</h1>
            </div>
            <div className="cashup-top-actions">
              <input className="input date-input" type="date" value={reconDate} onChange={(e) => setReconDate(e.target.value || todayKey())} />
            </div>
          </div>

          <div className="summary-grid">
            <div className="summary-card">
              <div className="summary-label">Expected sales (from records)</div>
              <div className="summary-value">{formatNaira(reconExpected)}</div>
              <div className="summary-meta">{reconDate === today ? 'Today' : reconDate} · {reconSales.length} order{reconSales.length === 1 ? '' : 's'}</div>
            </div>
            <div className="summary-card">
              <div className="summary-label">Total received</div>
              <div className="summary-value">{formatNaira(reconReceived)}</div>
              <div className="summary-meta">Transfer {formatNaira(reconByMethod.transfer)} · Cash {formatNaira(reconByMethod.cash)} · POS {formatNaira(reconByMethod.card)}</div>
            </div>
            <div className={`summary-card ${reconDiff === 0 ? 'accent' : ''}`}>
              <div className="summary-label">{reconDiff === 0 ? 'Balanced' : reconDiff > 0 ? 'Surplus' : 'Deficit'}</div>
              <div className={`summary-value ${reconDiff < 0 ? 'neg-text' : reconDiff > 0 ? 'pos-text' : ''}`}>{formatNaira(Math.abs(reconDiff))}</div>
              <div className="summary-meta">{reconDiff === 0 ? 'Received matches sales' : reconDiff > 0 ? 'Received is more than sales' : 'Received is less than sales'}</div>
            </div>
          </div>

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">Money received</h2>
              <div className="panel-head-right">
                <button className="btn btn-secondary btn-small" onClick={() => addPaymentLine(reconDate)}>+ Add line</button>
                <button className="btn btn-ghost btn-small" onClick={() => resetRecon(reconDate)}>Reset</button>
              </div>
            </div>
            <p className="help-text cashup-intro">Record what you actually received. You can use transfer only, cash only, or any mix. Add more lines if money went to more than one account or POS.</p>
            <div className="recon-lines">
              {activeRecon.lines.map((line, idx) => (
                <div key={line.id} className="recon-line">
                  <div className="recon-line-index">{idx + 1}</div>
                  <label className="field">
                    <span className="field-label">Method</span>
                    <select className="input" value={line.method} onChange={(e) => updatePaymentLine(reconDate, line.id, { method: e.target.value as PaymentMethod })}>
                      <option value="transfer">Transfer</option>
                      <option value="cash">Cash</option>
                      <option value="card">Card / POS</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Label (account / POS)</span>
                    <input className="input" type="text" value={line.label} onChange={(e) => updatePaymentLine(reconDate, line.id, { label: e.target.value })} placeholder={line.method === 'transfer' ? 'e.g. Opay account' : line.method === 'card' ? 'e.g. POS 1' : line.method === 'cash' ? 'Cash' : 'Label'} />
                  </label>
                  <label className="field">
                    <span className="field-label">Amount (₦)</span>
                    <input className="input" type="number" min={0} inputMode="numeric" value={line.amount === 0 ? '' : line.amount} onChange={(e) => updatePaymentLine(reconDate, line.id, { amount: e.target.value === '' ? 0 : Math.max(0, Math.floor(Number(e.target.value) || 0)) })} placeholder="0" />
                  </label>
                  <div className="recon-line-remove">
                    <button className="btn-link-danger" onClick={() => removePaymentLine(reconDate, line.id)} disabled={activeRecon.lines.length <= 1}>Remove</button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">Breakdown</h2>
            </div>
            <div className="breakdown-grid">
              <div className="breakdown-row"><span>Cash at hand (cash received)</span><strong>{formatNaira(reconByMethod.cash)}</strong></div>
              <div className="breakdown-row"><span>Transfer received</span><strong>{formatNaira(reconByMethod.transfer)}</strong></div>
              <div className="breakdown-row"><span>Card / POS received</span><strong>{formatNaira(reconByMethod.card)}</strong></div>
              <div className="breakdown-row"><span>Other received</span><strong>{formatNaira(reconByMethod.other)}</strong></div>
              <div className="breakdown-row total"><span>Total received</span><strong>{formatNaira(reconReceived)}</strong></div>
              <div className="breakdown-row"><span>Expected sales (from records)</span><strong>{formatNaira(reconExpected)}</strong></div>
              <div className={`breakdown-row total ${reconDiff < 0 ? 'neg' : reconDiff > 0 ? 'pos' : ''}`}><span>{reconDiff === 0 ? 'Difference' : reconDiff > 0 ? 'Surplus' : 'Deficit'}</span><strong>{reconDiff === 0 ? formatNaira(0) : formatNaira(Math.abs(reconDiff))}</strong></div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <div>
                <h2 className="panel-title">Profit split (for meeting)</h2>
                <p className="help-text split-intro">Split money/profit by percentage. Use event profit, cash at hand, or any amount.</p>
              </div>
              <div className="panel-head-right">
                <button className="btn btn-secondary btn-small" onClick={addProfitRow}>+ Add person</button>
              </div>
            </div>
            <div className="split-basis">
              <label className="field split-basis-field">
                <span className="field-label">Amount to split (₦)</span>
                <input className="input" type="number" min={0} inputMode="numeric" value={basis === 0 ? '' : basis} onChange={(e) => updateProfitSplit({ basisAmount: e.target.value === '' ? 0 : Math.max(0, Math.floor(Number(e.target.value) || 0)) })} placeholder="0" />
              </label>
              <div className="split-quick-picks">
                <button className="btn btn-ghost btn-small" onClick={() => updateProfitSplit({ basisAmount: Math.max(0, Math.floor(eventProfitAll)) })}>Use event profit ({formatNaira(eventProfitAll)})</button>
                <button className="btn btn-ghost btn-small" onClick={() => updateProfitSplit({ basisAmount: reconByMethod.cash })}>Use cash at hand</button>
                <button className="btn btn-ghost btn-small" onClick={() => updateProfitSplit({ basisAmount: reconReceived })}>Use total received</button>
              </div>
            </div>
            <div className="split-rows">
              {ps.rows.map((row) => {
                const share = Math.round((basis * (Number(row.percent) || 0)) / 100);
                return (
                  <div key={row.id} className="split-row">
                    <label className="field">
                      <span className="field-label">Name</span>
                      <input className="input" type="text" value={row.name} onChange={(e) => setProfitRow(row.id, { name: e.target.value })} placeholder="Name" />
                    </label>
                    <label className="field">
                      <span className="field-label">Percent (%)</span>
                      <input className="input" type="number" min={0} max={100} inputMode="numeric" value={row.percent === 0 ? '' : row.percent} onChange={(e) => setProfitRow(row.id, { percent: e.target.value === '' ? 0 : Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} placeholder="0" />
                    </label>
                    <div className="field">
                      <span className="field-label">Share</span>
                      <div className="field-value">{formatNaira(share)}</div>
                    </div>
                    <div className="recon-line-remove">
                      <button className="btn-link-danger" onClick={() => removeProfitRow(row.id)} disabled={ps.rows.length <= 1}>Remove</button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="split-footer">
              <span className={splitTotalPct === 100 ? 'pos-text' : 'muted'}>Total: {splitTotalPct}%</span>
              <span className="muted">Remaining: {formatNaira(Math.max(0, Math.round(basis * (100 - splitTotalPct) / 100)))}</span>
            </div>
          </section>
        </main>
        );
      })()}

      {view === 'help' && (
        <main className="page-layout">
          <div className="page-top">
            <button className="btn btn-ghost back-btn" onClick={() => setView('sell')}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 19l-7-7 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
              Back
            </button>
            <div className="page-heading">
              <p className="eyebrow">Help</p>
              <h1 className="page-title">How to use Lifeline POS</h1>
            </div>
          </div>

          <section className="panel help-panel">
            <div className="help-section">
              <h2 className="panel-title">What this app does</h2>
              <p className="help-text">Lifeline POS helps you sell fast at an event. You tap what a customer buys, see the total, and save the sale. It also helps you see your sales and profit later.</p>
            </div>

            <div className="help-section">
              <h2 className="panel-title">Sell screen (the main screen)</h2>
              <ul className="help-list">
                <li><strong>Add an item:</strong> tap a product card, or press <strong>+</strong>.</li>
                <li><strong>Remove an item:</strong> press <strong>−</strong>, or type the number you want.</li>
                <li><strong>See the price:</strong> the app calculates the total for you. If a product has a bundle deal (like 3 for ₦100), the app gives the cheaper bundle price automatically.</li>
                <li><strong>Complete sale:</strong> press <strong>Complete sale</strong>. The sale is saved with a number and the time.</li>
                <li><strong>Clear cart:</strong> removes the items you selected now (before saving).</li>
                <li><strong>Undo last sale:</strong> removes the last saved sale if you made a mistake.</li>
              </ul>
            </div>

            <div className="help-section">
              <h2 className="panel-title">Settings (the gear button)</h2>
              <p className="help-text">Tap the <strong>Settings</strong> button at the top right. Tap a group name to open it (tap again to close). This keeps the menu short:</p>
              <ul className="help-list">
                <li><strong>Daily work:</strong> Report and Cash up.</li>
                <li><strong>Money &amp; sharing:</strong> Costs &amp; profit, and Export Excel.</li>
                <li><strong>Setup:</strong> Products.</li>
                <li><strong>App &amp; data:</strong> Backup/Restore, Sync now, Sign out (when sign-in is on), and this Guide.</li>
              </ul>
            </div>

            <div className="help-section">
              <h2 className="panel-title">Report</h2>
              <ul className="help-list">
                <li>Shows <strong>total money made</strong>, number of orders, and number of items sold.</li>
                <li>Shows <strong>how many of each product</strong> was sold and the money from it.</li>
                <li><strong>Tap a product row</strong> to filter the customer list to people who bought that product. You will see how many customers bought it and the <strong>average per buying customer</strong> (useful for things like packaging). Tap it again to clear.</li>
                <li>Shows <strong>each customer sale</strong> (sale number, time, what they bought, total). You can delete a wrong sale here.</li>
                <li>Use <strong>Today</strong> or <strong>All time</strong> to choose what you want to see.</li>
              </ul>
            </div>

            <div className="help-section">
              <h2 className="panel-title">Cash up (end of day)</h2>
              <ul className="help-list">
                <li>Pick the <strong>day</strong>. The app shows the <strong>expected sales</strong> from your records for that day.</li>
                <li>Add the money you actually received. You can record <strong>Transfer, Cash, Card/POS, or Other</strong>. You can add more than one line (for example 2 transfer accounts or 2 POS machines).</li>
                <li>The app shows <strong>cash at hand</strong>, total received, and whether you have a <strong>surplus</strong> or <strong>deficit</strong>.</li>
                <li>Use the <strong>Profit split</strong> section to share money/profit by percent.</li>
                <li>To download a workbook for a meeting, open <strong>Settings → Money &amp; sharing → Export Excel</strong>.</li>
              </ul>
            </div>

            <div className="help-section">
              <h2 className="panel-title">Costs &amp; profit</h2>
              <ul className="help-list">
                <li>Pick a product and type how many you <strong>produced</strong> (how many you made/brought).</li>
                <li>Add your <strong>cost items</strong> (like sugar, oil, cups) and how much each one cost.</li>
                <li>The app shows your <strong>total cost</strong>, <strong>cost per one</strong>, and <strong>profit</strong>.</li>
                <li><strong>Event profit</strong> means: money you got from sales minus the money you spent to produce.</li>
              </ul>
            </div>

            <div className="help-section">
              <h2 className="panel-title">Products</h2>
              <ul className="help-list">
                <li>You can change a product’s <strong>name</strong>, <strong>price</strong>, and <strong>unit</strong> (cup, piece, pack).</li>
                <li>You can add a <strong>bundle deal</strong> (example: 3 for ₦100). Leave bundle fields empty if there is no deal.</li>
                <li>You can <strong>add</strong> a new product or <strong>remove</strong> one you don’t need.</li>
              </ul>
            </div>

            <div className="help-section">
              <h2 className="panel-title">Saving, backup, and sync</h2>
              <ul className="help-list">
                <li>Your data is <strong>saved on this device</strong> automatically, even if you refresh.</li>
                <li><strong>Back up data</strong> downloads a file you can keep safe. <strong>Restore data</strong> brings that file back on this device or another browser.</li>
                <li><strong>Sync now</strong> is for using more than one device. It needs internet, Supabase setup, and sign-in turned on.</li>
                <li>If sign-in is turned on, you must sign in to use the app. Use <strong>Sign out</strong> to leave.</li>
                <li><strong>Clear local data</strong> removes sales/cash-up/cost records from this device so you can start a new event (products can stay).</li>
              </ul>
            </div>
          </section>
        </main>
      )}

      {exportOpen && (
        <div className="modal-backdrop" onClick={() => setExportOpen(false)} role="presentation">
          <div className="modal export-modal" role="dialog" aria-modal="true" aria-label="Export Excel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-handle" aria-hidden="true" />
            <div className="modal-head">
              <div>
                <p className="eyebrow">Export</p>
                <h2 className="modal-title">Export to Excel</h2>
              </div>
              <button className="btn btn-ghost icon-btn" onClick={() => setExportOpen(false)} aria-label="Close export">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
              </button>
            </div>

            <p className="help-text export-intro">Choose what to include. The workbook will have a dashboard and the sheets you pick.</p>

            <div className="export-options">
              <label className="export-option"><input type="checkbox" checked={exportSections.dashboard} onChange={(e) => setExportSections((s) => ({ ...s, dashboard: e.target.checked }))} /><span><strong>Dashboard summary</strong><small>Sales, cash at hand, surplus/deficit, costs, profit</small></span></label>
              <label className="export-option"><input type="checkbox" checked={exportSections.sales} onChange={(e) => setExportSections((s) => ({ ...s, sales: e.target.checked }))} /><span><strong>Sales records</strong><small>Each sale (ID, time, items, total)</small></span></label>
              <label className="export-option"><input type="checkbox" checked={exportSections.cashup} onChange={(e) => setExportSections((s) => ({ ...s, cashup: e.target.checked }))} /><span><strong>Cash up / reconciliation</strong><small>Expected sales, transfer/cash/POS lines, cash at hand, surplus/deficit</small></span></label>
              <label className="export-option"><input type="checkbox" checked={exportSections.byProduct} onChange={(e) => setExportSections((s) => ({ ...s, byProduct: e.target.checked }))} /><span><strong>Sales by product</strong><small>Quantity and revenue per product</small></span></label>
              <label className="export-option"><input type="checkbox" checked={exportSections.costs} onChange={(e) => setExportSections((s) => ({ ...s, costs: e.target.checked }))} /><span><strong>Costs & profit</strong><small>Production cost, cost per unit, profit (good for sharing)</small></span></label>
              <label className="export-option"><input type="checkbox" checked={exportSections.profitSplit} onChange={(e) => setExportSections((s) => ({ ...s, profitSplit: e.target.checked }))} /><span><strong>Profit split</strong><small>How to split profit/money between people</small></span></label>
            </div>

            <div className="export-range">
              <span className="field-label">Sales period for export</span>
              <div className="segmented">
                <button className={`seg ${exportRange === 'day' ? 'active' : ''}`} onClick={() => setExportRange('day')}>Selected day ({reconDate})</button>
                <button className={`seg ${exportRange === 'all' ? 'active' : ''}`} onClick={() => setExportRange('all')}>All time</button>
              </div>
              <p className="hint export-hint">Cash up uses the selected day. Sales sheets can be for that day or all time.</p>
            </div>

            <div className="export-meta">
              <label className="field"><span className="field-label">Event name</span><input className="input" value={state.exportProfile?.eventName || ''} onChange={(e) => updateExportProfile({ eventName: e.target.value })} placeholder="Lifeline POS" /></label>
              <label className="field"><span className="field-label">Prepared by (optional)</span><input className="input" value={state.exportProfile?.preparedBy || ''} onChange={(e) => updateExportProfile({ preparedBy: e.target.value })} placeholder="Your name" /></label>
              <label className="field export-note"><span className="field-label">Note (optional)</span><input className="input" value={state.exportProfile?.note || ''} onChange={(e) => updateExportProfile({ note: e.target.value })} placeholder="e.g. End-of-day meeting" /></label>
            </div>

            <div className="export-actions">
              <button className="btn btn-secondary" onClick={() => setExportSections(DEFAULT_EXPORT_SECTIONS)}>Reset default</button>
              <button className="btn btn-primary" onClick={() => { void exportWorkbook(); }} disabled={exporting}>{exporting ? 'Preparing file…' : 'Export .xlsx'}</button>
            </div>
          </div>
        </div>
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
              <div className="modal-group">
                <button className="modal-group-toggle" onClick={() => setOpenSettingsGroup((g) => g === 'daily' ? null : 'daily')} aria-expanded={openSettingsGroup === 'daily'}>
                  <span className="modal-group-label">Daily work</span>
                  <span className="modal-group-meta">Report · Cash up</span>
                  <svg className={`group-chevron ${openSettingsGroup === 'daily' ? 'open' : ''}`} width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
                {openSettingsGroup === 'daily' && <div className="modal-subactions">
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

                <button className="modal-action" onClick={() => openView('cashup')}>
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-9Z" stroke="currentColor" strokeWidth="1.7"/><path d="M8 9h4m-4 3h2m5 1.5h2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">Cash up</span>
                    <span className="modal-action-desc">Record transfer/cash/POS and see surplus or deficit</span>
                  </div>
                  <svg className="modal-action-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
                </div>}
              </div>

              <div className="modal-group">
                <button className="modal-group-toggle" onClick={() => setOpenSettingsGroup((g) => g === 'money' ? null : 'money')} aria-expanded={openSettingsGroup === 'money'}>
                  <span className="modal-group-label">Money &amp; sharing</span>
                  <span className="modal-group-meta">Costs · Export</span>
                  <svg className={`group-chevron ${openSettingsGroup === 'money' ? 'open' : ''}`} width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
                {openSettingsGroup === 'money' && <div className="modal-subactions">
                <button className="modal-action" onClick={() => openView('costs')}>
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M8 7h9m-9 5h9m-9 5h5M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">Costs &amp; profit</span>
                    <span className="modal-action-desc">Production cost, margin, event profit</span>
                  </div>
                  <svg className="modal-action-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>

                <button className="modal-action" onClick={() => { setExportRange('day'); setExportOpen(true); setSettingsOpen(false); }}>
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 3v10m0 0 3.5-3.5M12 13 8.5 9.5M5 17h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">Export Excel</span>
                    <span className="modal-action-desc">Workbook + dashboard for meeting / sharing</span>
                  </div>
                  <svg className="modal-action-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
                </div>}
              </div>

              <div className="modal-group">
                <button className="modal-group-toggle" onClick={() => setOpenSettingsGroup((g) => g === 'setup' ? null : 'setup')} aria-expanded={openSettingsGroup === 'setup'}>
                  <span className="modal-group-label">Setup</span>
                  <span className="modal-group-meta">Products</span>
                  <svg className={`group-chevron ${openSettingsGroup === 'setup' ? 'open' : ''}`} width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
                {openSettingsGroup === 'setup' && <div className="modal-subactions">
                <button className="modal-action" onClick={() => openView('products')}>
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M7 7h10v10H7V7Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/><path d="M9.5 10h5M9.5 13h3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">Products</span>
                    <span className="modal-action-desc">Edit names, prices, and bundle deals</span>
                  </div>
                  <svg className="modal-action-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
                </div>}
              </div>

              <div className="modal-group">
                <button className="modal-group-toggle" onClick={() => setOpenSettingsGroup((g) => g === 'data' ? null : 'data')} aria-expanded={openSettingsGroup === 'data'}>
                  <span className="modal-group-label">App &amp; data</span>
                  <span className="modal-group-meta">Backup · Sync · Guide</span>
                  <svg className={`group-chevron ${openSettingsGroup === 'data' ? 'open' : ''}`} width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>
                {openSettingsGroup === 'data' && <div className="modal-subactions">
                <button className="modal-action" onClick={handleBackup}>
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 3v10m0 0 3.5-3.5M12 13 8.5 9.5M5 17h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">Back up data</span>
                    <span className="modal-action-desc">{lastBackupAt ? `Downloaded at ${formatTime(lastBackupAt)}` : 'Download a backup file (safe to keep)'}</span>
                  </div>
                </button>

                <label className="modal-action modal-action-label">
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 21V11m0 0 3.5 3.5M12 11 8.5 14.5M5 7h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">Restore data</span>
                    <span className="modal-action-desc">Load a backup file on this device</span>
                  </div>
                  <input type="file" accept="application/json,.json" className="sr-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleRestore(f); e.currentTarget.value = ''; }} />
                </label>

                <button className="modal-action" onClick={handleSync} disabled={syncing}>
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M7 7h11l-3-3m2 13H6l3 3M20 7v5M4 17v-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">{syncing ? 'Syncing…' : 'Sync now'}</span>
                    <span className="modal-action-desc">
                      {syncError ? <span className="sync-error">{syncError}</span> : state.lastSyncedAt ? `Last synced ${formatTime(state.lastSyncedAt)}` : syncReady ? 'Share data across devices' : 'Sign-in needs to be on to sync'}
                    </span>
                  </div>
                  <span className={`status-pill ${syncReady ? 'on' : ''}`}>{syncReady ? 'On' : 'Off'}</span>
                </button>

                {!isInstalled && (
                  <button className="modal-action" onClick={() => { void handleInstallApp(); }}>
                    <div className="modal-action-icon" aria-hidden="true">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M12 4v10m0 0 3-3m-3 3-3-3M6 18h12" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
                    </div>
                    <div className="modal-action-text">
                      <span className="modal-action-title">Install app</span>
                      <span className="modal-action-desc">Add to home screen for faster use</span>
                    </div>
                  </button>
                )}

                <button className="modal-action" onClick={() => openView('help')}>
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.7"/><path d="M9.8 9a2.3 2.3 0 1 1 3.9 1.6c-.8.8-1.2 1.2-1.2 2.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/><circle cx="12" cy="16" r=".8" fill="currentColor"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">Guide</span>
                    <span className="modal-action-desc">How to use this app, step by step</span>
                  </div>
                  <svg className="modal-action-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                </button>

                {authEnabled && (
                  <button className="modal-action" onClick={handleSignOut}>
                    <div className="modal-action-icon" aria-hidden="true">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M15 7l5 5-5 5m5-5H9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/><path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
                    </div>
                    <div className="modal-action-text">
                      <span className="modal-action-title">Sign out</span>
                      <span className="modal-action-desc">
                        Signed in as {authSession?.user.email || 'user'}
                      </span>
                    </div>
                    <svg className="modal-action-arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  </button>
                )}

                <button className="modal-action danger" onClick={handleClearLocalData}>
                  <div className="modal-action-icon" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none"><path d="M6 7h12l-1 13H7L6 7Zm3-3h6l1 3H8l1-3Z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
                  </div>
                  <div className="modal-action-text">
                    <span className="modal-action-title">Clear local data</span>
                    <span className="modal-action-desc">Remove sales/cash-up/costs on this device (keeps products)</span>
                  </div>
                </button>
                </div>}
              </div>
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
