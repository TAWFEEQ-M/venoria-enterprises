import type { Product } from './types';

const massUnits = ['Grams', 'Kilograms'] as const;

export function getSaleUnit(product: Product): Product['unit'] {
  return product.saleUnit ?? product.unit;
}

export function getOrderUnits(product: Product): Product['unit'][] {
  const saleUnit = getSaleUnit(product);
  if (product.unitWeightGrams && product.unitWeightGrams > 0) {
    return saleUnit === 'Grams' ? [saleUnit] : [saleUnit, 'Grams'];
  }
  if (massUnits.includes(product.unit as typeof massUnits[number])) {
    return saleUnit === 'Grams' ? [saleUnit, 'Kilograms'] : [saleUnit, 'Grams'];
  }
  return [saleUnit];
}

export function orderQuantityToStock(product: Product, quantity: number, orderUnit: string) {
  const saleUnit = getSaleUnit(product);
  if (product.unitWeightGrams && product.unitWeightGrams > 0) {
    if (orderUnit === saleUnit) return quantity * product.unitWeightGrams;
    if (orderUnit === 'Grams') return quantity;
    throw new Error(`Choose ${saleUnit} or Grams for ${product.name}.`);
  }
  if (product.unit === 'Kilograms') {
    if (orderUnit === 'Kilograms') return quantity;
    if (orderUnit === 'Grams') return quantity / 1000;
    throw new Error(`Choose Kilograms or Grams for ${product.name}.`);
  }
  if (product.unit === 'Grams') {
    if (orderUnit === 'Grams') return quantity;
    if (orderUnit === 'Kilograms') return quantity * 1000;
    throw new Error(`Choose Grams or Kilograms for ${product.name}.`);
  }
  if (orderUnit !== saleUnit) throw new Error(`Choose ${saleUnit} for ${product.name}.`);
  return quantity;
}

export function stockQuantityInOrderUnit(product: Product, stock: number, orderUnit: string) {
  const saleUnit = getSaleUnit(product);
  if (product.unitWeightGrams && product.unitWeightGrams > 0) {
    if (orderUnit === saleUnit) return stock / product.unitWeightGrams;
    if (orderUnit === 'Grams') return stock;
  } else if (product.unit === 'Kilograms') {
    if (orderUnit === 'Kilograms') return stock;
    if (orderUnit === 'Grams') return stock * 1000;
  } else if (product.unit === 'Grams') {
    if (orderUnit === 'Grams') return stock;
    if (orderUnit === 'Kilograms') return stock / 1000;
  } else if (orderUnit === saleUnit) {
    return stock;
  }
  throw new Error(`Choose a supported stock unit for ${product.name}.`);
}

function gramsPerUnit(product: Product, unit: string) {
  if (unit === 'Grams') return 1;
  if (unit === 'Kilograms') return 1000;
  if (unit === getSaleUnit(product) && product.unitWeightGrams && product.unitWeightGrams > 0) {
    return product.unitWeightGrams;
  }
  return undefined;
}

export function getOrderUnitPrice(product: Product, orderUnit: string) {
  const saleUnit = getSaleUnit(product);
  if (product.sellingPriceBasis === 'gram') {
    const grams = gramsPerUnit(product, orderUnit);
    if (grams === undefined) throw new Error(`A weight conversion is not configured for ${product.name}.`);
    return product.sellingPrice * grams;
  }
  if (orderUnit === saleUnit) return product.sellingPrice;

  const sourceGrams = gramsPerUnit(product, saleUnit);
  const targetGrams = gramsPerUnit(product, orderUnit);
  if (sourceGrams === undefined || targetGrams === undefined) {
    throw new Error(`A price conversion is not available for ${product.name}.`);
  }
  return product.sellingPrice * targetGrams / sourceGrams;
}

export function getStockSellingValue(product: Product) {
  if (product.sellingPriceBasis === 'gram') {
    const stockInGrams = product.unitWeightGrams
      ? product.stock
      : product.unit === 'Kilograms'
        ? product.stock * 1000
        : product.unit === 'Grams'
          ? product.stock
          : undefined;
    return stockInGrams === undefined ? 0 : stockInGrams * product.sellingPrice;
  }
  const saleUnit = getSaleUnit(product);
  return stockQuantityInOrderUnit(product, product.stock, saleUnit) * product.sellingPrice;
}

export function formatStockQuantity(product: Product) {
  const amount = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(product.stock);
  if (product.unitWeightGrams && product.unitWeightGrams > 0) {
    const count = stockQuantityInOrderUnit(product, product.stock, getSaleUnit(product));
    const formattedCount = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(count);
    return `${amount} Grams (${formattedCount} ${getSaleUnit(product)} × ${product.unitWeightGrams} g)`;
  }
  return `${amount} ${product.unit}`;
}

export function formatSellingPrice(product: Product, formatMoney: (amount: number) => string) {
  const basis = product.sellingPriceBasis === 'gram'
    ? 'Gram'
    : getSaleUnit(product);
  return `${formatMoney(product.sellingPrice)} / ${basis}`;
}
