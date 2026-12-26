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
  total_valuation?: number;
  min_stock_alert?: number;
  updated_at: string;
}

export interface StockMovement {
  id: number;
  product_id: number;
  product_name?: string;
  product_reference?: string;
  movement_type: 'INITIAL_STOCK' | 'SALE' | 'SALE_EDIT' | 'SALE_CANCEL' | 'ADJUSTMENT';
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
