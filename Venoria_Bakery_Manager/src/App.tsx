import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  Archive, ArrowDownToLine, Boxes, ChevronRight, CircleDollarSign,
  ClipboardList, LayoutDashboard, PackagePlus,
  LogOut, Menu, Printer, ReceiptText, Settings, ShoppingCart, Users, Warehouse,
  X,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { migrateLegacyData, readLegacyLocalStorage } from './db';
import {
  cloudConfigured, createBackup, createDeviceBackup, createInvoice, getCurrentSession,
  importBackup, listRecords, mergeBackupLocally, migrateDeviceDataToCloud, onSessionChanged,
  saveProduct, saveProfileAndFields, signIn, signOut, subscribeToRecords,
} from './cloud';
import { addPurchase, cancelOrder, deleteOrder, manualAdjustProduct, saveOrderWithStock } from './inventory';
import type { Customer, CustomField, InventoryMovement, Invoice, Order, OrderItem, Product, Profile, Purchase } from './types';
import { makeXlsx } from './xlsx';

type Page = 'dashboard' | 'orders' | 'inventory' | 'purchases' | 'customers' | 'invoices' | 'reports' | 'settings';
const pageKeys: Page[] = ['dashboard', 'orders', 'inventory', 'purchases', 'customers', 'invoices', 'reports', 'settings'];

const today = () => new Date().toISOString().slice(0, 10);
const id = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(n) || 0);
const pageFromPath = (): Page => {
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '') as Page;
  return pageKeys.includes(path) ? path : 'dashboard';
};

