import { db } from './db';
import type { Customer, CustomField, InventoryMovement, Invoice, Order, Product, Profile, Purchase } from './types';

export type RecordKind =
  | 'product' | 'category' | 'customer' | 'order' | 'movement'
  | 'supplier' | 'purchase' | 'payment' | 'invoice' | 'custom_field' | 'settings';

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
  const table = localTables[kind as keyof typeof localTables];
  const records: unknown[] = table ? await table.toArray() : [];
  return records as T[];
}

export async function saveProduct(product: Product) {
  await db.transaction('rw', db.products, db.movements, async () => {
    const previous = await db.products.get(product.id);
    const convertingCountToWeight = Boolean(previous
      && !previous.unitWeightGrams
      && product.unitWeightGrams
      && previous.unit !== 'Grams'
      && previous.unit !== 'Kilograms');
    if (previous && convertingCountToWeight) {
      await db.movements.where('productId').equals(product.id).modify(movement => {
        movement.unit ||= previous.unit;
      });
    }
    if (!previous && product.stock > 0) {
      await db.movements.add({
        id: `MOV-${Date.now()}`, date: new Date().toISOString(), productId: product.id,
        productName: product.name, type: 'Opening Stock', quantityAdded: product.stock,
        quantityDeducted: 0, unit: product.unit, previousStock: 0, newStock: product.stock, remarks: 'Opening or initial product stock',
      });
    } else if (previous && convertingCountToWeight && previous.stock > 0) {
      await db.movements.add({
        id: `MOV-${Date.now()}`, date: new Date().toISOString(), productId: product.id,
        productName: product.name, type: 'Manual Adjustment', quantityAdded: product.stock,
        quantityDeducted: 0, unit: 'Grams', previousStock: 0, newStock: product.stock,
        remarks: `Converted ${previous.stock} ${previous.unit} to ${product.stock} Grams using ${product.unitWeightGrams} g per ${product.saleUnit || previous.unit}.`,
      });
    }
    await db.products.put(previous
      ? {
        ...product,
        stock: convertingCountToWeight ? product.stock : previous.stock,
        minStock: convertingCountToWeight ? product.minStock : previous.minStock,
      }
      : product);
  });
}

export async function saveProfileAndFields(profile: Profile, fields: CustomField[]) {
  await db.transaction('rw', db.settings, db.customFields, async () => {
    await db.settings.put(profile);
    await db.customFields.clear();
    await db.customFields.bulkPut(fields);
  });
}

export async function createInvoice(invoice: Invoice) {
  await db.invoices.add(invoice);
}

export async function clearInventoryMovementHistory() {
  await db.transaction('rw', db.movements, async () => {
    await db.movements.clear();
  });
}

export async function createBackup(): Promise<Record<string, unknown>> {
  const [products, customers, orders, movements, purchases, invoices, customFields, settings] = await Promise.all([
    db.products.toArray(), db.customers.toArray(), db.orders.toArray(), db.movements.toArray(),
    db.purchases.toArray(), db.invoices.toArray(), db.customFields.toArray(), db.settings.toArray(),
  ]);
  return {
    format: 'venoria-bakery-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    products,
    categories: [...new Set(products.map(product => product.category).filter(Boolean))]
      .map(name => ({ id: `CAT-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name })),
    customers,
    orders,
    movements,
    suppliers: [...new Set([...products.map(product => product.supplier), ...purchases.map(purchase => purchase.supplier)].filter(Boolean))]
      .map(name => ({ id: `SUP-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name })),
    purchases,
    payments: orders.filter(order => order.advance > 0)
      .map(order => ({ id: `PAY-ADV-${order.id}`, orderId: order.id, amount: order.advance, mode: order.paymentMode, date: order.date })),
    invoices,
    customFields,
    settings,
  };
}

export async function mergeBackupLocally(backup: Record<string, unknown>) {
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
      const existing = await db.settings.get(record.id);
      const isDefaultProfile = record.id === 'profile'
        && existing?.name === 'Venoria Enterprises'
        && !existing.phone
        && !existing.address;
      if (!existing || isDefaultProfile) { await db.settings.put(record); added++; }
    }
  });
  return added;
}
