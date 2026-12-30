import { db } from './db';
import {
  adjustStockRemote, cancelOrderRemote, cloudConfigured, deleteOrderRemote,
  recordPurchaseRemote, saveOrderRemote,
} from './cloud';
import type { Order, Product, Purchase } from './types';

const now = () => new Date().toISOString();
const generateId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

export async function saveOrderWithStock(order: Order) {
  if (cloudConfigured) return saveOrderRemote(order);
  return db.transaction('rw', db.orders, db.products, db.movements, db.customers, async () => {
    const old = await db.orders.get(order.id);
    if (old && !old.cancelled) {
      for (const item of old.items) {
        if (!item.productId) continue;
        const product = await db.products.get(item.productId);
        if (!product) continue;
        const previous = product.stock;
        const restored = previous + item.quantity;
        await db.products.update(product.id, { stock: restored });
        await db.movements.add({
          id: generateId('MOV'),
          date: now(),
          productId: product.id,
          productName: product.name,
          type: 'Order Cancellation / Stock Reversal',
          quantityAdded: item.quantity,
          quantityDeducted: 0,
          previousStock: previous,
          newStock: restored,
          relatedOrderId: old.id,
          remarks: 'Previous order quantities reversed before order update',
        });
      }
    }

    if (!order.cancelled) {
      for (const item of order.items) {
        if (!item.productId) continue;
        const product = await db.products.get(item.productId);
        if (!product) throw new Error(`Product "${item.productName}" no longer exists.`);
        if (item.quantity < 0) throw new Error('Quantity cannot be negative.');
        if (product.status !== 'Active') throw new Error(`${product.name} is inactive.`);
        if (product.stock < item.quantity) {
          throw new Error(`Insufficient stock for ${product.name}. Available: ${product.stock} ${product.unit}.`);
        }
      }
      for (const item of order.items) {
        if (!item.productId) continue;
        const product = await db.products.get(item.productId);
        if (!product) continue;
        const previous = product.stock;
        const updated = previous - item.quantity;
        await db.products.update(product.id, { stock: updated });
        await db.movements.add({
          id: generateId('MOV'),
          date: now(),
          productId: product.id,
          productName: product.name,
          type: 'Order Sale / Stock Out',
          quantityAdded: 0,
          quantityDeducted: item.quantity,
          previousStock: previous,
          newStock: updated,
          relatedOrderId: order.id,
          remarks: 'Stock deducted when order was saved',
        });
      }
    }

    await db.orders.put(order);
    if (order.customerId) {
      await db.customers.put({
        id: order.customerId,
        name: order.customer,
        phone: order.phone,
        location: order.location,
        state: order.state,
        notes: order.customerNotes,
      });
    }
  });
}

export async function cancelOrder(order: Order) {
  if (cloudConfigured) return cancelOrderRemote(order.id);
  await saveOrderWithStock({ ...order, cancelled: true, deliveryStatus: 'Cancelled' });
}

export async function deleteOrder(order: Order) {
  if (cloudConfigured) return deleteOrderRemote(order.id);
  return db.transaction('rw', db.orders, db.products, db.movements, async () => {
    if (!order.cancelled) {
      for (const item of order.items) {
        if (!item.productId) continue;
        const product = await db.products.get(item.productId);
        if (!product) continue;
        const previous = product.stock;
        const restored = previous + item.quantity;
        await db.products.update(product.id, { stock: restored });
        await db.movements.add({
          id: generateId('MOV'),
          date: now(),
          productId: product.id,
          productName: product.name,
          type: 'Order Cancellation / Stock Reversal',
          quantityAdded: item.quantity,
          quantityDeducted: 0,
          previousStock: previous,
          newStock: restored,
          relatedOrderId: order.id,
          remarks: 'Stock reversed because order was deleted',
        });
      }
    }
    await db.orders.delete(order.id);
  });
}

export async function addPurchase(purchase: Purchase) {
  if (cloudConfigured) return recordPurchaseRemote(purchase);
  return db.transaction('rw', db.products, db.purchases, db.movements, async () => {
    const product = await db.products.get(purchase.productId);
    if (!product) throw new Error('Selected product no longer exists.');
    if (purchase.quantity <= 0) throw new Error('Purchase quantity must be greater than zero.');
    const previous = product.stock;
    const updated = previous + purchase.quantity;
    await db.products.update(product.id, { stock: updated });
    await db.purchases.add(purchase);
    await db.movements.add({
      id: generateId('MOV'),
      date: now(),
      productId: product.id,
      productName: product.name,
      type: 'Purchase / Stock In',
      quantityAdded: purchase.quantity,
      quantityDeducted: 0,
      previousStock: previous,
      newStock: updated,
      relatedOrderId: undefined,
      remarks: purchase.reference ? `Purchase reference: ${purchase.reference}` : 'Stock purchase',
    });
  });
}

export async function manualAdjustProduct(product: Product, newStock: number, remarks: string) {
  if (cloudConfigured) return adjustStockRemote(product.id, newStock, remarks);
  if (newStock < 0) throw new Error('Stock cannot be negative.');
  await db.transaction('rw', db.products, db.movements, async () => {
    const current = await db.products.get(product.id);
    if (!current) throw new Error('Product no longer exists.');
    const previous = current.stock;
    await db.products.update(product.id, { stock: newStock });
    await db.movements.add({
      id: generateId('MOV'),
      date: now(),
      productId: product.id,
      productName: product.name,
      type: 'Manual Adjustment',
      quantityAdded: Math.max(0, newStock - previous),
      quantityDeducted: Math.max(0, previous - newStock),
      previousStock: previous,
      newStock,
      remarks,
    });
  });
}
