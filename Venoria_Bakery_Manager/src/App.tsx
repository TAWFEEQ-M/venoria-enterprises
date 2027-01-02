import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Archive, ArrowDownToLine, Boxes, ChevronRight, CircleDollarSign,
  ClipboardList, LayoutDashboard, PackagePlus, Menu, Printer, ReceiptText,
  Settings, ShoppingCart, Trash2, Users, Warehouse,
  X,
} from 'lucide-react';
import { migrateLegacyData, readLegacyLocalStorage } from './db';
import {
  clearInventoryMovementHistory, createBackup, createInvoice, listRecords, mergeBackupLocally, saveProduct, saveProfileAndFields,
} from './storage';
import {
  formatSellingPrice, formatStockQuantity, getOrderUnitPrice, getOrderUnits, getSaleUnit,
  getStockSellingValue, orderQuantityToStock, stockQuantityInOrderUnit,
} from './productUnits';
import {
  connectDeviceBackupFile, disconnectDeviceBackupFile, flushDeviceBackup, getDeviceBackupStatus,
  initializeDeviceBackup, pickDeviceBackupFile, requestDeviceBackupPermission,
  runWithDeviceBackupPaused, subscribeDeviceBackup,
} from './deviceBackup';
import type { DeviceBackupStatus } from './deviceBackup';
import { addPurchase, cancelOrder, deleteOrder, deleteProduct, manualAdjustProduct, saveOrderWithStock } from './inventory';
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

