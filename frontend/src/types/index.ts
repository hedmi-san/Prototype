export type RoleType = 'ADMIN' | 'MANAGER' | 'ACCOUNTANT';

export interface User {
  id: number;
  username: string;
  fullName: string;
  role: RoleType;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  token: string;
  userId: number;
  username: string;
  fullName: string;
  role: RoleType;
}

export interface Category {
  id: number;
  name: string;
  description?: string;
  productCount: number;
  createdAt?: string;
  updatedAt?: string;
}

export type SellingPriceTier = 'gros' | 'detail' | 'reparateur';

export interface Product {
  id: number;
  reference: string;
  name: string;
  brand: string;
  categoryId?: number | null;
  categoryName?: string | null;
  description?: string;
  purchasePrice: number;
  salePrice: number;
  retailPrice: number;
  repairerPrice: number;
  facturePrice?: number | null;
  minStockAlert?: number;
  unit: string;
  boxSize?: number;
  tva?: number;
  active: boolean;
  hasImage?: boolean;
  imageUpdatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Stock {
  id: number;
  productId: number;
  productReference: string;
  productName: string;
  productBrand: string;
  productCategoryId?: number | null;
  productCategoryName?: string | null;
  productUnit: string;
  productBoxSize?: number;
  boxCount?: number;
  productPurchasePrice: number;
  productSalePrice: number;
  productRetailPrice?: number;
  productRepairerPrice?: number;
  physicalQuantity: number;
  availableQuantity: number;
  minStockAlert?: number;
  totalValuation: number;
  onOrderQuantity?: number;
  onOrderPending?: number;
  onOrderConfirmed?: number;
  updatedAt: string;
}

export type StockMovementType = 'INITIAL_STOCK' | 'SALE' | 'SALE_EDIT' | 'SALE_CANCEL' | 'PURCHASE' | 'PURCHASE_EDIT' | 'PURCHASE_CANCEL' | 'ADJUSTMENT';

export interface StockMovement {
  id: number;
  productId: number;
  productReference: string;
  productName: string;
  type: StockMovementType;
  movementType?: StockMovementType;
  quantity: number;
  quantityChange?: number;
  referenceType?: string;
  referenceId?: number | null;
  reference?: string;
  notes?: string;
  reason?: string;
  createdById?: number | null;
  createdByName?: string;
  createdAt: string;
}

export type SaleStatus = 'COMPLETED' | 'CANCELLED';
export type PaymentStatus = 'PAID' | 'PARTIALLY_PAID' | 'UNPAID' | 'CANCELLED';

export interface SaleItem {
  id: number;
  productId: number;
  productReference: string;
  productName: string;
  productBrand: string;
  productUnit: string;
  productBoxSize?: number;
  boxSize?: number;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface Sale {
  id: number;
  invoiceNumber: string;
  clientId?: number | null;
  clientName?: string | null;
  clientCode?: string | null;
  clientIsDefault?: boolean;
  clientBalance?: number;
  clientAddress?: string | null;
  clientRc?: string | null;
  clientNif?: string | null;
  clientArt?: string | null;
  clientActivite?: string | null;
  clientNis?: string | null;
  customerName: string | null;
  customerPhone: string | null;
  totalAmount: number;
  paidAmount?: number;
  advanceDeducted?: number;
  remainingAmount?: number;
  paymentStatus?: PaymentStatus;
  saleDate: string;
  status: SaleStatus;
  factureId?: number | null;
  factureNumber?: string | null;
  createdById: number | null;
  createdByName: string;
  userId?: number | null;
  userName?: string;
  employeeId?: number | null;
  employeeName?: string | null;
  items: SaleItem[];
  createdAt: string;
  updatedAt: string;
}

export interface Client {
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
  numFiscal?: string | null;
  openingBalance: number;
  currentBalance: number;
  isDefault: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClientStats {
  salesCount: number;
  totalInvoiced: number;
  totalPaid: number;
  openInvoicesCount: number;
}

export interface ClientDetail extends Client {
  stats?: ClientStats;
}

export interface ClientKPIs {
  totalClients: number;
  totalDebtors: number;
  totalDebt: number;
  totalAdvance: number;
}

export type TransactionType = 'INVOICE' | 'PAYMENT' | 'CREDIT_NOTE' | 'ADJUSTMENT' | 'OPENING_BALANCE' | 'REFUND';

export interface ClientTransaction {
  id: number;
  clientId: number;
  type: TransactionType;
  referenceType?: string | null;
  referenceId?: number | null;
  debit: number;
  credit: number;
  runningBalance: number;
  storedRunningBalance?: number;
  description: string;
  transactionDate: string;
  createdById?: number | null;
  createdByName?: string | null;
  createdAt: string;
}

export interface PaymentAllocation {
  id?: number;
  paymentId?: number;
  saleId: number;
  invoiceNumber?: string;
  allocatedAmount: number;
  saleTotal?: number;
  saleDate?: string;
}

export type PaymentMethod = 'CASH' | 'CHECK' | 'BANK_TRANSFER' | 'CARD';

export interface ClientPayment {
  id: number;
  paymentNumber: string;
  clientId: number;
  clientName?: string;
  clientCode?: string;
  clientPhone?: string;
  clientAddress?: string;
  amount: number;
  paymentMethod: PaymentMethod;
  referenceNumber?: string;
  paymentDate: string;
  notes?: string;
  transactionId?: number;
  createdById?: number;
  createdByName?: string;
  createdAt: string;
  allocations?: PaymentAllocation[];
}

export interface ClientRefund {
  id: number;
  refundNumber: string;
  clientId: number;
  clientName?: string;
  clientCode?: string;
  clientPhone?: string;
  clientAddress?: string;
  amount: number;
  refundMethod: 'CASH';
  notes?: string;
  transactionId?: number;
  createdById?: number;
  createdByName?: string;
  createdAt: string;
  snapshotRunningBalance?: number | null;
  priorBalance?: number | null;
  newBalance?: number | null;
  availableAdvanceBefore?: number | null;
  availableAdvanceAfter?: number | null;
}

export interface CreateClientRefundPayload {
  amount: number;
  notes?: string;
}

export interface StatementOfAccount {
  client: Client;
  filter: {
    startDate: string | null;
    endDate: string | null;
  };
  periodOpeningBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  currentTotalBalance: number;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  transactions: ClientTransaction[];
}

export type ExpenseCategory = 'ELECTRICITY' | 'WATER' | 'RENT' | 'FUEL' | 'MAINTENANCE' | 'OTHER';

export interface Expense {
  id: number;
  category: ExpenseCategory;
  amount: number;
  description: string;
  expenseDate: string;
  createdById: number | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export type EmployeeStatus = 'ACTIVE' | 'ON_LEAVE' | 'SUSPENDED' | 'TERMINATED';

export interface Employee {
  id: number;
  fullName: string;
  nationalId?: string;
  position: string;
  phone: string;
  hireDate: string;
  baseSalary: number;
  status: EmployeeStatus;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface EmployeeTopProduct {
  productId: number;
  productName: string;
  productReference: string;
  productBrand: string;
  quantitySold: number;
  totalAmount: number;
}

export interface EmployeePerformanceMetrics {
  employeeId: number;
  employeeName: string;
  currentBaseSalary: number;
  period: {
    preset?: string;
    startDate: string;
    endDate: string;
    periodLabel: string;
  };
  metrics: {
    salesCount: number;
    totalRevenue: number;
    totalUnitsSold: number;
    averageBasket: number;
    priorSalesCount: number;
    priorTotalRevenue: number;
    salesGrowthPct: number;
    revenueGrowthPct: number;
    lifetimePaid: number;
    totalPayouts: number;
  };
  topProducts: EmployeeTopProduct[];
}

export type SalaryStatus = 'PAID' | 'PENDING';

export interface SalaryRecord {
  id: number;
  employeeId: number;
  employeeName: string;
  employeePosition: string;
  period: string;
  baseSalary: number;
  bonus1: number;
  bonus2: number;
  totalAmount: number;
  paymentDate: string;
  status: SalaryStatus;
  createdById: number | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export type PeriodPreset =
  | 'today'
  | 'yesterday'
  | 'last7days'
  | 'last30days'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'lastYear'
  | 'custom';

export interface SalesTrendItem {
  date: string;
  label: string;
  totalAmount: number;
  ordersCount: number;
}

export interface DashboardMetrics {
  preset?: PeriodPreset;
  startDate?: string;
  endDate?: string;
  periodLabel?: string;
  priorPeriodLabel?: string;

