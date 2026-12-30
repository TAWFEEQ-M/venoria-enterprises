import { createClient, type Session } from '@supabase/supabase-js';
import { db } from './db';
import type { Customer, CustomField, InventoryMovement, Invoice, Order, Product, Profile, Purchase } from './types';

export type RecordKind =
  | 'product' | 'category' | 'customer' | 'order' | 'movement'
  | 'supplier' | 'purchase' | 'payment' | 'invoice' | 'custom_field' | 'settings';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
export const cloudConfigured = Boolean(supabaseUrl && supabaseAnonKey);
export const cloudClient = cloudConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  })
  : null;

function requireCloud() {
  if (!cloudClient) throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.');
  return cloudClient;
}

const localTables = {
  product: db.products,
  customer: db.customers,
  order: db.orders,
  movement: db.movements,
  purchase: db.purchases,
  invoice: db.invoices,
  custom_field: db.customFields,
  settings: db.settings,
} as const;

export async function listRecords<T>(kind: RecordKind): Promise<T[]> {
  if (!cloudConfigured) {
    const table = localTables[kind as keyof typeof localTables];
    const records: unknown[] = table ? await table.toArray() : [];
    return records as T[];
  }
  const { data, error } = await requireCloud().from('business_records').select('payload').eq('kind', kind);
  if (error) throw new Error(`Could not load ${kind} records: ${error.message}`);
  return (data || []).map(row => row.payload as T);
}

async function rpc(name: string, args: Record<string, unknown>) {
  const { error } = await requireCloud().rpc(name, args);
  if (error) throw new Error(error.message);
}

export const saveOrderRemote = (order: Order) => rpc('save_order', { p_order: order });
export const cancelOrderRemote = (orderId: string) => rpc('cancel_order', { p_order_id: orderId });
export const deleteOrderRemote = (orderId: string) => rpc('delete_order', { p_order_id: orderId });
export const recordPurchaseRemote = (purchase: Purchase) => rpc('record_purchase', { p_purchase: purchase });
export const adjustStockRemote = (productId: string, stock: number, remarks: string) =>
  rpc('adjust_stock', { p_product_id: productId, p_stock: stock, p_remarks: remarks });

export async function saveProduct(product: Product) {
  if (cloudConfigured) return rpc('save_product', { p_product: product });
  await db.transaction('rw', db.products, db.movements, async () => {
    const previous = await db.products.get(product.id);
    if (!previous && product.stock > 0) {
      await db.movements.add({
        id: `MOV-${Date.now()}`, date: new Date().toISOString(), productId: product.id,
        productName: product.name, type: 'Opening Stock', quantityAdded: product.stock,
        quantityDeducted: 0, previousStock: 0, newStock: product.stock, remarks: 'Opening or initial product stock',
      });
    }
    await db.products.put(previous ? { ...product, stock: previous.stock } : product);
  });
}

export async function saveProfileAndFields(profile: Profile, fields: CustomField[]) {
  if (cloudConfigured) return rpc('save_profile', { p_profile: profile, p_custom_fields: fields });
  await db.transaction('rw', db.settings, db.customFields, async () => {
    await db.settings.put(profile);
    await db.customFields.clear();
    await db.customFields.bulkPut(fields);
  });
}

export async function createInvoice(invoice: Invoice) {
  if (cloudConfigured) return rpc('create_invoice', { p_invoice: invoice });
  await db.invoices.add(invoice);
}

export async function createBackup(): Promise<Record<string, unknown>> {
  const [products, categoriesFromCloud, customers, orders, movements, suppliersFromCloud, purchases, paymentsFromCloud, invoices, customFields, settings] = await Promise.all([
    listRecords<Product>('product'), listRecords<{ id: string; name: string }>('category'),
    listRecords<Customer>('customer'), listRecords<Order>('order'), listRecords<InventoryMovement>('movement'),
    listRecords<{ id: string; name: string }>('supplier'),
    listRecords<Purchase>('purchase'), listRecords<{ id: string; orderId: string; amount: number; mode: string; date: string }>('payment'),
    listRecords<Invoice>('invoice'), listRecords<CustomField>('custom_field'), listRecords<Profile>('settings'),
  ]);
  const categories = cloudConfigured
    ? categoriesFromCloud
    : [...new Set(products.map(product => product.category).filter(Boolean))].map(name => ({ id: `CAT-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name }));
  const suppliers = cloudConfigured
    ? suppliersFromCloud
    : [...new Set([...products.map(product => product.supplier), ...purchases.map(purchase => purchase.supplier)].filter(Boolean))].map(name => ({ id: `SUP-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name }));
  const payments = cloudConfigured
    ? paymentsFromCloud
    : orders.filter(order => order.advance > 0).map(order => ({ id: `PAY-ADV-${order.id}`, orderId: order.id, amount: order.advance, mode: order.paymentMode, date: order.date }));
  return {
    format: 'venoria-bakery-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    products, categories, customers, orders, movements, suppliers, purchases,
    payments, invoices, customFields, settings,
  };
}

export async function createDeviceBackup(): Promise<Record<string, unknown>> {
  const [products, customers, orders, movements, purchases, invoices, customFields, settings] = await Promise.all([
    db.products.toArray(), db.customers.toArray(), db.orders.toArray(), db.movements.toArray(),
    db.purchases.toArray(), db.invoices.toArray(), db.customFields.toArray(), db.settings.toArray(),
  ]);
  return {
    format: 'venoria-bakery-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    products,
    categories: [...new Set(products.map(product => product.category).filter(Boolean))].map(name => ({ id: `CAT-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name })),
    customers, orders, movements,
    suppliers: [...new Set([...products.map(product => product.supplier), ...purchases.map(purchase => purchase.supplier)].filter(Boolean))].map(name => ({ id: `SUP-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name })),
    purchases,
    payments: orders.filter(order => order.advance > 0).map(order => ({ id: `PAY-ADV-${order.id}`, orderId: order.id, amount: order.advance, mode: order.paymentMode, date: order.date })),
    invoices, customFields, settings,
  };
}

