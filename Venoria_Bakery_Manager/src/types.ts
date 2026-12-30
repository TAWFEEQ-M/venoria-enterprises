export type CustomField = {
  id: string;
  name: string;
  type: 'text' | 'number' | 'date' | 'dropdown' | 'checkbox';
  options?: string[];
};

export type Product = {
  id: string;
  name: string;
  category: string;
  description: string;
  sku: string;
  unit: 'Pieces' | 'Kilograms' | 'Grams' | 'Boxes' | 'Packets' | 'Litres' | 'Dozens';
  sellingPrice: number;
  purchaseCost: number;
  stock: number;
  minStock: number;
  supplier: string;
  status: 'Active' | 'Inactive';
};

export type Customer = {
  id: string;
  name: string;
  phone: string;
  location: string;
  state: string;
  notes: string;
};

export type OrderItem = {
  productId: string;
  productName: string;
  quantity: number;
  unit: string;
  weight: string;
  unitPrice: number;
  discount: number;
  availableStock: number;
};

export type Order = {
  id: string;
  date: string;
  deliveryDate: string;
  deliveryStatus: 'Pending' | 'Confirmed' | 'In Preparation' | 'Ready' | 'Delivered' | 'Cancelled';
  customerId: string;
  customer: string;
  phone: string;
  location: string;
  state: string;
  customerNotes: string;
  remarks: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  total: number;
  advance: number;
  balance: number;
  paymentMode: 'Cash' | 'UPI' | 'Card' | 'Bank Transfer' | 'Other';
  paymentStatus: 'Paid' | 'Partially Paid' | 'Pending';
  custom: Record<string, string | number | boolean>;
  cancelled?: boolean;
};

export type InventoryMovement = {
  id: string;
  date: string;
  productId: string;
  productName: string;
  type: 'Opening Stock' | 'Purchase / Stock In' | 'Order Sale / Stock Out' | 'Order Cancellation / Stock Reversal' | 'Manual Adjustment' | 'Damaged / Wasted Stock';
  quantityAdded: number;
  quantityDeducted: number;
  previousStock: number;
  newStock: number;
  relatedOrderId?: string;
  remarks: string;
};

export type Purchase = {
  id: string;
  date: string;
  supplier: string;
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  total: number;
  reference: string;
  remarks: string;
};

export type Invoice = {
  id: string;
  number: string;
  orderId: string;
  date: string;
};

export type Profile = {
  id: 'profile';
  name: string;
  phone: string;
  address: string;
};