function App() {
  const [page, setPage] = useState<Page>(pageFromPath);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [fields, setFields] = useState<CustomField[]>([]);
  const [profile, setProfile] = useState<Profile>({ id: 'profile', name: 'Venoria Enterprises', phone: '', address: '' });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState<ReactNode>(null);

  async function refresh() {
    const [p, c, o, m, pu, inv, f, prof] = await Promise.all([
      listRecords<Product>('product'), listRecords<Customer>('customer'), listRecords<Order>('order'),
      listRecords<InventoryMovement>('movement'), listRecords<Purchase>('purchase'), listRecords<Invoice>('invoice'),
      listRecords<CustomField>('custom_field'), listRecords<Profile>('settings'),
    ]);
    setProducts(p);
    setCustomers(c);
    setOrders(o);
    setMovements(m);
    setPurchases(pu);
    setInvoices(inv);
    setFields(f);
    const businessProfile = prof.find(item => item.id === 'profile');
    if (businessProfile) setProfile(businessProfile);
    setLoadError('');
  }

  useEffect(() => {
    if (import.meta.env.PROD && !cloudConfigured) {
      setAuthReady(true);
      setLoading(false);
      return;
    }
    if (!cloudConfigured) {
      try {
        setLegacyAvailable(Boolean(readLegacyLocalStorage()));
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Legacy browser storage could not be read.');
      }
      void migrateLegacyData().catch(error => {
        setNotice(error instanceof Error ? error.message : 'Local database could not be opened.');
      }).finally(() => {
        setAuthReady(true);
      });
      return;
    }

    let alive = true;
    void getCurrentSession().then(value => {
      if (alive) setSession(value);
    }).catch(error => {
      if (alive) setNotice(error instanceof Error ? error.message : 'Authentication state could not be loaded.');
    }).finally(() => {
      if (alive) setAuthReady(true);
    });
    const unsubscribe = onSessionChanged(value => setSession(value));
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (cloudConfigured && !session) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void refresh().catch(error => {
      const message = error instanceof Error ? error.message : 'Business records could not be loaded.';
      setLoadError(message);
      setNotice(message);
    }).finally(() => setLoading(false));
  }, [authReady, session]);

  useEffect(() => {
    if (!cloudConfigured || !session) return;
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void subscribeToRecords(() => {
      void refresh().catch(error => {
        const message = error instanceof Error ? error.message : 'Cloud changes could not be synchronized.';
        setLoadError(message);
        setNotice(message);
      });
    }).then(stop => {
      if (disposed) stop();
      else unsubscribe = stop;
    }).catch(error => setNotice(error instanceof Error ? error.message : 'Live synchronization could not start.'));
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [session]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onPopState = () => setPage(pageFromPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigate(next: Page) {
    setPage(next);
    if (window.location.pathname !== `/${next}`) window.history.pushState({}, '', `/${next}`);
  }

  function closeModal() {
    setModal(null);
  }

  async function confirm(action: () => Promise<void>, success: string): Promise<boolean> {
    try {
      await action();
      await refresh();
      setNotice(success);
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The operation could not be completed.');
      return false;
    }
  }

  const nav = [
    { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'orders', label: 'Orders', icon: ClipboardList },
    { key: 'inventory', label: 'Inventory', icon: Warehouse },
    { key: 'purchases', label: 'Stock Purchases', icon: PackagePlus },
    { key: 'customers', label: 'Customers', icon: Users },
    { key: 'invoices', label: 'Invoices', icon: ReceiptText },
    { key: 'reports', label: 'Reports & Analytics', icon: Archive },
    { key: 'settings', label: 'Settings', icon: Settings },
  ] as const;

  const openNewOrder = () => setModal(<OrderModal products={products} customers={customers} fields={fields} onClose={closeModal} onSaved={async (order) => {
    if (await confirm(() => saveOrderWithStock(order), 'Order saved and stock updated.')) closeModal();
  }} />);

  const openEditOrder = (order: Order) => setModal(<OrderModal products={products} customers={customers} fields={fields} order={order} onClose={closeModal} onSaved={async (next) => {
    if (await confirm(() => saveOrderWithStock(next), 'Order updated.')) closeModal();
  }} />);

  const openAddProduct = () => setModal(<ProductModal onClose={closeModal} onSaved={async (product) => {
    if (await confirm(() => saveProduct(product), 'Product saved.')) closeModal();
  }} />);

  const openEditProduct = (product: Product) => setModal(<ProductModal product={product} onClose={closeModal} onSaved={async (next) => {
    if (await confirm(() => saveProduct(next), 'Product updated.')) closeModal();
  }} />);

  const openAdjustProduct = (product: Product) => setModal(<AdjustModal product={product} onClose={closeModal} onSaved={async (stock, remarks) => {
    if (await confirm(() => manualAdjustProduct(product, stock, remarks), 'Stock adjusted.')) closeModal();
  }} />);

  const openPurchase = () => setModal(<PurchaseModal products={products} onClose={closeModal} onSaved={async (purchase) => {
    if (await confirm(() => addPurchase(purchase), 'Stock purchase recorded.')) closeModal();
  }} />);

  if (import.meta.env.PROD && !cloudConfigured) {
    return <ConfigurationRequired />;
  }
  if (loading) return <div className="loading"><div className="spinner" /><b>Opening Venoria workspace…</b></div>;
  if (cloudConfigured && !session) {
    return <LoginScreen onLogin={setSession} />;
  }
  if (loadError) return <LoadError message={loadError} onRetry={() => {
    setLoading(true);
    void refresh().catch(error => setLoadError(error instanceof Error ? error.message : 'Business records could not be loaded.')).finally(() => setLoading(false));
  }} onSignOut={cloudConfigured ? () => { void signOut().catch(error => setNotice(error.message)); } : undefined} />;

  return (
    <div className="app">
      <aside className={`sidebar ${mobileNavOpen ? 'mobile-open' : ''}`}>
        <div className="brand"><div className="brand-mark">V</div><div><b>VENORIA</b><small>ENTERPRISES · BAKERY</small></div></div>
        <nav>
          {nav.map(item => {
            const Icon = item.icon;
            return <button key={item.key} className={page === item.key ? 'active' : ''} onClick={() => { navigate(item.key); setMobileNavOpen(false); }}><Icon size={18} /><span>{item.label}</span></button>;
          })}
        </nav>
        <div className="sidebar-foot"><span>{cloudConfigured ? 'SHARED WORKSPACE' : 'LOCAL PREVIEW'}</span><small>{cloudConfigured ? 'Secured with Supabase authentication' : 'IndexedDB · data stays on this device'}</small></div>
      </aside>
      {mobileNavOpen && <button className="nav-scrim" aria-label="Close navigation menu" onClick={() => setMobileNavOpen(false)} />}
      <main>
        <header className="topbar">
          <div className="topbar-leading"><button className="mobile-menu-btn" aria-label="Open navigation menu" onClick={() => setMobileNavOpen(v => !v)}><Menu size={20}/></button><div className="crumb">Venoria Enterprises <ChevronRight size={12} /> <b>{nav.find(n => n.key === page)?.label}</b></div></div>
          <div className="topbar-actions"><span className={`connection-pill ${cloudConfigured ? 'cloud' : 'local'}`}>{cloudConfigured ? 'Cloud sync' : 'Local preview'}</span><span>{new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>{cloudConfigured ? <button className="icon-btn" aria-label="Sign out" onClick={() => void signOut().catch(error => setNotice(error.message))}><LogOut size={16}/></button> : null}<div className="avatar">V</div></div>
        </header>
        <div className="content">
          {page === 'dashboard' && <Dashboard orders={orders} products={products} openOrder={openNewOrder} navigate={navigate} />}
          {page === 'orders' && <OrdersPage orders={orders} openOrder={openEditOrder} onNew={openNewOrder} onCancel={(order) => confirm(() => cancelOrder(order), 'Order cancelled and stock reversed.')} onDelete={(order) => { if (window.confirm('Delete this order? Inventory will be reversed and movement history retained.')) confirm(() => deleteOrder(order), 'Order deleted; inventory history retained.'); }} />}
          {page === 'inventory' && <InventoryPage products={products} movements={movements} onAdd={openAddProduct} onEdit={openEditProduct} onAdjust={openAdjustProduct} />}
          {page === 'purchases' && <PurchasesPage purchases={purchases} products={products} onAdd={openPurchase} />}
          {page === 'customers' && <CustomersPage customers={customers} orders={orders} />}
          {page === 'invoices' && <InvoicesPage orders={orders} invoices={invoices} profile={profile} onGenerate={async (order) => { const number = `INV-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`; await confirm(() => createInvoice({ id: id('INV'), number, orderId: order.id, date: today() }), 'Invoice generated.'); }} />}
          {page === 'reports' && <ReportsPage orders={orders} products={products} movements={movements} customers={customers} cloudMode={cloudConfigured} legacyAvailable={legacyAvailable} onBackup={() => downloadBackup()} onDeviceBackup={() => downloadDeviceBackup()} onLegacyBackup={() => downloadLegacyBackup(setNotice)} onLegacyImport={() => importLegacyStorage(refresh, setNotice)} onRestore={(file) => restoreBackup(file, refresh, setNotice)} onMigrate={(file) => migrateToCloud(file, refresh, setNotice)} />}
          {page === 'settings' && <SettingsPage profile={profile} fields={fields} onProfile={async (p) => { await confirm(() => saveProfileAndFields(p, fields), 'Business profile saved.'); }} onFields={async (f) => { await confirm(() => saveProfileAndFields(profile, f), 'Custom fields saved.'); }} />}
        </div>
      </main>
      {notice && <div className={`toast ${notice.toLowerCase().includes('fail') || notice.toLowerCase().includes('insufficient') || notice.toLowerCase().includes('cannot') || notice.toLowerCase().includes('negative') || notice.toLowerCase().includes('inactive') ? 'error' : ''}`}>{notice}</div>}
      {modal && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal(); }}><div className="modal">{modal}</div></div>}
    </div>
  );
}

function ModalHead({ title, onClose }: { title: string; onClose: () => void }) {
  return <div className="modal-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button></div>;
}

function Dashboard({ orders, products, openOrder, navigate }: { orders: Order[]; products: Product[]; openOrder: () => void; navigate: (p: Page) => void }) {
  const todayDate = today();
  const todayOrders = orders.filter(o => o.date === todayDate && !o.cancelled);
  const month = todayDate.slice(0, 7);
  const monthlySales = orders.filter(o => o.date.startsWith(month) && !o.cancelled).reduce((s, o) => s + o.total, 0);
  const pending = orders.filter(o => !o.cancelled).reduce((s, o) => s + o.balance, 0);
  const upcoming = orders.filter(o => !o.cancelled && o.deliveryDate >= todayDate && o.deliveryStatus !== 'Delivered').length;
  const low = products.filter(p => p.status === 'Active' && p.stock <= p.minStock).length;
  const out = products.filter(p => p.status === 'Active' && p.stock <= 0).length;
  return <>
    <div className="page-head"><div><div className="eyebrow">Business overview</div><h1>Good business starts here.</h1><p className="sub">A live view of sales, balances and stock.</p></div><button className="btn primary" onClick={openOrder}>＋ New order</button></div>
    <div className="stats">
      <Stat label="Today's sales" value={money(todayOrders.reduce((s, o) => s + o.total, 0))} icon={<CircleDollarSign />} />
      <Stat label="Monthly sales" value={money(monthlySales)} icon={<ShoppingCart />} />
      <Stat label="Pending payments" value={money(pending)} icon={<ClipboardList />} />
      <Stat label="Upcoming deliveries" value={String(upcoming)} icon={<ChevronRight />} />
    </div>
    <div className="dashboard-grid">
      <div className="panel"><div className="panel-head"><h2>Recent orders</h2><button className="text-btn" onClick={() => navigate('orders')}>View all</button></div><OrderTable orders={[...orders].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6)} compact /></div>
      <div className="panel"><div className="panel-head"><h2>Stock health</h2><button className="text-btn" onClick={() => navigate('inventory')}>Open inventory</button></div><div className="stock-cards"><div><b>{low}</b><span>Low-stock products</span></div><div><b>{out}</b><span>Out of stock</span></div><div><b>{products.length}</b><span>Total products</span></div></div></div>
    </div>
  </>;
}

function ProductModal({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved: (p: Product) => Promise<void> }) {
  const [form, setForm] = useState<Product>(product || {
    id: id('PROD'), name: '', category: 'Cakes', description: '', sku: '', unit: 'Pieces',
    sellingPrice: 0, purchaseCost: 0, stock: 0, minStock: 5, supplier: '', status: 'Active',
  });
  const set = (key: keyof Product, value: string | number) => setForm(v => ({ ...v, [key]: value }));
  return <>
    <ModalHead title={product ? 'Edit product' : 'Add product'} onClose={onClose} />
    <div className="form-grid">
      <label className="form-field"><span>Product name *</span><input value={form.name} onChange={e => set('name', e.target.value)} required /></label>
      <label className="form-field"><span>Category *</span><input value={form.category} list="categories" onChange={e => set('category', e.target.value)} required /><datalist id="categories"><option>Cakes</option><option>Pastries</option><option>Cookies</option><option>Breads</option><option>Chocolates</option><option>Cupcakes</option><option>Snacks</option><option>Custom Orders</option></datalist></label>
      <label className="form-field"><span>SKU / product code</span><input value={form.sku} onChange={e => set('sku', e.target.value)} /></label>
      <label className="form-field"><span>Unit</span><select value={form.unit} onChange={e => set('unit', e.target.value)}>{['Pieces','Kilograms','Grams','Boxes','Packets','Litres','Dozens'].map(u => <option key={u}>{u}</option>)}</select></label>
      <label className="form-field"><span>Selling price (₹)</span><input type="number" min="0" step="0.01" value={form.sellingPrice} onChange={e => set('sellingPrice', Number(e.target.value))} /></label>
      <label className="form-field"><span>Purchase cost (₹)</span><input type="number" min="0" step="0.01" value={form.purchaseCost} onChange={e => set('purchaseCost', Number(e.target.value))} /></label>
      <label className="form-field"><span>Available stock</span><input type="number" min="0" step="0.001" value={form.stock} onChange={e => set('stock', Number(e.target.value))} disabled={!!product} /></label>
      <label className="form-field"><span>Minimum stock alert</span><input type="number" min="0" step="0.001" value={form.minStock} onChange={e => set('minStock', Number(e.target.value))} /></label>
      <label className="form-field"><span>Supplier</span><input value={form.supplier} onChange={e => set('supplier', e.target.value)} /></label>
      <label className="form-field"><span>Status</span><select value={form.status} onChange={e => set('status', e.target.value)}><option>Active</option><option>Inactive</option></select></label>
      <label className="form-field full"><span>Description</span><textarea value={form.description} onChange={e => set('description', e.target.value)} /></label>
    </div>
    <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!form.name.trim()} onClick={() => onSaved({ ...form, name: form.name.trim(), category: form.category.trim() || 'Other Bakery Items' })}>Save product</button></div>
  </>;
}