export async function importBackup(backup: Record<string, unknown>) {
  if (cloudConfigured) {
    const { data, error } = await requireCloud().rpc('import_local_backup', { p_backup: backup });
    if (error) throw new Error(error.message);
    return data;
  }
  await restoreLocalBackup(backup);
}

export async function restoreLocalBackup(backup: Record<string, unknown>) {
  if (cloudConfigured) throw new Error('Cloud mode is enabled. Cloud restore is import-only and never overwrites existing records.');
  if (!Array.isArray(backup.orders)) throw new Error('This is not a supported Venoria backup.');
  await db.transaction('rw', db.tables, async () => {
    await Promise.all([
      db.products.clear(), db.customers.clear(), db.orders.clear(), db.movements.clear(),
      db.purchases.clear(), db.invoices.clear(), db.customFields.clear(), db.settings.clear(),
    ]);
    if (Array.isArray(backup.products)) await db.products.bulkPut(backup.products as Product[]);
    if (Array.isArray(backup.customers)) await db.customers.bulkPut(backup.customers as Customer[]);
    if (Array.isArray(backup.orders)) await db.orders.bulkPut(backup.orders as Order[]);
    if (Array.isArray(backup.movements)) await db.movements.bulkPut(backup.movements as InventoryMovement[]);
    if (Array.isArray(backup.purchases)) await db.purchases.bulkPut(backup.purchases as Purchase[]);
    if (Array.isArray(backup.invoices)) await db.invoices.bulkPut(backup.invoices as Invoice[]);
    if (Array.isArray(backup.customFields)) await db.customFields.bulkPut(backup.customFields as CustomField[]);
    if (Array.isArray(backup.settings)) await db.settings.bulkPut(backup.settings as Profile[]);
  });
}

export async function mergeBackupLocally(backup: Record<string, unknown>) {
  if (cloudConfigured) throw new Error('Local merge is disabled while Supabase is configured.');
  if (!Array.isArray(backup.orders)) throw new Error('This is not a supported Venoria backup.');
  const records = <T>(key: string): T[] => {
    const value = backup[key];
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error(`Backup section ${key} must be a list.`);
    return value as T[];
  };
  const products = records<Product>('products');
  const customers = records<Customer>('customers');
  const orders = records<Order>('orders');
  const movements = records<InventoryMovement>('movements');
  const purchases = records<Purchase>('purchases');
  const invoices = records<Invoice>('invoices');
  const customFields = records<CustomField>('customFields');
  const settings = records<Profile>('settings');
  let added = 0;
  await db.transaction('rw', db.tables, async () => {
    for (const record of products) {
      if (!await db.products.get(record.id)) { await db.products.add(record); added++; }
    }
    for (const record of customers) {
      if (!await db.customers.get(record.id)) { await db.customers.add(record); added++; }
    }
    for (const record of orders) {
      if (!await db.orders.get(record.id)) { await db.orders.add(record); added++; }
    }
    for (const record of movements) {
      if (!await db.movements.get(record.id)) { await db.movements.add(record); added++; }
    }
    for (const record of purchases) {
      if (!await db.purchases.get(record.id)) { await db.purchases.add(record); added++; }
    }
    for (const record of invoices) {
      if (!await db.invoices.get(record.id)) { await db.invoices.add(record); added++; }
    }
    for (const record of customFields) {
      if (!await db.customFields.get(record.id)) { await db.customFields.add(record); added++; }
    }
    for (const record of settings) {
      if (!await db.settings.get(record.id)) { await db.settings.add(record); added++; }
    }
  });
  return added;
}

export async function migrateDeviceDataToCloud(backup: Record<string, unknown>): Promise<boolean> {
  if (!cloudConfigured) throw new Error('Configure Supabase before migrating local data.');
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `venoria-pre-cloud-backup-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (!window.confirm('A backup copy download has been started. Save it somewhere safe, then confirm to copy the selected records into Supabase. Existing cloud records are never overwritten, and the original source records are not deleted. Continue?')) return false;
  await importBackup(backup);
  return true;
}

export async function subscribeToRecords(onChange: () => void) {
  if (!cloudConfigured) return () => undefined;
  const channel = requireCloud().channel('venoria-business-records')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'business_records' }, onChange)
    .subscribe();
  return () => { void requireCloud().removeChannel(channel); };
}

export async function getOrCreateAnonymousSession(): Promise<Session> {
  const client = requireCloud();
  const { data, error } = await client.auth.getSession();
  if (error) throw new Error(error.message);
  if (data.session?.user.is_anonymous) return data.session;
  if (data.session) {
    const { error: signOutError } = await client.auth.signOut();
    if (signOutError) throw new Error(`Could not switch to the public workspace: ${signOutError.message}`);
  }

  const { data: anonymous, error: anonymousError } = await client.auth.signInAnonymously();
  if (anonymousError) {
    throw new Error(`Could not connect to the public workspace: ${anonymousError.message}`);
  }
  if (!anonymous.session) throw new Error('Supabase did not create an anonymous session.');
  return anonymous.session;
}

export function onSessionChanged(callback: (session: Session | null) => void) {
  const client = requireCloud();
  const { data } = client.auth.onAuthStateChange((_event, session) => callback(session));
  return () => data.subscription.unsubscribe();
}