function withBackupStatus(message: string, backupStatus: DeviceBackupStatus) {
  if (backupStatus.status === 'conflict') return `${message} Browser data was saved, but the backup file changed elsewhere; automatic file updates are paused.`;
  if (backupStatus.status === 'permission-needed') return `${message} Browser data was saved; allow file access to update the backup file.`;
  if (backupStatus.status === 'error') return `${message} Browser data was saved, but the file backup failed: ${backupStatus.message || 'unknown error'}`;
  return message;
}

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
  const [storageReady, setStorageReady] = useState(false);
  const [legacyAvailable, setLegacyAvailable] = useState(false);
  const [deviceBackupStatus, setDeviceBackupStatus] = useState<DeviceBackupStatus>(getDeviceBackupStatus());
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
    let alive = true;
    try {
      setLegacyAvailable(Boolean(readLegacyLocalStorage()));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Legacy browser storage could not be read.');
    }
    void migrateLegacyData().then(() => {
      if (alive) setStorageReady(true);
    }).catch(error => {
      if (!alive) return;
      setLoadError(error instanceof Error ? error.message : 'Local database could not be opened.');
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    setLoading(true);
    void refresh().catch(error => {
      const message = error instanceof Error ? error.message : 'Business records could not be loaded.';
      setLoadError(message);
      setNotice(message);
    }).finally(() => setLoading(false));
  }, [storageReady]);

  useEffect(() => {
    if (!storageReady) return;
    const unsubscribe = subscribeDeviceBackup(setDeviceBackupStatus);
    void initializeDeviceBackup();
    return unsubscribe;
  }, [storageReady]);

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
      setNotice(withBackupStatus(success, await flushDeviceBackup()));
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

  if (loading) return <div className="loading"><div className="spinner" /><b>Opening Venoria workspace…</b></div>;
  if (loadError) return <LoadError message={loadError} onRetry={() => {
    setLoading(true);
    setLoadError('');
    void refresh().catch(error => {
      setLoadError(error instanceof Error ? error.message : 'Local business records could not be loaded.');
    }).finally(() => setLoading(false));
  }} />;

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
        <div className="sidebar-foot"><span>DEVICE-LOCAL DATA</span><small>IndexedDB · separate on each device; use backups to transfer</small></div>
      </aside>
      {mobileNavOpen && <button className="nav-scrim" aria-label="Close navigation menu" onClick={() => setMobileNavOpen(false)} />}
      <main>
        <header className="topbar">
          <div className="topbar-leading"><button className="mobile-menu-btn" aria-label="Open navigation menu" onClick={() => setMobileNavOpen(v => !v)}><Menu size={20}/></button><div className="crumb">Venoria Enterprises <ChevronRight size={12} /> <b>{nav.find(n => n.key === page)?.label}</b></div></div>
          <div className="topbar-actions"><span className="connection-pill local">On this device</span><span>{new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span><div className="avatar">V</div></div>
        </header>
        <div className="content">
          {page === 'dashboard' && <Dashboard orders={orders} products={products} openOrder={openNewOrder} navigate={navigate} />}
          {page === 'orders' && <OrdersPage orders={orders} openOrder={openEditOrder} onNew={openNewOrder} onCancel={(order) => confirm(() => cancelOrder(order), 'Order cancelled and stock reversed.')} onDelete={(order) => { if (window.confirm('Delete this order? Inventory will be reversed and movement history retained.')) confirm(() => deleteOrder(order), 'Order deleted; inventory history retained.'); }} />}
          {page === 'inventory' && <InventoryPage products={products} movements={movements} onAdd={openAddProduct} onEdit={openEditProduct} onAdjust={openAdjustProduct} onDelete={(product) => { if (window.confirm(`Delete "${product.name}"? Its stock must be zero and it cannot be used by an active order. Historical orders and stock movement records will be retained.`)) void confirm(() => deleteProduct(product), 'Product deleted; historical records retained.'); }} />}
          {page === 'purchases' && <PurchasesPage purchases={purchases} products={products} onAdd={openPurchase} />}
          {page === 'customers' && <CustomersPage customers={customers} orders={orders} />}
          {page === 'invoices' && <InvoicesPage orders={orders} invoices={invoices} profile={profile} onGenerate={async (order) => { const number = `INV-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`; await confirm(() => createInvoice({ id: id('INV'), number, orderId: order.id, date: today() }), 'Invoice generated.'); }} />}
          {page === 'reports' && <ReportsPage orders={orders} products={products} movements={movements} customers={customers} legacyAvailable={legacyAvailable} backupStatus={deviceBackupStatus} onDeleteMovementHistory={() => {
            if (!movements.length) return;
            const confirmed = window.confirm(`Delete all ${movements.length} stock movement records from this device? Current stock, products, orders, customers, purchases, and invoices will remain unchanged. This cannot be undone. Download a JSON backup first if you may need this history.`);
            if (confirmed) void confirm(async () => { await clearInventoryMovementHistory(); }, 'Stock movement history cleared. Current stock and business records were kept.');
          }} onBackup={() => downloadBackup()} onLegacyBackup={() => downloadLegacyBackup(setNotice)} onLegacyImport={() => importLegacyStorage(refresh, setNotice)} onRestore={(file) => restoreBackup(file, refresh, setNotice)} onConnectBackup={() => connectBackup(refresh, setNotice)} onAllowBackup={() => allowBackupPermission(setNotice)} onDisconnectBackup={() => disconnectBackup(setNotice)} />}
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

type ProductDraft = Omit<Product, 'unit' | 'stock' | 'minStock' | 'saleUnit' | 'unitWeightGrams' | 'sellingPriceBasis'> & {
  saleUnit: Product['unit'];
  unitWeightGrams: number;
  sellingPriceBasis: NonNullable<Product['sellingPriceBasis']>;
  stockCount: number;
  minStockCount: number;
};

function createProductDraft(product?: Product): ProductDraft {
  const weight = product?.unitWeightGrams || 0;
  return {
    id: product?.id || id('PROD'),
    name: product?.name || '',
    category: product?.category || 'Cakes',
    description: product?.description || '',
    sku: product?.sku || '',
    saleUnit: product?.saleUnit || product?.unit || 'Pieces',
    unitWeightGrams: weight,
    sellingPriceBasis: product?.sellingPriceBasis || 'sale_unit',
    sellingPrice: product?.sellingPrice || 0,
    purchaseCost: product?.purchaseCost || 0,
    stockCount: weight > 0 ? (product?.stock || 0) / weight : product?.stock || 0,
    minStockCount: weight > 0 ? (product?.minStock || 0) / weight : product?.minStock ?? 5,
    supplier: product?.supplier || '',
    status: product?.status || 'Active',
  };
}

function ProductModal({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved: (p: Product) => Promise<void> }) {
  const [form, setForm] = useState<ProductDraft>(() => createProductDraft(product));
  const isMassUnit = form.saleUnit === 'Grams' || form.saleUnit === 'Kilograms';
  const canWeighPerSaleUnit = ['Pieces', 'Boxes', 'Packets', 'Dozens'].includes(form.saleUnit);
  const hasPackageWeight = canWeighPerSaleUnit && form.unitWeightGrams > 0;
  const canPriceByGram = isMassUnit || hasPackageWeight;
  const unitConfigurationLocked = Boolean(product && (product.stock > 0 || product.unitWeightGrams));
  const stockUnit = hasPackageWeight ? 'Grams' : form.saleUnit;
  const stock = hasPackageWeight ? form.stockCount * form.unitWeightGrams : form.stockCount;
  const minStock = hasPackageWeight ? form.minStockCount * form.unitWeightGrams : form.minStockCount;
  const previewProduct: Product = {
    id: form.id,
    name: form.name,
    category: form.category,
    description: form.description,
    sku: form.sku,
    unit: stockUnit,
    saleUnit: form.saleUnit,
    unitWeightGrams: hasPackageWeight ? form.unitWeightGrams : undefined,
    sellingPriceBasis: canPriceByGram ? form.sellingPriceBasis : 'sale_unit',
    sellingPrice: form.sellingPrice,
    purchaseCost: form.purchaseCost,
    stock,
    minStock,
    supplier: form.supplier,
    status: form.status,
  };

  function set<K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) {
    setForm(current => ({ ...current, [key]: value }));
  }

  function changeSaleUnit(nextUnit: Product['unit']) {
    setForm(current => {
      const currentIsMass = current.saleUnit === 'Grams' || current.saleUnit === 'Kilograms';
      const nextIsMass = nextUnit === 'Grams' || nextUnit === 'Kilograms';
      let count = current.stockCount;
      let minimum = current.minStockCount;
      const toGrams = (quantity: number) => current.unitWeightGrams > 0 && !currentIsMass
        ? quantity * current.unitWeightGrams
        : current.saleUnit === 'Kilograms'
          ? quantity * 1000
          : current.saleUnit === 'Grams'
            ? quantity
            : undefined;
      const totalGrams = toGrams(current.stockCount);
      const minimumGrams = toGrams(current.minStockCount);
      if (totalGrams !== undefined) {
        count = nextUnit === 'Kilograms' ? totalGrams / 1000
          : nextUnit === 'Grams' ? totalGrams
            : current.unitWeightGrams > 0 ? totalGrams / current.unitWeightGrams
              : count;
      }
      if (minimumGrams !== undefined) {
        minimum = nextUnit === 'Kilograms' ? minimumGrams / 1000
          : nextUnit === 'Grams' ? minimumGrams
            : current.unitWeightGrams > 0 ? minimumGrams / current.unitWeightGrams
              : minimum;
      }
      return {
        ...current,
        saleUnit: nextUnit,
        stockCount: count,
        minStockCount: minimum,
        sellingPriceBasis: !nextIsMass && current.unitWeightGrams <= 0 ? 'sale_unit' : current.sellingPriceBasis,
      };
    });
  }

  function changeUnitWeight(nextWeight: number) {
    setForm(current => {
      const unitWeightGrams = product?.unitWeightGrams ? Math.max(0.001, nextWeight) : nextWeight;
      if (current.unitWeightGrams <= 0 || unitWeightGrams <= 0) {
        return { ...current, unitWeightGrams };
      }
      const stockGrams = current.stockCount * current.unitWeightGrams;
      const minimumStockGrams = current.minStockCount * current.unitWeightGrams;
      return {
        ...current,
        unitWeightGrams,
        stockCount: stockGrams / unitWeightGrams,
        minStockCount: minimumStockGrams / unitWeightGrams,
      };
    });
  }

  return <>
    <ModalHead title={product ? 'Edit product' : 'Add product'} onClose={onClose} />
    <div className="form-grid">
      <label className="form-field"><span>Product name *</span><input value={form.name} onChange={e => set('name', e.target.value)} required /></label>
      <label className="form-field"><span>Category *</span><input value={form.category} list="categories" onChange={e => set('category', e.target.value)} required /><datalist id="categories"><option>Cakes</option><option>Pastries</option><option>Cookies</option><option>Breads</option><option>Chocolates</option><option>Cupcakes</option><option>Snacks</option><option>Custom Orders</option></datalist></label>
      <label className="form-field"><span>SKU / product code</span><input value={form.sku} onChange={e => set('sku', e.target.value)} /></label>
      <label className="form-field"><span>Selling unit</span><select value={form.saleUnit} disabled={unitConfigurationLocked} onChange={e => changeSaleUnit(e.target.value as Product['unit'])}>{['Pieces','Kilograms','Grams','Boxes','Packets','Litres','Dozens'].map(u => <option key={u} disabled={form.unitWeightGrams > 0 && u === 'Litres'}>{u}</option>)}</select></label>
      {canWeighPerSaleUnit && <label className="form-field"><span>Weight per piece / package (grams)</span><input type="number" min={product?.unitWeightGrams ? '0.001' : '0'} step="0.001" value={form.unitWeightGrams || ''} onChange={e => changeUnitWeight(Math.max(0, Number(e.target.value)))} placeholder="Optional" /><small className="muted">{product?.unitWeightGrams ? 'Changing the weight keeps on-hand stock in grams; the package count updates.' : 'For example, one cookie packet weighs 150 g.'}</small></label>}
      <label className="form-field"><span>Selling price basis</span><select value={canPriceByGram ? form.sellingPriceBasis : 'sale_unit'} onChange={e => set('sellingPriceBasis', e.target.value as ProductDraft['sellingPriceBasis'])}><option value="sale_unit">Per {form.saleUnit}</option>{canPriceByGram && <option value="gram">Per gram</option>}</select></label>
      <label className="form-field"><span>Selling price (₹ / {canPriceByGram && form.sellingPriceBasis === 'gram' ? 'gram' : form.saleUnit})</span><input type="number" min="0" step="0.001" value={form.sellingPrice} onChange={e => set('sellingPrice', Number(e.target.value))} /></label>
      <label className="form-field"><span>Opening stock ({form.saleUnit})</span><input type="number" min="0" step="0.001" value={form.stockCount} onChange={e => set('stockCount', Number(e.target.value))} disabled={!!product} /></label>
      <label className="form-field"><span>Low-stock alert ({hasPackageWeight ? form.saleUnit : stockUnit})</span><input type="number" min="0" step="0.001" value={form.minStockCount} onChange={e => set('minStockCount', Number(e.target.value))} /></label>
      <div className="form-field full"><div className="total-strip"><span>Total inventory stock</span><b>{formatStockQuantity(previewProduct)}</b></div><div className="total-strip" style={{ marginTop: 8 }}><span>Estimated selling value of stock</span><b>{money(getStockSellingValue(previewProduct))}</b></div></div>
      <label className="form-field"><span>Supplier</span><input value={form.supplier} onChange={e => set('supplier', e.target.value)} /></label>
      <label className="form-field"><span>Status</span><select value={form.status} onChange={e => set('status', e.target.value as ProductDraft['status'])}><option>Active</option><option>Inactive</option></select></label>
      <label className="form-field full"><span>Description</span><textarea value={form.description} onChange={e => set('description', e.target.value)} /></label>
    </div>
    <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!form.name.trim() || Boolean(product?.unitWeightGrams && form.unitWeightGrams <= 0)} onClick={() => onSaved({ ...previewProduct, name: form.name.trim(), category: form.category.trim() || 'Other Bakery Items' })}>Save product</button></div>
  </>;
}