function AdjustModal({ product, onClose, onSaved }: { product: Product; onClose: () => void; onSaved: (stock: number, remarks: string) => Promise<void> }) {
  const [stock, setStock] = useState(product.stock);
  const [remarks, setRemarks] = useState('');
  return <>
    <ModalHead title={`Adjust stock — ${product.name}`} onClose={onClose} />
    <div className="form-grid"><label className="form-field"><span>New available stock</span><input type="number" min="0" step="0.001" value={stock} onChange={e => setStock(Number(e.target.value))} /></label><label className="form-field"><span>Current stock</span><input value={`${product.stock} ${product.unit}`} disabled /></label><label className="form-field full"><span>Reason / remarks *</span><textarea value={remarks} onChange={e => setRemarks(e.target.value)} /></label></div>
    <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!remarks.trim()} onClick={() => onSaved(stock, remarks)}>Save adjustment</button></div>
  </>;
}

function Stat({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  return <div className="stat"><div className="stat-top"><span>{label}</span><span className="stat-icon">{icon}</span></div><strong>{value}</strong><small>Calculated from saved records</small></div>;
}

function OrderTable({ orders, compact = false }: { orders: Order[]; compact?: boolean }) {
  if (!orders.length) return <div className="empty"><b>No orders yet</b>Create an order to begin.</div>;
  return <div className="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Date</th><th>Delivery</th><th>Total</th><th>Payment</th></tr></thead><tbody>{orders.map(o => <tr key={o.id}><td><b>{o.id}</b></td><td>{o.customer}<br/><span className="muted">{o.phone}</span></td><td>{o.date}</td><td>{o.deliveryDate || '—'}<br/><span className="muted">{o.deliveryStatus}</span></td><td><b>{money(o.total)}</b></td><td><span className={`pill ${o.paymentStatus === 'Paid' ? 'paid' : o.paymentStatus === 'Partially Paid' ? 'partial' : 'pending'}`}>{o.cancelled ? 'Cancelled' : o.paymentStatus}</span></td></tr>)}</tbody></table></div>;
}

function OrdersPage({ orders, openOrder, onNew, onCancel, onDelete }: { orders: Order[]; openOrder: (o: Order) => void; onNew: () => void; onCancel: (o: Order) => void; onDelete: (o: Order) => void }) {
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const list = useMemo(() => orders.filter(o => {
    const hay = `${o.id} ${o.customer} ${o.phone} ${o.items.map(i => i.productName).join(' ')}`.toLowerCase();
    return hay.includes(query.toLowerCase()) && (!from || o.date >= from) && (!to || o.date <= to);
  }).sort((a, b) => b.date.localeCompare(a.date)), [orders, query, from, to]);
  return <>
    <div className="page-head"><div><div className="eyebrow">Order workspace</div><h1>Orders</h1><p className="sub">Create and manage customer orders.</p></div><button className="btn primary" onClick={onNew}>＋ Add new order</button></div>
    <div className="panel"><div className="panel-head"><h2>All orders</h2><div className="toolbar"><input className="field search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search customer or product…" /><input className="field" type="date" value={from} onChange={e => setFrom(e.target.value)} /><input className="field" type="date" value={to} onChange={e => setTo(e.target.value)} /></div></div>
      {list.length ? <div className="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Products</th><th>Delivery</th><th>Total</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.map(o => <tr key={o.id}><td><b>{o.id}</b><br/><span className="muted">{o.date}</span></td><td>{o.customer}<br/><span className="muted">{o.phone}</span></td><td>{o.items.map(i => i.productName).join(', ') || '—'}</td><td>{o.deliveryDate || '—'}<br/><span className="muted">{o.deliveryStatus}</span></td><td><b>{money(o.total)}</b></td><td>{money(o.balance)}</td><td><span className={`pill ${o.paymentStatus === 'Paid' ? 'paid' : o.paymentStatus === 'Partially Paid' ? 'partial' : 'pending'}`}>{o.cancelled ? 'Cancelled' : o.paymentStatus}</span></td><td><div className="row-actions"><button className="btn small" onClick={() => openOrder(o)}>Edit</button>{!o.cancelled && <button className="btn small" onClick={() => onCancel(o)}>Cancel</button>}<button className="btn small danger" onClick={() => onDelete(o)}>Delete</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No matching orders</b>Try changing the search or date range.</div>}
    </div>
  </>;
}

function InventoryPage({ products, movements, onAdd, onEdit, onAdjust }: { products: Product[]; movements: InventoryMovement[]; onAdd: () => void; onEdit: (p: Product) => void; onAdjust: (p: Product) => void }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState<'all' | 'low' | 'out'>('all');
  const categories = [...new Set(products.map(p => p.category).filter(Boolean))];
  const list = products.filter(p => `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(query.toLowerCase()) && (!category || p.category === category) && (filter === 'all' || (filter === 'low' && p.stock <= p.minStock && p.stock > 0) || (filter === 'out' && p.stock <= 0)));
  const valuation = products.reduce((sum, p) => sum + p.stock * p.purchaseCost, 0);
  return <>
    <div className="page-head"><div><div className="eyebrow">Inventory</div><h1>Products & Stock</h1><p className="sub">Manage products, categories and stock levels.</p></div><button className="btn primary" onClick={onAdd}>＋ Add product</button></div>
    <div className="stats">
      <Stat label="Inventory value" value={money(valuation)} icon={<Boxes />} />
      <Stat label="Active products" value={String(products.filter(p => p.status === 'Active').length)} icon={<Warehouse />} />
      <Stat label="Low stock" value={String(products.filter(p => p.stock <= p.minStock && p.stock > 0).length)} icon={<ClipboardList />} />
      <Stat label="Out of stock" value={String(products.filter(p => p.stock <= 0).length)} icon={<Archive />} />
    </div>
    <div className="panel"><div className="panel-head"><h2>Product catalogue</h2><div className="toolbar"><input className="field search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search name or SKU…" /><select className="field" value={category} onChange={e => setCategory(e.target.value)}><option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}</select><select className="field" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}><option value="all">All stock</option><option value="low">Low stock</option><option value="out">Out of stock</option></select></div></div>
      {list.length ? <div className="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>SKU</th><th>Price</th><th>Cost</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.map(p => <tr key={p.id}><td><b>{p.name}</b><br/><span className="muted">{p.description}</span></td><td>{p.category}</td><td>{p.sku || '—'}</td><td>{money(p.sellingPrice)} / {p.unit}</td><td>{money(p.purchaseCost)}</td><td><b className={p.stock <= 0 ? 'danger-text' : p.stock <= p.minStock ? 'warning-text' : ''}>{p.stock} {p.unit}</b></td><td><span className={`pill ${p.status === 'Active' ? 'paid' : 'pending'}`}>{p.status}</span></td><td><div className="row-actions"><button className="btn small" onClick={() => onEdit(p)}>Edit</button><button className="btn small" onClick={() => onAdjust(p)}>Adjust</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No products found</b>Add a product or change the filters.</div>}
    </div>
  </>;
}

function PurchasesPage({ purchases, products, onAdd }: { purchases: Purchase[]; products: Product[]; onAdd: () => void }) {
  return <>
    <div className="page-head"><div><div className="eyebrow">Stock in</div><h1>Stock Purchases</h1><p className="sub">Record supplier purchases and restock inventory.</p></div><button className="btn primary" onClick={onAdd}>＋ Record purchase</button></div>
    <div className="panel"><div className="panel-head"><h2>Purchase history</h2></div>{purchases.length ? <div className="table-wrap"><table><thead><tr><th>Date</th><th>Supplier</th><th>Product</th><th>Quantity</th><th>Unit cost</th><th>Total</th><th>Reference</th></tr></thead><tbody>{[...purchases].sort((a,b) => b.date.localeCompare(a.date)).map(p => <tr key={p.id}><td>{p.date}</td><td>{p.supplier || '—'}</td><td><b>{p.productName}</b></td><td>{p.quantity}</td><td>{money(p.unitCost)}</td><td><b>{money(p.total)}</b></td><td>{p.reference || '—'}</td></tr>)}</tbody></table></div> : <div className="empty"><b>No stock purchases</b>Record the first purchase to add inventory.</div>}</div>
  </>;
}

function PurchaseModal({ products, onClose, onSaved }: { products: Product[]; onClose: () => void; onSaved: (p: Purchase) => Promise<void> }) {
  const [form, setForm] = useState({ date: today(), supplier: '', productId: '', quantity: 1, unitCost: 0, reference: '', remarks: '' });
  const product = products.find(p => p.id === form.productId);
  return <>
    <ModalHead title="Record stock purchase" onClose={onClose} />
    <div className="form-grid">
      <label className="form-field"><span>Purchase date</span><input type="date" value={form.date} onChange={e => setForm(v => ({ ...v, date: e.target.value }))} /></label>
      <label className="form-field"><span>Supplier</span><input value={form.supplier} onChange={e => setForm(v => ({ ...v, supplier: e.target.value }))} /></label>
      <label className="form-field"><span>Product *</span><select value={form.productId} onChange={e => setForm(v => ({ ...v, productId: e.target.value }))}><option value="">Choose product…</option>{products.filter(p => p.status === 'Active').map(p => <option value={p.id} key={p.id}>{p.name} ({p.stock} {p.unit})</option>)}</select></label>
      <label className="form-field"><span>Quantity *</span><input type="number" min="0.001" step="0.001" value={form.quantity} onChange={e => setForm(v => ({ ...v, quantity: Number(e.target.value) }))} /></label>
      <label className="form-field"><span>Unit cost (₹)</span><input type="number" min="0" step="0.01" value={form.unitCost} onChange={e => setForm(v => ({ ...v, unitCost: Number(e.target.value) }))} /></label>
      <label className="form-field"><span>Invoice / reference</span><input value={form.reference} onChange={e => setForm(v => ({ ...v, reference: e.target.value }))} /></label>
      <label className="form-field full"><span>Remarks</span><textarea value={form.remarks} onChange={e => setForm(v => ({ ...v, remarks: e.target.value }))} /></label>
      <div className="form-field full"><div className="total-strip"><span>Total purchase amount</span><b>{money(form.quantity * form.unitCost)}</b></div></div>
    </div>
    <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!product || form.quantity <= 0} onClick={() => onSaved({ id: id('PUR'), ...form, productName: product?.name || '', total: form.quantity * form.unitCost })}>Save purchase</button></div>
  </>;
}

function CustomersPage({ customers, orders }: { customers: Customer[]; orders: Order[] }) {
  const [query, setQuery] = useState('');
  const list = customers.filter(c => `${c.name} ${c.phone}`.toLowerCase().includes(query.toLowerCase()));
  return <>
    <div className="page-head"><div><div className="eyebrow">Customer directory</div><h1>Customers</h1><p className="sub">Customer records are created and reused automatically.</p></div></div>
    <div className="panel"><div className="panel-head"><h2>Customer list</h2><input className="field search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search name or phone…" /></div>{list.length ? <div className="table-wrap"><table><thead><tr><th>Customer</th><th>Phone</th><th>Location</th><th>Orders</th><th>Lifetime value</th><th>Pending</th></tr></thead><tbody>{list.map(c => { const theirs = orders.filter(o => o.customerId === c.id && !o.cancelled); return <tr key={c.id}><td><b>{c.name}</b></td><td>{c.phone}</td><td>{c.location} {c.state}</td><td>{theirs.length}</td><td><b>{money(theirs.reduce((s,o) => s + o.total, 0))}</b></td><td>{money(theirs.reduce((s,o) => s + o.balance, 0))}</td></tr>; })}</tbody></table></div> : <div className="empty"><b>No customers found</b>Customers appear after an order is saved.</div>}</div>
  </>;
}

function InvoicesPage({ orders, invoices, profile, onGenerate }: { orders: Order[]; invoices: Invoice[]; profile: Profile; onGenerate: (o: Order) => Promise<void> }) {
  const [selected, setSelected] = useState('');
  const order = orders.find(o => o.id === selected);
  const invoice = invoices.find(i => i.orderId === selected);
  return <>
    <div className="page-head"><div><div className="eyebrow">Billing</div><h1>Invoices</h1><p className="sub">Generate and print professional invoices.</p></div></div>
    <div className="panel no-print"><div className="toolbar"><select className="field" value={selected} onChange={e => setSelected(e.target.value)}><option value="">Choose an order…</option>{orders.map(o => <option value={o.id} key={o.id}>{o.id} · {o.customer}</option>)}</select>{order && <button className="btn" onClick={() => onGenerate(order)}>Generate invoice</button>}<button className="btn primary" disabled={!order} onClick={() => window.print()}><Printer size={16}/>Print / Save PDF</button></div></div>
    {order ? <div className="invoice-paper"><div className="invoice-top"><div><h2>{profile.name}</h2><div className="muted">{profile.address}<br/>{profile.phone}</div></div><div className="invoice-meta"><div className="eyebrow">Invoice</div><b>{invoice?.number || 'Not generated'}</b><div className="muted">Order: {order.id}</div><div className="muted">Date: {invoice?.date || today()}</div></div></div><div className="invoice-address"><div><b>Bill to</b><div>{order.customer}</div><div className="muted">{order.phone}<br/>{order.location} {order.state}</div></div><div><b>Delivery date</b><div>{order.deliveryDate || '—'}</div></div></div><div className="table-wrap"><table><thead><tr><th>Product</th><th>Qty</th><th>Unit</th><th>Price</th><th>Discount</th><th>Amount</th></tr></thead><tbody>{order.items.map((i, n) => <tr key={n}><td>{i.productName}</td><td>{i.quantity}</td><td>{i.unit}</td><td>{money(i.unitPrice)}</td><td>{money(i.discount)}</td><td>{money(i.quantity * i.unitPrice - i.discount)}</td></tr>)}</tbody></table></div><div className="invoice-total"><div><span>Subtotal</span><b>{money(order.subtotal)}</b></div>{order.deliveryCharge > 0 && <div><span>Delivery</span><b>{money(order.deliveryCharge)}</b></div>}<div><span>Advance paid</span><b>{money(order.advance)}</b></div><div className="grand"><span>Balance due</span><b>{money(order.balance)}</b></div></div><div className="invoice-payment"><b>Payment:</b> {order.paymentMode} · {order.paymentStatus}<br/><span className="muted">{order.remarks}</span></div><div className="footer-note">Thank you for choosing {profile.name}.</div></div> : <div className="empty panel"><b>No invoice selected</b>Select an order above.</div>}
  </>;
}

function ReportsPage({ orders, products, movements, customers, cloudMode, legacyAvailable, onBackup, onDeviceBackup, onLegacyBackup, onLegacyImport, onRestore, onMigrate }: { orders: Order[]; products: Product[]; movements: InventoryMovement[]; customers: Customer[]; cloudMode: boolean; legacyAvailable: boolean; onBackup: () => void; onDeviceBackup: () => void; onLegacyBackup: () => void; onLegacyImport: () => void; onRestore: (file: File) => void; onMigrate: (file: File) => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const filtered = orders.filter(o => (!from || o.date >= from) && (!to || o.date <= to));
  async function exportExcel() {
    const headers = ['Order ID', 'Date', 'Customer', 'Phone', 'Products', 'Subtotal', 'Delivery', 'Total', 'Advance', 'Balance', 'Payment Mode', 'Payment Status', 'Delivery Status'];
    const rows = filtered.map(o => [
      o.id, o.date, o.customer, o.phone, o.items.map(i => i.productName).join('; '),
      o.subtotal, o.deliveryCharge, o.total, o.advance, o.balance, o.paymentMode,
      o.paymentStatus, o.deliveryStatus,
    ]);
    const file = await makeXlsx([headers, ...rows]);
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `venoria-orders-${today()}.xlsx`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function exportCSV() {
    const headers = ['Order ID', 'Date', 'Customer', 'Phone', 'Products', 'Total', 'Balance', 'Payment Status'];
    const rows = filtered.map(o => [o.id, o.date, o.customer, o.phone, o.items.map(i => i.productName).join('; '), o.total, o.balance, o.paymentStatus]);
    const csv = [headers, ...rows].map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `venoria-orders-${today()}.csv`; a.click(); URL.revokeObjectURL(url);
  }
  return <>
    <div className="page-head"><div><div className="eyebrow">Business intelligence</div><h1>Reports & Analytics</h1><p className="sub">Export records and review stock movements.</p></div></div>
    <div className="panel"><div className="panel-head"><h2>Filtered reports</h2><div className="toolbar"><input className="field" type="date" value={from} onChange={e => setFrom(e.target.value)} /><input className="field" type="date" value={to} onChange={e => setTo(e.target.value)} /><button className="btn" onClick={() => void exportCSV().catch(error => window.alert(error instanceof Error ? error.message : 'CSV export failed.'))}>Download CSV</button><button className="btn primary" onClick={() => void exportExcel().catch(error => window.alert(error instanceof Error ? error.message : 'Excel export failed.'))}><ArrowDownToLine size={16}/>Download Excel</button><button className="btn" onClick={() => window.print()}>Print / PDF</button></div></div><div className="report-summary"><div><span>Filtered sales</span><b>{money(filtered.reduce((s,o) => s + o.total, 0))}</b></div><div><span>Orders</span><b>{filtered.length}</b></div><div><span>Pending balance</span><b>{money(filtered.reduce((s,o) => s + o.balance, 0))}</b></div><div><span>Inventory value</span><b>{money(products.reduce((s,p) => s + p.stock * p.purchaseCost, 0))}</b></div></div></div>
    <div className="panel"><div className="panel-head"><h2>Stock movement history</h2></div>{movements.length ? <div className="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th>Type</th><th>Added</th><th>Deducted</th><th>Previous</th><th>New stock</th><th>Order</th></tr></thead><tbody>{[...movements].sort((a,b) => b.date.localeCompare(a.date)).slice(0,100).map(m => <tr key={m.id}><td>{new Date(m.date).toLocaleString('en-IN')}</td><td>{m.productName}</td><td>{m.type}</td><td>{m.quantityAdded || '—'}</td><td>{m.quantityDeducted || '—'}</td><td>{m.previousStock}</td><td><b>{m.newStock}</b></td><td>{m.relatedOrderId || '—'}</td></tr>)}</tbody></table></div> : <div className="empty"><b>No inventory movements</b>Purchases and orders will create traceable entries.</div>}</div>
    <div className="settings-grid"><div className="settings-card"><h3>JSON backup</h3><p>Download every business record for safe recovery.</p><button className="btn primary" onClick={onBackup}>Download backup</button></div><div className="settings-card"><h3>{cloudMode ? 'Import backup into shared cloud' : 'Restore backup'}</h3><p>{cloudMode ? 'Cloud import is insert-only and stops if cloud records already exist.' : 'Restore replaces local records only after explicit confirmation.'}</p><input className="field" type="file" accept=".json,application/json" onChange={e => e.target.files?.[0] && onRestore(e.target.files[0])}/></div></div>
    {!cloudMode && legacyAvailable && <div className="settings-card migration-card"><h3>Older browser data found</h3><p>The original app used localStorage. This workflow exports a backup before adding those records to IndexedDB. It keeps the original localStorage entry and skips conflicting record IDs.</p><div className="toolbar"><button className="btn" onClick={onLegacyBackup}>Download old browser backup</button><button className="btn primary" onClick={onLegacyImport}>Back up and import old browser records</button></div></div>}
    {cloudMode && <div className="settings-card migration-card"><h3>Move existing records to Supabase</h3><p>First export JSON from the old app/browser, then select that backup below. A second backup copy is downloaded before import. The source remains untouched, and import stops if the cloud business already has records.</p><div className="toolbar"><input className="field" type="file" accept=".json,application/json" id="migration-backup" /><button className="btn" onClick={() => { const file = (document.getElementById('migration-backup') as HTMLInputElement | null)?.files?.[0]; if (!file) { window.alert('Choose a Venoria JSON backup exported from the old app first.'); return; } onMigrate(file); }}>Back up and migrate selected file</button><button className="btn small" onClick={onDeviceBackup}>Export this device’s IndexedDB</button></div></div>}
  </>;
}

function SettingsPage({ profile, fields, onProfile, onFields }: { profile: Profile; fields: CustomField[]; onProfile: (p: Profile) => Promise<void>; onFields: (f: CustomField[]) => Promise<void> }) {
  const [business, setBusiness] = useState(profile);
  const [custom, setCustom] = useState<CustomField[]>(fields);
  const [name, setName] = useState('');
  const [type, setType] = useState<CustomField['type']>('text');
  return <>
    <div className="page-head"><div><div className="eyebrow">Configuration</div><h1>Settings</h1><p className="sub">Manage business profile, categories and custom fields.</p></div></div>
    <div className="settings-grid">
      <div className="settings-card"><h3>Business profile</h3><p>These details appear on generated invoices.</p><div className="form-grid"><label className="form-field full"><span>Business name</span><input value={business.name} onChange={e => setBusiness(v => ({ ...v, name: e.target.value }))}/></label><label className="form-field full"><span>Phone number</span><input value={business.phone} onChange={e => setBusiness(v => ({ ...v, phone: e.target.value }))}/></label><label className="form-field full"><span>Business address</span><textarea value={business.address} onChange={e => setBusiness(v => ({ ...v, address: e.target.value }))}/></label></div><div style={{marginTop:13}}><button className="btn primary" onClick={() => onProfile(business)}>Save profile</button></div></div>
      <div className="settings-card"><h3>Custom order fields</h3><p>Add text, number, date, dropdown or checkbox fields.</p><div className="toolbar"><input className="field" value={name} onChange={e => setName(e.target.value)} placeholder="Field name"/><select className="field" value={type} onChange={e => setType(e.target.value as CustomField['type'])}><option value="text">Text</option><option value="number">Number</option><option value="date">Date</option><option value="dropdown">Dropdown</option><option value="checkbox">Checkbox</option></select><button className="btn primary" onClick={() => { if (!name.trim()) return; setCustom(v => [...v, { id: id('FIELD'), name: name.trim(), type }]); setName(''); }}>＋ Add</button></div><div className="custom-list">{custom.map(f => <div key={f.id}><span><b>{f.name}</b> · {f.type}</span><button className="icon-btn" onClick={() => setCustom(v => v.filter(x => x.id !== f.id))}><X size={15}/></button></div>)}</div><button className="btn" style={{marginTop:12}} onClick={() => onFields(custom)}>Save custom fields</button></div>
    </div>
  </>;
}

async function downloadBackup() {
  const backup = await createBackup();
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `venoria-backup-${today()}.json`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadDeviceBackup() {
  const backup = await createDeviceBackup();
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `venoria-device-backup-${today()}.json`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadLegacyBackup(setNotice: (message: string) => void) {
  try {
    const raw = readLegacyLocalStorage();
    if (!raw) throw new Error('No legacy localStorage backup was found for this app origin.');
    const blob = new Blob([raw], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `venoria-legacy-backup-${today()}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Legacy backup download started. Keep the file before importing.');
  } catch (error) {
    setNotice(error instanceof Error ? error.message : 'Legacy backup could not be downloaded.');
  }
}

async function importLegacyStorage(refresh: () => Promise<void>, setNotice: (message: string) => void) {
  try {
    const raw = readLegacyLocalStorage();
    if (!raw) throw new Error('No legacy localStorage backup was found for this app origin.');
    const backup = normalizeBackup(JSON.parse(raw));
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `venoria-pre-import-backup-${today()}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (!window.confirm('A backup copy download has started. Save it first, then confirm to add missing records to IndexedDB. Existing local records and the original localStorage data will not be overwritten or deleted. Continue?')) return;
    const added = await mergeBackupLocally(backup);
    await refresh();
    setNotice(`${added} legacy records were added. Existing records were preserved.`);
  } catch (error) {
    setNotice(error instanceof Error ? error.message : 'Legacy data could not be imported.');
  }
}

async function restoreBackup(file: File, refresh: () => Promise<void>, setNotice: (m: string) => void) {
  try {
    const backup = normalizeBackup(JSON.parse(await file.text()));
    const confirmation = cloudConfigured
      ? 'Import only if the cloud business is empty? Existing cloud records will never be overwritten.'
      : 'Replace all current Venoria ERP records with this backup? Download a backup first if needed.';
    if (!window.confirm(confirmation)) return;
    await importBackup(backup);
    await refresh();
    setNotice(cloudConfigured ? 'Backup imported to shared cloud.' : 'Backup restored successfully.');
  } catch (error) {
    setNotice(error instanceof Error ? error.message : 'Backup could not be restored.');
  }
}

async function migrateToCloud(file: File, refresh: () => Promise<void>, setNotice: (message: string) => void) {
  try {
    const backup = normalizeBackup(JSON.parse(await file.text()));
    const migrated = await migrateDeviceDataToCloud(backup);
    if (!migrated) return;
    await refresh();
    setNotice('Backup records were copied to Supabase. The source data remains unchanged.');
  } catch (error) {
    setNotice(error instanceof Error ? error.message : 'Device records could not be migrated.');
  }
}

function normalizeBackup(input: Record<string, unknown>): Record<string, unknown> {
    if (input.format === 'venoria-bakery-backup' && Array.isArray(input.orders)) return input;
    if (!Array.isArray(input.orders) || !Array.isArray(input.customFields) || typeof input.profile !== 'object' || !input.profile) {
      throw new Error('This is not a supported Venoria backup.');
    }
    const oldProfile = input.profile as { name?: string; phone?: string; address?: string };
    const customers = new Map<string, Customer>();
    const orders: Order[] = input.orders.map((raw, index) => {
      const old = raw as Record<string, unknown>;
      const orderId = String(old.id || `LEGACY-${index + 1}`);
      const name = String(old.customer || '');
      const phone = String(old.phone || '');
      const customerId = `legacy-${phone || name || orderId}`;
      if (name) customers.set(customerId, {
        id: customerId, name, phone, location: String(old.location || ''),
        state: String(old.state || ''), notes: '',
      });
      const quantity = Number(old.qty || 1);
      const unitPrice = Number(old.unitPrice || 0);
      const total = Number(old.amount || quantity * unitPrice);
      const advance = Number(old.advance || 0);
      return {
        id: orderId, date: String(old.date || today()), deliveryDate: String(old.delivery || ''),
        deliveryStatus: 'Pending', customerId, customer: name, phone,
        location: String(old.location || ''), state: String(old.state || ''),
        customerNotes: '', remarks: String(old.remarks || ''),
        items: [{
          productId: '', productName: String(old.product || ''), quantity,
          unit: 'Pieces', weight: String(old.weight || ''), unitPrice, discount: 0, availableStock: 0,
        }],
        subtotal: total, discount: 0, deliveryCharge: 0, total, advance,
        balance: Math.max(0, total - advance),
        paymentMode: (['Cash', 'UPI', 'Card', 'Bank Transfer', 'Other'].includes(String(old.paymentMode)) ? old.paymentMode : 'Cash') as Order['paymentMode'],
        paymentStatus: advance >= total ? 'Paid' : advance > 0 ? 'Partially Paid' : 'Pending',
        custom: (old.custom as Record<string, string | number | boolean>) || {},
      };
    });
    const customFields = (input.customFields as Array<{ name?: string; type?: string }>).map((field, index) => ({
      id: `legacy-field-${index + 1}`,
      name: field.name || `Custom field ${index + 1}`,
      type: (['text', 'number', 'date', 'dropdown', 'checkbox'].includes(String(field.type)) ? field.type : 'text') as CustomField['type'],
    }));
    return {
      format: 'venoria-bakery-backup', version: 2, exportedAt: new Date().toISOString(),
      products: [], categories: [], customers: [...customers.values()], orders, movements: [],
      suppliers: [], purchases: [], payments: [], invoices: [], customFields,
      settings: [{ id: 'profile', name: oldProfile.name || 'Venoria Enterprises', phone: oldProfile.phone || '', address: oldProfile.address || '' }],
    };
}

function OrderModal({ products, customers, fields, order, onClose, onSaved }: { products: Product[]; customers: Customer[]; fields: CustomField[]; order?: Order; onClose: () => void; onSaved: (o: Order) => Promise<void> }) {
  const blankItem: OrderItem = { productId: '', productName: '', quantity: 1, unit: 'Pieces', weight: '', unitPrice: 0, discount: 0, availableStock: 0 };
  const [form, setForm] = useState<Order>(order || {
    id: `VEN-${Date.now().toString().slice(-7)}`, date: today(), deliveryDate: '', deliveryStatus: 'Pending',
    customerId: `CUS-${Date.now().toString().slice(-7)}`, customer: '', phone: '', location: '', state: '',
    customerNotes: '', remarks: '', items: [blankItem], subtotal: 0, discount: 0, deliveryCharge: 0,
    total: 0, advance: 0, balance: 0, paymentMode: 'Cash', paymentStatus: 'Pending', custom: {},
  });
  const [customerQuery, setCustomerQuery] = useState(form.customer);
  const [custom, setCustom] = useState<Record<string, string | number | boolean>>(form.custom || {});

  const subtotal = form.items.reduce((sum, i) => sum + i.quantity * i.unitPrice - i.discount, 0);
  const total = Math.max(0, subtotal - form.discount + form.deliveryCharge);
  const balance = Math.max(0, total - form.advance);
  const paymentStatus: Order['paymentStatus'] = balance <= 0 && total > 0 ? 'Paid' : form.advance > 0 ? 'Partially Paid' : 'Pending';

  function selectCustomer(name: string) {
    setCustomerQuery(name);
    const c = customers.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (c) setForm(v => ({ ...v, customerId: c.id, customer: c.name, phone: c.phone, location: c.location, state: c.state, customerNotes: c.notes }));
    else setForm(v => ({ ...v, customer: name, customerId: `CUS-${Date.now().toString().slice(-7)}` }));
  }

  function updateItem(index: number, patch: Partial<OrderItem>) {
    setForm(v => ({ ...v, items: v.items.map((item, i) => i === index ? { ...item, ...patch } : item) }));
  }
  function selectProduct(index: number, product: Product) {
    updateItem(index, { productId: product.id, productName: product.name, unit: product.unit, unitPrice: product.sellingPrice, availableStock: product.stock });
  }
  async function save() {
    if (!form.customer.trim()) { alert('Enter a customer name.'); return; }
    if (!form.items.length || form.items.some(i => !i.productId || i.quantity <= 0)) { alert('Add at least one valid product and quantity.'); return; }
    for (const item of form.items) {
      const product = products.find(p => p.id === item.productId);
      if (product && item.quantity > product.stock && !order) { alert(`Insufficient stock for ${product.name}. Available: ${product.stock} ${product.unit}.`); return; }
    }
    await onSaved({ ...form, customer: form.customer.trim(), customerNotes: form.customerNotes, subtotal, total, balance, paymentStatus, custom });
  }

  return <>
    <ModalHead title={order ? 'Edit order' : 'Create new order'} onClose={onClose} />
    <div className="form-sections">
      <section><h3>Customer information</h3><div className="form-grid">
        <label className="form-field"><span>Customer name *</span><input value={customerQuery} list="customer-list" onChange={e => selectCustomer(e.target.value)} /><datalist id="customer-list">{customers.map(c => <option key={c.id} value={c.name}/>)}</datalist></label>
        <label className="form-field"><span>Phone number</span><input value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))}/></label>
        <label className="form-field"><span>Location / address</span><input value={form.location} onChange={e => setForm(v => ({ ...v, location: e.target.value }))}/></label>
        <label className="form-field"><span>State</span><input value={form.state} onChange={e => setForm(v => ({ ...v, state: e.target.value }))}/></label>
        <label className="form-field full"><span>Customer notes</span><textarea value={form.customerNotes} onChange={e => setForm(v => ({ ...v, customerNotes: e.target.value }))}/></label>
      </div></section>
      <section><h3>Order information</h3><div className="form-grid">
        <label className="form-field"><span>Order ID</span><input value={form.id} disabled/></label>
        <label className="form-field"><span>Order date</span><input type="date" value={form.date} onChange={e => setForm(v => ({ ...v, date: e.target.value }))}/></label>
        <label className="form-field"><span>Expected delivery</span><input type="date" value={form.deliveryDate} onChange={e => setForm(v => ({ ...v, deliveryDate: e.target.value }))}/></label>
        <label className="form-field"><span>Delivery status</span><select value={form.deliveryStatus} onChange={e => setForm(v => ({ ...v, deliveryStatus: e.target.value as Order['deliveryStatus'] }))}>{['Pending','Confirmed','In Preparation','Ready','Delivered','Cancelled'].map(s => <option key={s}>{s}</option>)}</select></label>
        <label className="form-field full"><span>Order remarks</span><textarea value={form.remarks} onChange={e => setForm(v => ({ ...v, remarks: e.target.value }))}/></label>
      </div></section>
      <section><div className="section-head"><h3>Product items</h3><button className="btn small" onClick={() => setForm(v => ({ ...v, items: [...v.items, { ...blankItem }] }))}>＋ Add product</button></div>
        <div className="order-items">{form.items.map((item, index) => <OrderItemRow key={index} index={index} item={item} products={products} onChange={(patch) => updateItem(index, patch)} onSelect={(p) => selectProduct(index, p)} onRemove={() => setForm(v => ({ ...v, items: v.items.filter((_,i) => i !== index) }))}/>)}</div>
      </section>
      <section><h3>Payment information</h3><div className="form-grid">
        <label className="form-field"><span>Payment mode</span><select value={form.paymentMode} onChange={e => setForm(v => ({ ...v, paymentMode: e.target.value as Order['paymentMode'] }))}>{['Cash','UPI','Card','Bank Transfer','Other'].map(s => <option key={s}>{s}</option>)}</select></label>
        <label className="form-field"><span>Advance paid (₹)</span><input type="number" min="0" step="0.01" value={form.advance} onChange={e => setForm(v => ({ ...v, advance: Math.max(0, Number(e.target.value)) }))}/></label>
        <label className="form-field"><span>Delivery charge (₹)</span><input type="number" min="0" step="0.01" value={form.deliveryCharge} onChange={e => setForm(v => ({ ...v, deliveryCharge: Math.max(0, Number(e.target.value)) }))}/></label>
        <label className="form-field"><span>Discount (₹)</span><input type="number" min="0" step="0.01" value={form.discount} onChange={e => setForm(v => ({ ...v, discount: Math.max(0, Number(e.target.value)) }))}/></label>
      </div><div className="order-totals"><div><span>Subtotal</span><b>{money(subtotal)}</b></div><div><span>Total amount</span><b>{money(total)}</b></div><div><span>Advance paid</span><b>{money(form.advance)}</b></div><div className="grand"><span>Remaining balance</span><b>{money(balance)}</b></div><div><span>Payment status</span><b>{paymentStatus}</b></div></div></section>
      {fields.length > 0 && <section><h3>Custom fields</h3><div className="form-grid">{fields.map(f => <label className="form-field" key={f.id}><span>{f.name}</span>{f.type === 'checkbox' ? <input type="checkbox" checked={Boolean(custom[f.name])} onChange={e => setCustom(v => ({ ...v, [f.name]: e.target.checked }))}/> : f.type === 'dropdown' ? <select value={String(custom[f.name] || '')} onChange={e => setCustom(v => ({ ...v, [f.name]: e.target.value }))}><option value="">Choose…</option>{(f.options || []).map(o => <option key={o}>{o}</option>)}</select> : <input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={String(custom[f.name] || '')} onChange={e => setCustom(v => ({ ...v, [f.name]: f.type === 'number' ? Number(e.target.value) : e.target.value }))}/>}</label>)}</div></section>}
    </div>
    <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save order</button></div>
  </>;
}

function OrderItemRow({ index, item, products, onChange, onSelect, onRemove }: { index: number; item: OrderItem; products: Product[]; onChange: (p: Partial<OrderItem>) => void; onSelect: (p: Product) => void; onRemove: () => void }) {
  const [query, setQuery] = useState(item.productName);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const q = query.trim().toLowerCase();
  const matches = q ? products.filter(p => p.status === 'Active' && `${p.name} ${p.category}`.toLowerCase().includes(q)).sort((a,b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name)).slice(0,8) : [];
  function choose(p: Product) { setQuery(p.name); setOpen(false); onSelect(p); }
  function keyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(v => Math.min(v + 1, matches.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive(v => Math.max(v - 1, 0)); }
    if (e.key === 'Enter' && open && matches[active]) { e.preventDefault(); choose(matches[active]); }
    if (e.key === 'Escape') setOpen(false);
  }
  const lineTotal = item.quantity * item.unitPrice - item.discount;
  return <div className="order-item">
    <div className="autocomplete"><input value={query} placeholder="Search product…" onFocus={() => setOpen(true)} onChange={e => { setQuery(e.target.value); setOpen(true); setActive(0); onChange({ productId: '', productName: e.target.value }); }} onKeyDown={keyDown}/>{open && query && <div className="suggestions">{matches.length ? matches.map((p,i) => <button type="button" key={p.id} className={i === active ? 'active' : ''} onMouseDown={(e) => { e.preventDefault(); choose(p); }}><b>{p.name}</b><span>{p.category} · {money(p.sellingPrice)} · {p.stock} {p.unit}</span></button>) : <div className="no-match">No matching products</div>}</div>}</div>
    <input type="number" min="0.001" step="0.001" value={item.quantity} onChange={e => onChange({ quantity: Math.max(0, Number(e.target.value)) })} title="Quantity"/>
    <input value={item.unit} onChange={e => onChange({ unit: e.target.value })} title="Unit"/>
    <input type="number" min="0" step="0.01" value={item.unitPrice} onChange={e => onChange({ unitPrice: Math.max(0, Number(e.target.value)) })} title="Unit price"/>
    <input type="number" min="0" step="0.01" value={item.discount} onChange={e => onChange({ discount: Math.max(0, Number(e.target.value)) })} title="Discount"/>
    <div className="line-stock"><b>{money(lineTotal)}</b><span className={item.availableStock <= 0 ? 'danger-text' : ''}>Stock: {item.availableStock}</span></div>
    <button className="icon-btn danger" onClick={onRemove} aria-label="Remove item"><X size={16}/></button>
  </div>;
}

function LoginScreen({ onLogin }: { onLogin: (session: Session | null) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      onLogin(await signIn(email.trim(), password));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  }
  return <div className="auth-screen"><form className="auth-card" onSubmit={submit}>
    <div className="brand-mark">V</div><div className="eyebrow">VENORIA ENTERPRISES</div><h1>Sign in to your business</h1>
    <p className="muted">Use the admin account created in Supabase Authentication.</p>
    <label className="form-field"><span>Email</span><input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)}/></label>
    <label className="form-field"><span>Password</span><input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)}/></label>
    {error && <div className="auth-error" role="alert">{error}</div>}
    <button className="btn primary auth-submit" disabled={submitting}>{submitting ? 'Signing in…' : 'Sign in'}</button>
    <small>Account creation is managed by the business administrator. No service-role key is used in this app.</small>
  </form></div>;
}

function LoadError({ message, onRetry, onSignOut }: { message: string; onRetry: () => void; onSignOut?: () => void }) {
  return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">V</div><div className="eyebrow">DATA CONNECTION</div><h1>Business data unavailable</h1><p className="auth-error" role="alert">{message}</p><p className="muted">Cloud records were not replaced with empty data. Check your connection and try again. Offline edits are not queued.</p><button className="btn primary auth-submit" onClick={onRetry}>Retry connection</button>{onSignOut && <button className="btn" onClick={onSignOut}>Sign out</button>}</div></div>;
}

function ConfigurationRequired() {
  return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">V</div><div className="eyebrow">DEPLOYMENT SETUP</div><h1>Connect Venoria to Supabase</h1><p>The production build will not start in local-only mode. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in Vercel, apply the SQL migration, then redeploy.</p><p>Follow the deployment checklist in <b>README.md</b>. Never use the Supabase service-role key in the frontend.</p></div></div>;
}

export default App;
