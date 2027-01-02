import { db } from './db';
import { getSaleUnit, orderQuantityToStock } from './productUnits';
import type { Order, Product, Purchase } from './types';

const now = () => new Date().toISOString();
const generateId = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

export async function saveOrderWithStock(order: Order) {
  return db.transaction('rw', db.orders, db.products, db.movements, db.customers, async () => {
    const old = await db.orders.get(order.id);
    if (old && !old.cancelled) {
      for (const item of old.items) {
        if (!item.productId) continue;
        const product = await db.products.get(item.productId);
        if (!product) continue;
        const previous = product.stock;
        const restoredQuantity = item.stockQuantity ?? orderQuantityToStock(product, item.quantity, item.unit);
        const restored = previous + restoredQuantity;
        await db.products.update(product.id, { stock: restored });
        await db.movements.add({
          id: generateId('MOV'),
          date: now(),
          productId: product.id,
          productName: product.name,
          type: 'Order Cancellation / Stock Reversal',
          quantityAdded: restoredQuantity,
          quantityDeducted: 0,
          unit: product.unit,
          previousStock: previous,
          newStock: restored,
          relatedOrderId: old.id,
          remarks: 'Previous order quantities reversed before order update',
        });
      }
    }

    const items = await Promise.all(order.items.map(async item => {
      if (!item.productId) return { ...item, stockQuantity: 0, stockUnit: '' };
      const product = await db.products.get(item.productId);
      if (!product) {
        if (order.cancelled) return item;
        throw new Error(`Product "${item.productName}" no longer exists.`);
      }
      const stockQuantity = orderQuantityToStock(product, item.quantity, item.unit);
      return { ...item, stockQuantity, stockUnit: product.unit };
    }));

    if (!order.cancelled) {
      const requestedByProduct = new Map<string, number>();
      for (const item of items) {
        if (!item.productId) continue;
        const product = await db.products.get(item.productId);
        if (!product) throw new Error(`Product "${item.productName}" no longer exists.`);
        if (item.quantity <= 0) throw new Error('Quantity must be greater than zero.');
        if (product.status !== 'Active') throw new Error(`${product.name} is inactive.`);
        requestedByProduct.set(item.productId, (requestedByProduct.get(item.productId) || 0) + (item.stockQuantity || 0));
      }
      for (const [productId, requested] of requestedByProduct) {
        const product = await db.products.get(productId);
        if (!product) throw new Error('A selected product no longer exists.');
        if (product.stock < requested) {
          throw new Error(`Insufficient stock for ${product.name}. Available: ${product.stock} ${product.unit}.`);
        }
      }
      for (const item of items) {
        if (!item.productId) continue;
        const product = await db.products.get(item.productId);
        if (!product) continue;
        const previous = product.stock;
        const updated = previous - (item.stockQuantity || 0);
        await db.products.update(product.id, { stock: updated });
        await db.movements.add({
          id: generateId('MOV'),
          date: now(),
          productId: product.id,
          productName: product.name,
          type: 'Order Sale / Stock Out',
          quantityAdded: 0,
          quantityDeducted: item.stockQuantity || 0,
          unit: product.unit,
          previousStock: previous,
          newStock: updated,
          relatedOrderId: order.id,
          remarks: 'Stock deducted when order was saved',
        });
      }
    }

    await db.orders.put({ ...order, items });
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
  await saveOrderWithStock({ ...order, cancelled: true, deliveryStatus: 'Cancelled' });
}

export async function deleteOrder(order: Order) {
  return db.transaction('rw', db.orders, db.products, db.movements, async () => {
    if (!order.cancelled) {
      for (const item of order.items) {
        if (!item.productId) continue;
        const product = await db.products.get(item.productId);
        if (!product) continue;
        const previous = product.stock;
        const restoredQuantity = item.stockQuantity ?? orderQuantityToStock(product, item.quantity, item.unit);
        const restored = previous + restoredQuantity;
        await db.products.update(product.id, { stock: restored });
        await db.movements.add({
          id: generateId('MOV'),
          date: now(),
          productId: product.id,
          productName: product.name,
          type: 'Order Cancellation / Stock Reversal',
          quantityAdded: restoredQuantity,
          quantityDeducted: 0,
          unit: product.unit,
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
  return db.transaction('rw', db.products, db.purchases, db.movements, async () => {
    const product = await db.products.get(purchase.productId);
    if (!product) throw new Error('Selected product no longer exists.');
    if (purchase.quantity <= 0) throw new Error('Purchase quantity must be greater than zero.');
    const unit = purchase.unit || getSaleUnit(product);
    const stockQuantity = orderQuantityToStock(product, purchase.quantity, unit);
    const previous = product.stock;
    const updated = previous + stockQuantity;
    await db.products.update(product.id, { stock: updated });
    await db.purchases.add({ ...purchase, unit, stockQuantity });
    await db.movements.add({
      id: generateId('MOV'),
      date: now(),
      productId: product.id,
      productName: product.name,
      type: 'Purchase / Stock In',
      quantityAdded: stockQuantity,
      quantityDeducted: 0,
      unit: product.unit,
      previousStock: previous,
      newStock: updated,
      relatedOrderId: undefined,
      remarks: purchase.reference ? `Purchase reference: ${purchase.reference}` : 'Stock purchase',
    });
  });
}

export async function manualAdjustProduct(product: Product, newStock: number, remarks: string) {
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
      unit: current.unit,
      previousStock: previous,
      newStock,
      remarks,
    });
  });
}

export async function deleteProduct(product: Product) {
  await db.transaction('rw', db.products, db.orders, async () => {
    const current = await db.products.get(product.id);
    if (!current) throw new Error('Product no longer exists.');
    if (current.stock > 0) {
      throw new Error('Set product stock to zero before deleting it.');
    }
    const activeOrderUsesProduct = (await db.orders.toArray()).some(order =>
      !order.cancelled && order.items.some(item => item.productId === product.id),
    );
    if (activeOrderUsesProduct) {
      throw new Error('Cancel or delete active orders containing this product before deleting it.');
    }
    await db.products.delete(product.id);
  });
}