function AdjustModal({ product, onClose, onSaved }: { product: Product; onClose: () => void; onSaved: (stock: number, remarks: string) => Promise<void> }) {
  const weighted = Boolean(product.unitWeightGrams && product.unitWeightGrams > 0);
  const [stock, setStock] = useState(weighted ? product.stock / (product.unitWeightGrams || 1) : product.stock);
  const [remarks, setRemarks] = useState('');
  return <>
    <ModalHead title={`Adjust stock — ${product.name}`} onClose={onClose} />
    <div className="form-grid"><label className="form-field"><span>New available stock ({weighted ? getSaleUnit(product) : product.unit})</span><input type="number" min="0" step="0.001" value={stock} onChange={e => setStock(Number(e.target.value))} /></label><label className="form-field"><span>Current stock</span><input value={formatStockQuantity(product)} disabled /></label><label className="form-field full"><span>Reason / remarks *</span><textarea value={remarks} onChange={e => setRemarks(e.target.value)} /></label></div>
    <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!remarks.trim()} onClick={() => onSaved(weighted ? stock * (product.unitWeightGrams || 1) : stock, remarks)}>Save adjustment</button></div>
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
  const [printing, setPrinting] = useState(false);
  const list = useMemo(() => orders.filter(o => {
    const hay = `${o.id} ${o.customer} ${o.phone} ${o.items.map(i => i.productName).join(' ')}`.toLowerCase();
    return hay.includes(query.toLowerCase()) && (!from || o.date >= from) && (!to || o.date <= to);
  }).sort((a, b) => b.date.localeCompare(a.date)), [orders, query, from, to]);
  const activeOrders = list.filter(order => !order.cancelled);
  const totalAmount = activeOrders.reduce((sum, order) => sum + order.total, 0);
  const amountReceived = activeOrders.reduce((sum, order) => sum + order.advance, 0);
  const balanceDue = activeOrders.reduce((sum, order) => sum + order.balance, 0);

  useEffect(() => {
    if (!printing) return;
    document.body.classList.add('printing-orders');
    const afterPrint = () => setPrinting(false);
    window.addEventListener('afterprint', afterPrint, { once: true });
    window.print();
    return () => {
      document.body.classList.remove('printing-orders');
      window.removeEventListener('afterprint', afterPrint);
    };
  }, [printing]);

  async function exportExcel() {
    try {
      const headers = ['Order ID', 'Date', 'Customer', 'Phone', 'Products', 'Total', 'Amount Received', 'Balance', 'Payment Mode', 'Payment Status', 'Delivery Date', 'Delivery Status'];
      const rows = list.map(order => [
        order.id, order.date, order.customer, order.phone,
        order.items.map(item => `${item.productName} (${item.quantity} ${item.unit})`).join('; '),
        order.total, order.advance, order.balance, order.paymentMode,
        order.cancelled ? 'Cancelled' : order.paymentStatus, order.deliveryDate, order.deliveryStatus,
      ]);
      const file = await makeXlsx([headers, ...rows]);
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `venoria-orders-${today()}.xlsx`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Excel export failed.');
    }
  }

  return <>
    <div className="page-head"><div><div className="eyebrow">Order workspace</div><h1>Orders</h1><p className="sub">Create and manage customer orders.</p></div><button className="btn primary" onClick={onNew}>＋ Add new order</button></div>
    <div className="report-summary order-summary"><div><span>Total order amount</span><b>{money(totalAmount)}</b></div><div><span>Amount received</span><b>{money(amountReceived)}</b></div><div><span>Balance due</span><b>{money(balanceDue)}</b></div><div><span>Active orders</span><b>{activeOrders.length}</b></div><small className="muted">Totals reflect matching orders; cancelled orders are excluded.</small></div>
    <div className="panel"><div className="panel-head"><h2>All orders</h2><div className="toolbar"><input className="field search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search customer or product…" /><input className="field" type="date" value={from} onChange={e => setFrom(e.target.value)} /><input className="field" type="date" value={to} onChange={e => setTo(e.target.value)} /><button className="btn" onClick={() => setPrinting(true)}><Printer size={16}/>Print / Save PDF</button><button className="btn primary" onClick={() => void exportExcel()}><ArrowDownToLine size={16}/>Download Excel</button></div></div>
      {list.length ? <div className="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Products</th><th>Delivery</th><th>Total</th><th>Balance</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.map(o => <tr key={o.id}><td><b>{o.id}</b><br/><span className="muted">{o.date}</span></td><td>{o.customer}<br/><span className="muted">{o.phone}</span></td><td>{o.items.map(i => i.productName).join(', ') || '—'}</td><td>{o.deliveryDate || '—'}<br/><span className="muted">{o.deliveryStatus}</span></td><td><b>{money(o.total)}</b></td><td>{money(o.balance)}</td><td><span className={`pill ${o.paymentStatus === 'Paid' ? 'paid' : o.paymentStatus === 'Partially Paid' ? 'partial' : 'pending'}`}>{o.cancelled ? 'Cancelled' : o.paymentStatus}</span></td><td><div className="row-actions"><button className="btn small" onClick={() => openOrder(o)}>Edit</button>{!o.cancelled && <button className="btn small" onClick={() => onCancel(o)}>Cancel</button>}<button className="btn small danger" onClick={() => onDelete(o)}>Delete</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No matching orders</b>Try changing the search or date range.</div>}
    </div>
    <div className="orders-print-report">
      <h1>Order Summary</h1>
      <p>Generated {today()} · {list.length} matching orders</p>
      <div className="report-summary"><div><span>Total order amount</span><b>{money(totalAmount)}</b></div><div><span>Amount received</span><b>{money(amountReceived)}</b></div><div><span>Balance due</span><b>{money(balanceDue)}</b></div></div>
      <table><thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Products</th><th>Total</th><th>Received</th><th>Balance</th><th>Status</th></tr></thead><tbody>{list.map(order => <tr key={order.id}><td>{order.id}</td><td>{order.date}</td><td>{order.customer}<br/>{order.phone}</td><td>{order.items.map(item => `${item.productName} (${item.quantity} ${item.unit})`).join(', ') || '—'}</td><td>{money(order.total)}</td><td>{money(order.advance)}</td><td>{money(order.balance)}</td><td>{order.cancelled ? 'Cancelled' : order.paymentStatus}</td></tr>)}</tbody></table>
    </div>
  </>;
}

