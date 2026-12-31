import Dexie, { type EntityTable } from 'dexie';
import type { Customer, CustomField, InventoryMovement, Invoice, Order, Product, Profile, Purchase } from './types';

export interface BackupFileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: string): Promise<void>;
    close(): Promise<void>;
    abort?(): Promise<void>;
  }>;
  queryPermission?(options: { mode: 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<'granted' | 'prompt' | 'denied'>;
}

export interface DeviceBackupConnection {
  id: 'primary';
  fileHandle: BackupFileHandle;
  contentHash: string;
  lastSyncedAt: string;
}

export class VenoriaDatabase extends Dexie {
  products!: EntityTable<Product, 'id'>;
  customers!: EntityTable<Customer, 'id'>;
  orders!: EntityTable<Order, 'id'>;
  movements!: EntityTable<InventoryMovement, 'id'>;
  purchases!: EntityTable<Purchase, 'id'>;
  invoices!: EntityTable<Invoice, 'id'>;
  customFields!: EntityTable<CustomField, 'id'>;
  settings!: EntityTable<Profile, 'id'>;
  backupConnections!: EntityTable<DeviceBackupConnection, 'id'>;

  constructor() {
    super('VenoriaBakeryERP');
    this.version(1).stores({
      products: 'id, name, category, sku, status',
      customers: 'id, name, phone, state',
      orders: 'id, date, deliveryDate, customerId, customer, paymentStatus, deliveryStatus',
      movements: 'id, date, productId, type, relatedOrderId',
      purchases: 'id, date, supplier, productId',
      invoices: 'id, number, orderId, date',
      customFields: 'id, name, type',
      settings: 'id',
    });
    this.version(2).stores({
      products: 'id, name, category, sku, status',
      customers: 'id, name, phone, state',
      orders: 'id, date, deliveryDate, customerId, customer, paymentStatus, deliveryStatus',
      movements: 'id, date, productId, type, relatedOrderId',
      purchases: 'id, date, supplier, productId',
      invoices: 'id, number, orderId, date',
      customFields: 'id, name, type',
      settings: 'id',
      backupConnections: 'id',
    });
  }
}

export const db = new VenoriaDatabase();

const legacyKey = 'venoria_bakery_v1';

export async function migrateLegacyData() {
  const hasLegacyStorage = Boolean(localStorage.getItem(legacyKey));
  if (!hasLegacyStorage && !await db.settings.get('profile')) {
    await db.settings.put({ id: 'profile', name: 'Venoria Enterprises', phone: '', address: '' });
  }

  const existingCustomers = new Set((await db.customers.toArray()).map(customer => customer.id));
  const legacyOrders = await db.orders.toArray();
  for (const order of legacyOrders) {
    if (!order.customer || existingCustomers.has(order.customerId)) continue;
    await db.customers.add({
      id: order.customerId,
      name: order.customer,
      phone: order.phone,
      location: order.location,
      state: order.state,
      notes: order.customerNotes,
    });
    existingCustomers.add(order.customerId);
  }
}

export function readLegacyLocalStorage(): string | null {
  return localStorage.getItem(legacyKey);
}
