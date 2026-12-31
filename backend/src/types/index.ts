export type RoleName = 'ADMIN' | 'MANAGER' | 'ACCOUNTANT';

export interface User {
  id: number;
  username: string;
  password_hash: string;
  full_name: string;
  role_id: number;
  role_name: RoleName;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface UserContext {
  id: number;
  username: string;
  fullName: string;
  role: RoleName;
}

export interface Product {
  id: number;
  reference: string;
  name: string;
  brand: string;
  description: string;
  purchase_price: number;
  sale_price: number;
  retail_price?: number;
  repairer_price?: number;
  min_stock_alert: number;
  unit: string;
  box_size?: number;
  tva?: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface Stock {
  id: number;
  product_id: number;
  product_name?: string;
  product_reference?: string;
  brand?: string;
  physical_quantity: number;
  available_quantity?: number;
  purchase_price?: number;
  sale_price?: number;
  retail_price?: number;
  repairer_price?: number;
  total_valuation?: number;
  min_stock_alert?: number;
  on_order_quantity?: number;
  on_order_pending?: number;
  on_order_confirmed?: number;
  updated_at: string;
}

export interface StockMovement {
  id: number;
  product_id: number;
  product_name?: string;
  product_reference?: string;
  movement_type: 'INITIAL_STOCK' | 'SALE' | 'SALE_EDIT' | 'SALE_CANCEL' | 'PURCHASE' | 'PURCHASE_EDIT' | 'PURCHASE_CANCEL' | 'ADJUSTMENT';
  quantity_change: number;
  reference: string;
  notes: string;
  created_at: string;
}

export interface Sale {
  id: number;
  invoice_number: string;
  user_id: number;
  user_name?: string;
  employee_id?: number | null;
  client_id?: number | null;
  customer_name: string;
  customer_phone: string;
  total_amount: number;
  paid_amount?: number;
  advance_deducted?: number;
  payment_status?: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' | 'CANCELLED';
  sale_date?: string;
  status: 'COMPLETED' | 'CANCELLED';
  created_at: string;
  updated_at: string;
  items?: SaleItem[];
}

export interface SaleItem {
  id: number;
  sale_id: number;
  product_id: number;
  product_name?: string;
  product_reference?: string;
  quantity: number;
  unit_price: number;
  unit_purchase_price?: number | null;
  subtotal: number;
}

export interface Expense {
  id: number;
  category: string;
  amount: number;
  description: string;
  expense_date: string;
  created_at: string;
}

export interface Employee {
  id: number;
  full_name: string;
  national_id: string;
  phone: string;
  position: string;
  base_salary: number;
  active: number;
  hire_date: string;
  created_at: string;
}

export interface SalaryRecord {
  id: number;
  employee_id: number;
  employee_name?: string;
  period: string;
  base_salary: number;
  bonus1: number;
  bonus2: number;
  total_amount: number;
  payment_date: string;
  created_at: string;
}

export interface AuditLog {
  id: number;
  user_id: number | null;
  username?: string;
  user_full_name?: string;
  action: string;
  entity_type: string;
  entity_id: string;
  old_values: string | null;
  new_values: string | null;
  description: string;
  ip_address: string | null;
  created_at: string;
}

export interface ClientRefund {
  id: number;
  refund_number: string;
  client_id: number;
  client_name?: string;
  client_code?: string;
  client_phone?: string;
  amount: number;
  refund_method: 'CASH';
  notes?: string;
  transaction_id?: number;
  created_by: number;
  created_by_name?: string;
  created_at: string;
  prior_balance?: number;
  new_balance?: number;
}

export interface CreateClientRefundRequest {
  amount: number;
  notes?: string;
  refundMethod?: 'CASH';
}

export interface Supplier {
  id: number;
  code: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  rc?: string | null;
  nif?: string | null;
  art?: string | null;
  activite?: string | null;
  nis?: string | null;
  num_fiscal?: string | null;
  opening_balance: number;
  current_balance: number;
  is_default: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Purchase {
  id: number;
  purchase_number: string;
  supplier_invoice_number?: string | null;
  user_id: number;
  user_name?: string;
  supplier_id?: number | null;
  supplier_name: string;
  supplier_phone?: string;
  total_amount: number;
  paid_amount: number;
  advance_deducted: number;
  payment_status: 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' | 'CANCELLED' | 'NOT_DUE';
  status: 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
  notes?: string | null;
  purchase_date: string;
  confirmed_at?: string | null;
  received_at?: string | null;
  created_at: string;
  updated_at: string;
  items?: PurchaseItem[];
}

export interface PurchaseItem {
  id: number;
  purchase_id: number;
  product_id: number;
  product_name?: string;
  product_reference?: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  update_product_price?: boolean;
}

export interface SupplierTransaction {
  id: number;
  supplier_id: number;
  type: 'OPENING_BALANCE' | 'PURCHASE' | 'PAYMENT' | 'CREDIT_NOTE' | 'ADJUSTMENT' | 'REFUND';
  reference_type?: string | null;
  reference_id?: number | null;
  debit: number;
  credit: number;
  running_balance: number;
  description: string;
  transaction_date: string;
  created_by: number;
  created_at: string;
}

export interface SupplierPayment {
  id: number;
  payment_number: string;
  supplier_id: number;
  amount: number;
  payment_method: 'CASH' | 'CHECK' | 'BANK_TRANSFER' | 'CARD';
  reference_number?: string;
  payment_date: string;
  notes?: string;
  transaction_id?: number;
  created_by: number;
  created_at: string;
}

export interface SupplierRefund {
  id: number;
  refund_number: string;
  supplier_id: number;
  amount: number;
  refund_method: 'CASH';
  notes?: string;
  transaction_id?: number;
  created_by: number;
  created_at: string;
}