function InventoryPage({ products, movements, onAdd, onEdit, onAdjust, onDelete }: { products: Product[]; movements: InventoryMovement[]; onAdd: () => void; onEdit: (p: Product) => void; onAdjust: (p: Product) => void; onDelete: (p: Product) => void }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState<'all' | 'low' | 'out'>('all');
  const categories = [...new Set(products.map(p => p.category).filter(Boolean))];
  const list = products.filter(p => `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(query.toLowerCase()) && (!category || p.category === category) && (filter === 'all' || (filter === 'low' && p.stock <= p.minStock && p.stock > 0) || (filter === 'out' && p.stock <= 0)));
  const valuation = products.reduce((sum, product) => sum + getStockSellingValue(product), 0);
  return <>
    <div className="page-head"><div><div className="eyebrow">Inventory</div><h1>Products & Stock</h1><p className="sub">Manage products, categories and stock levels.</p></div><button className="btn primary" onClick={onAdd}>＋ Add product</button></div>
    <div className="stats">
      <Stat label="Stock selling value" value={money(valuation)} icon={<Boxes />} />
      <Stat label="Active products" value={String(products.filter(p => p.status === 'Active').length)} icon={<Warehouse />} />
      <Stat label="Low stock" value={String(products.filter(p => p.stock <= p.minStock && p.stock > 0).length)} icon={<ClipboardList />} />
      <Stat label="Out of stock" value={String(products.filter(p => p.stock <= 0).length)} icon={<Archive />} />
    </div>
    <div className="panel"><div className="panel-head"><h2>Product catalogue</h2><div className="toolbar"><input className="field search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search name or SKU…" /><select className="field" value={category} onChange={e => setCategory(e.target.value)}><option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}</select><select className="field" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}><option value="all">All stock</option><option value="low">Low stock</option><option value="out">Out of stock</option></select></div></div>
      {list.length ? <div className="table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>SKU</th><th>Selling price</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead><tbody>{list.map(p => <tr key={p.id}><td><b>{p.name}</b><br/><span className="muted">{p.description}</span></td><td>{p.category}</td><td>{p.sku || '—'}</td><td>{formatSellingPrice(p, money)}</td><td><b className={p.stock <= 0 ? 'danger-text' : p.stock <= p.minStock ? 'warning-text' : ''}>{formatStockQuantity(p)}</b></td><td><span className={`pill ${p.status === 'Active' ? 'paid' : 'pending'}`}>{p.status}</span></td><td><div className="row-actions"><button className="btn small" onClick={() => onEdit(p)}>Edit</button><button className="btn small" onClick={() => onAdjust(p)}>Adjust</button><button className="btn small danger" onClick={() => onDelete(p)}><Trash2 size={13}/>Delete</button></div></td></tr>)}</tbody></table></div> : <div className="empty"><b>No products found</b>Add a product or change the filters.</div>}
    </div>
  </>;
}

function PurchasesPage({ purchases, products, onAdd }: { purchases: Purchase[]; products: Product[]; onAdd: () => void }) {
  return <>
    <div className="page-head"><div><div className="eyebrow">Stock in</div><h1>Stock Purchases</h1><p className="sub">Record supplier purchases and restock inventory.</p></div><button className="btn primary" onClick={onAdd}>＋ Record purchase</button></div>
    <div className="panel"><div className="panel-head"><h2>Purchase history</h2></div>{purchases.length ? <div className="table-wrap"><table><thead><tr><th>Date</th><th>Supplier</th><th>Product</th><th>Quantity</th><th>Reference</th></tr></thead><tbody>{[...purchases].sort((a,b) => b.date.localeCompare(a.date)).map(p => { const product = products.find(candidate => candidate.id === p.productId); const unit = p.unit || (product ? getSaleUnit(product) : 'Units'); return <tr key={p.id}><td>{p.date}</td><td>{p.supplier || '—'}</td><td><b>{p.productName}</b></td><td>{p.quantity} {unit}</td><td>{p.reference || '—'}</td></tr>; })}</tbody></table></div> : <div className="empty"><b>No stock purchases</b>Record the first purchase to add inventory.</div>}</div>
  </>;
}

function PurchaseModal({ products, onClose, onSaved }: { products: Product[]; onClose: () => void; onSaved: (p: Purchase) => Promise<void> }) {
  const [form, setForm] = useState({ date: today(), supplier: '', productId: '', unit: 'Pieces', quantity: 1, reference: '', remarks: '' });
  const product = products.find(p => p.id === form.productId);
  const purchaseUnits = product ? getOrderUnits(product) : ['Pieces'];
  return <>
    <ModalHead title="Record stock purchase" onClose={onClose} />
    <div className="form-grid">
      <label className="form-field"><span>Purchase date</span><input type="date" value={form.date} onChange={e => setForm(v => ({ ...v, date: e.target.value }))} /></label>
      <label className="form-field"><span>Supplier</span><input value={form.supplier} onChange={e => setForm(v => ({ ...v, supplier: e.target.value }))} /></label>
      <label className="form-field"><span>Product *</span><select value={form.productId} onChange={e => { const selected = products.find(p => p.id === e.target.value); setForm(v => ({ ...v, productId: e.target.value, unit: selected ? getSaleUnit(selected) : 'Pieces' })); }}><option value="">Choose product…</option>{products.filter(p => p.status === 'Active').map(p => <option value={p.id} key={p.id}>{p.name} ({formatStockQuantity(p)})</option>)}</select></label>
      <label className="form-field"><span>Purchase unit</span><select value={form.unit} onChange={e => setForm(v => ({ ...v, unit: e.target.value }))}>{purchaseUnits.map(unit => <option key={unit}>{unit}</option>)}</select></label>
      <label className="form-field"><span>Quantity ({form.unit}) *</span><input type="number" min="0.001" step="0.001" value={form.quantity} onChange={e => setForm(v => ({ ...v, quantity: Number(e.target.value) }))} /></label>
      <label className="form-field"><span>Invoice / reference</span><input value={form.reference} onChange={e => setForm(v => ({ ...v, reference: e.target.value }))} /></label>
      <label className="form-field full"><span>Remarks</span><textarea value={form.remarks} onChange={e => setForm(v => ({ ...v, remarks: e.target.value }))} /></label>
      {product && <div className="form-field full"><small className="muted">Added to inventory as {new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(orderQuantityToStock(product, form.quantity, form.unit))} {product.unit}.</small></div>}
    </div>
    <div className="modal-actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!product || form.quantity <= 0} onClick={() => onSaved({ id: id('PUR'), ...form, productName: product?.name || '' })}>Save purchase</button></div>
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

function ReportsPage({ orders, products, movements, customers, legacyAvailable, backupStatus, onDeleteMovementHistory, onBackup, onLegacyBackup, onLegacyImport, onRestore, onConnectBackup, onAllowBackup, onDisconnectBackup }: {
  orders: Order[];
  products: Product[];
  movements: InventoryMovement[];
  customers: Customer[];
  legacyAvailable: boolean;
  backupStatus: DeviceBackupStatus;
  onDeleteMovementHistory: () => void;
  onBackup: () => void;
  onLegacyBackup: () => void;
  onLegacyImport: () => void;
  onRestore: (file: File) => void;
  onConnectBackup: () => void;
  onAllowBackup: () => void;
  onDisconnectBackup: () => void;
}) {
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
    <div className="panel"><div className="panel-head"><h2>Filtered reports</h2><div className="toolbar"><input className="field" type="date" value={from} onChange={e => setFrom(e.target.value)} /><input className="field" type="date" value={to} onChange={e => setTo(e.target.value)} /><button className="btn" onClick={() => void exportCSV().catch(error => window.alert(error instanceof Error ? error.message : 'CSV export failed.'))}>Download CSV</button><button className="btn primary" onClick={() => void exportExcel().catch(error => window.alert(error instanceof Error ? error.message : 'Excel export failed.'))}><ArrowDownToLine size={16}/>Download Excel</button><button className="btn" onClick={() => window.print()}>Print / PDF</button></div></div><div className="report-summary"><div><span>Filtered sales</span><b>{money(filtered.reduce((s,o) => s + o.total, 0))}</b></div><div><span>Orders</span><b>{filtered.length}</b></div><div><span>Pending balance</span><b>{money(filtered.reduce((s,o) => s + o.balance, 0))}</b></div><div><span>Stock selling value</span><b>{money(products.reduce((sum, product) => sum + getStockSellingValue(product), 0))}</b></div></div></div>
    <div className="panel"><div className="panel-head"><h2>Stock movement history</h2><button className="btn danger" onClick={onDeleteMovementHistory} disabled={!movements.length}>Delete history</button></div>{movements.length ? <div className="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th>Type</th><th>Added</th><th>Deducted</th><th>Previous</th><th>New stock</th><th>Order</th></tr></thead><tbody>{[...movements].sort((a,b) => b.date.localeCompare(a.date)).slice(0,100).map(m => { const unit = m.unit || products.find(product => product.id === m.productId)?.unit || ''; return <tr key={m.id}><td>{new Date(m.date).toLocaleString('en-IN')}</td><td>{m.productName}</td><td>{m.type}</td><td>{m.quantityAdded ? `${m.quantityAdded} ${unit}` : '—'}</td><td>{m.quantityDeducted ? `${m.quantityDeducted} ${unit}` : '—'}</td><td>{m.previousStock} {unit}</td><td><b>{m.newStock} {unit}</b></td><td>{m.relatedOrderId || '—'}</td></tr>; })}</tbody></table></div> : <div className="empty"><b>No inventory movements</b>Purchases and orders will create traceable entries.</div>}</div>
    <DeviceBackupCard status={backupStatus} onConnect={onConnectBackup} onAllow={onAllowBackup} onDisconnect={onDisconnectBackup} />
    <div className="settings-grid"><div className="settings-card"><h3>JSON backup</h3><p>Download every business record stored on this device.</p><button className="btn primary" onClick={onBackup}>Download backup</button></div><div className="settings-card"><h3>Upload backup to this device</h3><p>Merge records by ID. Existing records on this device win if an ID already exists.</p><input className="field" type="file" accept=".json,application/json" onChange={e => { const file = e.currentTarget.files?.[0]; if (file) onRestore(file); e.currentTarget.value = ''; }}/></div></div>
    {legacyAvailable && <div className="settings-card migration-card"><h3>Older browser data found</h3><p>The original app used localStorage. This workflow exports a backup before adding those records to IndexedDB. It keeps the original localStorage entry and skips conflicting record IDs.</p><div className="toolbar"><button className="btn" onClick={onLegacyBackup}>Download old browser backup</button><button className="btn primary" onClick={onLegacyImport}>Back up and import old browser records</button></div></div>}
  </>;
}

function DeviceBackupCard({ status, onConnect, onAllow, onDisconnect }: {
  status: DeviceBackupStatus;
  onConnect: () => void;
  onAllow: () => void;
  onDisconnect: () => void;
}) {
  const stateText: Record<DeviceBackupStatus['status'], string> = {
    unsupported: 'Automatic file updates are not supported in this browser.',
    disconnected: 'No backup file connected. Records are still saved in this browser database.',
    checking: 'Checking the connected backup file…',
    ready: 'The backup file is connected and up to date.',
    pending: 'A change is saved in the browser; the file backup is queued.',
    writing: 'Updating the connected backup file…',
    'permission-needed': 'File access permission is needed before the backup can be updated.',
    conflict: status.message || 'The file changed outside Venoria. Automatic updates are paused to protect its contents.',
    error: status.message || 'The backup file could not be updated.',
  };
  const needsPermission = status.status === 'permission-needed';
  const fileAccessUnavailable = status.status === 'unsupported';
  const hasConnection = Boolean(status.fileName);

  return <div className="settings-card backup-card">
    <h3>Device folder backup</h3>
    <p>Connect a JSON file once. Venoria updates it after saved changes when this browser supports file access. Keep the downloaded backup or use upload/import as a fallback.</p>
    <div className={`backup-state ${status.status === 'error' || status.status === 'conflict' ? 'error' : ''}`} role="status" aria-live="polite">
      <b>{status.fileName ? `File: ${status.fileName}` : 'Backup status'}</b>
      <span>{stateText[status.status]}</span>
      {status.lastSyncedAt && <small>Last written: {new Date(status.lastSyncedAt).toLocaleString()}</small>}
    </div>
    <div className="toolbar">
      {needsPermission
        ? <button className="btn primary" onClick={onAllow}>Allow file access</button>
        : <button className="btn primary" disabled={fileAccessUnavailable} onClick={onConnect}>{hasConnection ? 'Reconnect / merge a file' : 'Connect backup file'}</button>}
      {hasConnection && <button className="btn" onClick={onDisconnect}>Disconnect file</button>}
    </div>
  </div>;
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
    setNotice(withBackupStatus(`${added} legacy records were added. Existing records were preserved.`, await flushDeviceBackup()));
  } catch (error) {
    setNotice(error instanceof Error ? error.message : 'Legacy data could not be imported.');
  }
}

async function connectBackup(refresh: () => Promise<void>, setNotice: (message: string) => void) {
  try {
    const handle = await pickDeviceBackupFile();
    if (!handle) return;
    let cancelled = false;
    await runWithDeviceBackupPaused(async () => {
      const file = await handle.getFile();
      if (file.size > 0) {
        const parsed: unknown = JSON.parse(await file.text());
        const backup = normalizeBackup(asBackupObject(parsed));
        const proceed = window.confirm('This file already contains Venoria data. Merge its records into this device, keeping this device’s version when an ID already exists? After merging, the selected file will be updated with the combined data.');
        if (!proceed) {
          cancelled = true;
          return;
        }
        const added = await mergeBackupLocally(backup);
        await refresh();
        setNotice(`${added} records were merged from the selected file.`);
      }
      await connectDeviceBackupFile(handle);
    });
    if (!cancelled) setNotice('Backup file connected. Future saved changes will update it automatically when file access is available.');
  } catch (error) {
    setNotice(error instanceof Error ? error.message : 'Backup file could not be connected.');
  }
}

async function allowBackupPermission(setNotice: (message: string) => void) {
  await requestDeviceBackupPermission();
  const status = getDeviceBackupStatus();
  setNotice(status.status === 'ready'
    ? 'File access restored. The connected backup is ready.'
    : withBackupStatus('File access could not be restored.', status));
}

async function disconnectBackup(setNotice: (message: string) => void) {
  if (!window.confirm('Disconnect automatic file updates? Your browser records and the backup file will not be deleted.')) return;
  try {
    await disconnectDeviceBackupFile();
    setNotice('Automatic file updates disconnected. Browser records and the backup file were kept.');
  } catch (error) {
    setNotice(error instanceof Error ? error.message : 'Backup file could not be disconnected.');
  }
}

async function restoreBackup(file: File, refresh: () => Promise<void>, setNotice: (m: string) => void) {
  try {
    const parsed: unknown = JSON.parse(await file.text());
    const backup = normalizeBackup(asBackupObject(parsed));
    if (!window.confirm('Merge this backup into the records on this device? Existing local records with matching IDs will be kept; no local records will be deleted.')) return;
    const added = await mergeBackupLocally(backup);
    await refresh();
    setNotice(withBackupStatus(`${added} records were merged into this device.`, await flushDeviceBackup()));
  } catch (error) {
    setNotice(error instanceof Error ? error.message : 'Backup could not be restored.');
  }
}

function asBackupObject(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('This is not a supported Venoria backup.');
  }
  return input as Record<string, unknown>;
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
    const unit = getSaleUnit(product);
    updateItem(index, {
      productId: product.id,
      productName: product.name,
      unit,
      unitPrice: getOrderUnitPrice(product, unit),
      weight: product.unitWeightGrams ? `${product.unitWeightGrams} g` : '',
      availableStock: stockQuantityInOrderUnit(product, product.stock, unit),
    });
  }
  function selectOrderUnit(index: number, unit: Product['unit']) {
    const item = form.items[index];
    const product = products.find(candidate => candidate.id === item.productId);
    if (!product) return;
    updateItem(index, {
      unit,
      unitPrice: getOrderUnitPrice(product, unit),
      availableStock: stockQuantityInOrderUnit(product, product.stock, unit),
    });
  }
  async function save() {
    if (!form.customer.trim()) { alert('Enter a customer name.'); return; }
    if (!form.items.length || form.items.some(i => !i.productId || i.quantity <= 0)) { alert('Add at least one valid product and quantity.'); return; }
    try {
      if (!order) {
        const requested = new Map<string, number>();
        for (const item of form.items) {
          const product = products.find(candidate => candidate.id === item.productId);
          if (!product) continue;
          requested.set(product.id, (requested.get(product.id) || 0) + orderQuantityToStock(product, item.quantity, item.unit));
        }
        for (const [productId, quantity] of requested) {
          const product = products.find(candidate => candidate.id === productId);
          if (product && product.stock < quantity) {
            alert(`Insufficient stock for ${product.name}. Available: ${formatStockQuantity(product)}.`);
            return;
          }
        }
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : 'The product quantity could not be validated.');
      return;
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
      <section><div className="section-head"><h3>Product items</h3><button className="btn small" onClick={() => setForm(v => ({ ...v, items: [...v.items, { ...blankItem }] }))}>＋ Add item</button></div>
        <div className="order-items">{form.items.map((item, index) => <OrderItemRow key={index} index={index} item={item} products={products} onChange={(patch) => updateItem(index, patch)} onUnitChange={(unit) => selectOrderUnit(index, unit)} onSelect={(p) => selectProduct(index, p)} onRemove={() => setForm(v => ({ ...v, items: v.items.filter((_,i) => i !== index) }))}/>)}</div>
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

function OrderItemRow({ index, item, products, onChange, onUnitChange, onSelect, onRemove }: { index: number; item: OrderItem; products: Product[]; onChange: (p: Partial<OrderItem>) => void; onUnitChange: (unit: Product['unit']) => void; onSelect: (p: Product) => void; onRemove: () => void }) {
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
  const selectedProduct = products.find(product => product.id === item.productId);
  const units = selectedProduct ? getOrderUnits(selectedProduct) : ['Pieces'];
  const lineTotal = item.quantity * item.unitPrice - item.discount;
  const availableStock = selectedProduct && units.includes(item.unit as Product['unit'])
    ? stockQuantityInOrderUnit(selectedProduct, selectedProduct.stock, item.unit)
    : item.availableStock;
  const stockDeduction = selectedProduct && units.includes(item.unit as Product['unit'])
    ? orderQuantityToStock(selectedProduct, item.quantity, item.unit)
    : undefined;
  return <div className="order-item">
    <div className="autocomplete"><input value={query} placeholder="Select product…" onFocus={() => setOpen(true)} onChange={e => { setQuery(e.target.value); setOpen(true); setActive(0); onChange({ productId: '', productName: e.target.value }); }} onKeyDown={keyDown}/>{open && query && <div className="suggestions">{matches.length ? matches.map((p,i) => <button type="button" key={p.id} className={i === active ? 'active' : ''} onMouseDown={(e) => { e.preventDefault(); choose(p); }}><b>{p.name}</b><span>{p.category} · {formatSellingPrice(p, money)} · {formatStockQuantity(p)}</span></button>) : <div className="no-match">No matching products</div>}</div>}</div>
    <label className="order-quantity"><span>Qty</span><input type="number" min="0.001" step="0.001" value={item.quantity} onChange={e => onChange({ quantity: Math.max(0, Number(e.target.value)) })} title="Quantity" aria-label={`Quantity for ${item.productName || 'order item'}`} /></label>
    <select value={item.unit} onChange={e => onUnitChange(e.target.value as Product['unit'])} title="Order unit">{units.map(unit => <option key={unit}>{unit}</option>)}</select>
    <div className="line-stock"><b>{money(lineTotal)}</b><span className={availableStock <= 0 ? 'danger-text' : ''}>Available: {new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(availableStock)} {item.unit}</span><small>Rate: {money(item.unitPrice)} / {item.unit}</small>{stockDeduction !== undefined && selectedProduct && <small>Stock impact: {new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(item.quantity)} {item.unit}{selectedProduct.unitWeightGrams && item.unit === getSaleUnit(selectedProduct) ? ` × ${selectedProduct.unitWeightGrams} g` : ''} = {new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(stockDeduction)} {selectedProduct.unit}</small>}</div>
    <button className="icon-btn danger" onClick={onRemove} aria-label="Remove item"><X size={16}/></button>
  </div>;
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="auth-screen"><div className="auth-card"><div className="brand-mark">V</div><div className="eyebrow">DEVICE STORAGE</div><h1>Local data unavailable</h1><p className="auth-error" role="alert">{message}</p><p className="muted">Venoria stores records in this browser’s IndexedDB. Don’t clear this site’s storage; keep regular JSON backups.</p><button className="btn primary auth-submit" onClick={onRetry}>Retry loading</button></div></div>;
}

export default App;