  periodSales?: number;
  periodOrders?: number;
  periodAverageBasket?: number;
  periodGrossProfit?: number;
  periodExpenses?: number;
  periodSalaries?: number;
  periodNetProfit?: number;

  priorSales?: number;
  priorOrders?: number;
  salesGrowthPercentage?: number;
  ordersGrowthPercentage?: number;

  salesTrend?: SalesTrendItem[];

  totalStockValue: number;
  totalStockValuation?: number;
  totalStockItems?: number;
  salesToday: number;
  totalSalesToday?: number;
  salesThisMonth: number;
  totalSalesThisMonth?: number;
  outOfStockCount: number;
  lowStockCount: number;
  totalExpensesThisMonth: number;
  totalSalariesThisMonth: number;
  totalRevenueThisMonth: number;
  grossProfitThisMonth: number;
  netProfitThisMonth: number;
  recentSales: Sale[];
  recentMovements: StockMovement[];
}

export interface StockValuationReport {
  totalValuation: number;
  totalPhysicalUnits: number;
  totalAvailableUnits: number;
  items: Stock[];
}

export interface FinancialReport {
  period: string;
  startDate?: string;
  endDate?: string;
  totalRevenue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  totalExpenses: number;
  expensesByCategory: Record<string, number>;
  totalSalaries: number;
  netProfit: number;
  marginPercentage?: number;
}

export interface AuditLog {
  id: number;
  userId: number | null;
  username: string;
  userFullName: string;
  action: string;
  entityType: string;
  entityId: number | null;
  oldValues: string | null;
  newValues: string | null;
  description: string;
  createdAt: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface StockStatusCounts {
  total: number;
  normal: number;
  low: number;
  out: number;
}

export interface PaginatedData<T> {
  items: T[];
  pagination: PaginationMeta;
  counts?: StockStatusCounts;
}

export interface PaginatedStockData extends PaginatedData<Stock> {
  counts: StockStatusCounts;
}

export interface PaginationParams {
  page?: number;
  limit?: number;
  startDate?: string;
  endDate?: string;
  search?: string;
  categoryId?: number | string;
  status?: string;
  type?: string;
  action?: string;
  ids?: number[] | string;
}

export type ProductSortBy = 'name' | 'salePrice' | 'retailPrice' | 'repairerPrice' | 'purchasePrice' | 'reference' | 'brand' | 'category' | 'createdAt' | 'id';
export type SortOrder = 'asc' | 'desc';

export interface ProductQueryParams {
  page?: number;
  limit?: number;
  search?: string;
  brand?: string;
  categoryId?: number | string;
  status?: 'active' | 'archived' | 'all';
  sortBy?: ProductSortBy;
  sortOrder?: SortOrder;
  all?: boolean;
  ids?: number[] | string;
}

export interface ProductStatusCounts {
  active: number;
  archived: number;
}

export interface ProductDeletionPreview {
  productId: number;
  reference: string;
  name: string;
  active: boolean;
  salesCount: number;
  purchasesCount: number;
  facturesCount: number;
  currentStock: number;
  canHardDelete: boolean;
  recommendedAction: 'DELETE' | 'ARCHIVE';
}

export interface DeleteProductResult {
  id: number;
  reference: string;
  name: string;
  action: 'DELETED' | 'ARCHIVED';
  stockZeroedBy: number;
  counts: {
    salesCount: number;
    purchasesCount: number;
    facturesCount: number;
  };
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
  timestamp: string;
}

export type FactureSituation = 'ACTIVE' | 'DETAINED' | 'DESTROYED';

export interface FactureItem {
  id: number;
  factureId: number;
  productId: number;
  code: string;
  designation: string;
  um: string;
  tvaRate: number;
  quantity: number;
  unitPrice: number;
  remisePct: number;
  total: number;
}

export interface Facture {
  id: number;
  saleId: number;
  invoiceNumber?: string;
  factureNumber: string;
  factureDate: string;
  clientId?: number | null;
  clientName: string;
  clientAddress?: string;
  clientRc?: string;
  clientNif?: string;
  clientArt?: string;
  clientActivite?: string;
  clientNis?: string;
  reglement: string;
  totalHt: number;
  totalTva: number;
  timbre: number;
  totalRemise: number;
  totalTtc: number;
  situation: FactureSituation;
  situationNotes?: string;
  situationDate?: string;
  moyenTransport?: string;
  camionNumero?: string;
  chauffeur?: string;
  createdBy: number;
  createdByName?: string;
  items: FactureItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SaleWithoutFacture {
  id: number;
  invoiceNumber?: string | null;
  customerName?: string | null;
  clientId?: number | null;
  clientName?: string | null;
  clientCode?: string | null;
  clientAddress?: string | null;
  clientRc?: string | null;
  clientNif?: string | null;
  clientArt?: string | null;
  clientActivite?: string | null;
  clientNis?: string | null;
  totalAmount: number;
  saleDate?: string | null;
}

export interface PublicCompanyBranding {
  shortName: string;
  legalName: string;
  tagline: string;
  logoDataUrl: string | null;
}

export interface CompanyProfile extends PublicCompanyBranding {
  factureName: string;
  activity: string;
  capital: string;
  address: string;
  phone: string;
  email: string;
  rc: string;
  nif: string;
  art: string;
  nis: string;
  defaultBrand: string;
  updatedAt?: string;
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
  numFiscal?: string | null;
  openingBalance: number;
  currentBalance: number;
  isDefault: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierDetail extends Supplier {
  stats?: {
    purchasesCount: number;
    totalPurchased: number;
    totalPaid: number;
    openPurchasesCount: number;
  };
}

export interface SupplierKPIs {
  totalSuppliers: number;
  totalCreditors: number;
  totalDebt: number;
  totalAdvance: number;
}

export interface SupplierTransaction {
  id: number;
  supplierId: number;
  type: 'OPENING_BALANCE' | 'PURCHASE' | 'PAYMENT' | 'CREDIT_NOTE' | 'ADJUSTMENT' | 'REFUND';
  referenceType?: string | null;
  referenceId?: number | null;
  debit: number;
  credit: number;
  runningBalance: number;
  storedRunningBalance?: number;
  description: string;
  transactionDate: string;
  createdById: number;
  createdByName: string;
  createdAt: string;
}

export interface SupplierStatement {
  supplier: Supplier;
  filter: {
    startDate: string | null;
    endDate: string | null;
  };
  periodOpeningBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  currentTotalBalance: number;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  transactions: SupplierTransaction[];
}

export interface SupplierPaymentAllocation {
  id?: number;
  purchaseId: number;
  purchaseNumber: string;
  supplierInvoiceNumber?: string;
  allocatedAmount: number;
  purchaseTotal: number;
  purchaseDate?: string;
}

export interface SupplierPayment {
  id: number;
  paymentNumber: string;
  supplierId: number;
  supplierName?: string;
  supplierCode?: string;
  supplierPhone?: string;
  supplierAddress?: string;
  amount: number;
  paymentMethod: string;
  referenceNumber?: string;
  paymentDate: string;
  notes?: string;
  transactionId?: number;
  previousBalance?: number | null;
  newBalance?: number | null;
  createdById?: number;
  createdByName?: string;
  createdAt: string;
  allocations?: SupplierPaymentAllocation[];
}

export interface SupplierRefund {
  id: number;
  refundNumber: string;
  supplierId: number;
  supplierName?: string;
  supplierCode?: string;
  supplierPhone?: string;
  supplierAddress?: string;
  amount: number;
  refundMethod: 'CASH';
  notes?: string;
  transactionId?: number;
  priorBalance?: number | null;
  previousBalance?: number | null;
  newBalance?: number | null;
  createdById?: number;
  createdByName?: string;
  createdAt: string;
}

export type PurchaseStatus = 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
export type PurchasePaymentStatus = PaymentStatus | 'NOT_DUE';

export interface PurchaseStatusCounts {
  all: number;
  PENDING: number;
  CONFIRMED: number;
  COMPLETED: number;
  CANCELLED: number;
}

export interface PurchaseItem {
  id: number;
  productId: number;
  productReference: string;
  productName: string;
  productBrand?: string;
  productUnit?: string;
  productBoxSize?: number;
  productHasImage?: boolean;
  productImageUpdatedAt?: string | null;
  currentProductPurchasePrice?: number;
  lastPurchasePrice?: number;
  lastPurchaseDate?: string | null;
  lastSupplierName?: string | null;
  hasPurchaseHistory?: boolean;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  updateProductPrice?: boolean;
}

export interface Purchase {
  id: number;
  purchaseNumber: string;
  supplierInvoiceNumber?: string;
  supplierId?: number | null;
  supplierName: string;
  supplierCode?: string;
  supplierIsDefault?: boolean;
  supplierPhone?: string;
  supplierAddress?: string;
  supplierRc?: string;
  supplierNif?: string;
  supplierArt?: string;
  supplierNis?: string;
  totalAmount: number;
  paidAmount: number;
  advanceDeducted?: number;
  remainingAmount?: number;
  paymentStatus: PurchasePaymentStatus;
  status: PurchaseStatus;
  notes?: string;
  purchaseDate: string;
  confirmedAt?: string | null;
  receivedAt?: string | null;
  createdById?: number;
  createdByName?: string;
  userId?: number;
  userName?: string;
  items: PurchaseItem[];
  createdAt: string;
  updatedAt: string;
}
