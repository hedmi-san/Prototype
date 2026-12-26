import api from './api';
import type {
  ApiResponse,
  Supplier,
  SupplierDetail,
  SupplierKPIs,
  SupplierPayment,
  SupplierRefund,
  SupplierStatement,
  Purchase,
  PaginationParams,
} from '../types';
import { downloadCsvResponse } from '../utils/export';

export interface SupplierQueryParams extends PaginationParams {
  search?: string;
  balanceFilter?: 'all' | 'creditors' | 'advance' | 'settled';
  activeOnly?: boolean | string;
  skipKpis?: boolean;
}

export interface SupplierListResponse {
  items: Supplier[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  kpis?: SupplierKPIs;
}

export interface CreateSupplierDto {
  code?: string;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  rc?: string;
  nif?: string;
  art?: string;
  activite?: string;
  nis?: string;
  numFiscal?: string;
  openingBalance?: number;
}

export interface UpdateSupplierDto {
  name?: string;
  phone?: string;
  email?: string;
  address?: string;
  rc?: string;
  nif?: string;
  art?: string;
  activite?: string;
  nis?: string;
  numFiscal?: string;
  active?: boolean;
}

export interface SupplierStatementQueryParams {
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export interface SupplierHistoryQueryParams extends PaginationParams {
  startDate?: string;
  endDate?: string;
}

export interface PaginatedSupplierPurchasesResponse {
  items: Purchase[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface PaginatedSupplierPaymentsResponse {
  items: SupplierPayment[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface CreateSupplierPaymentDto {
  supplierId: number;
  amount: number;
  paymentMethod: string;
  referenceNumber?: string;
  paymentDate?: string;
  notes?: string;
  allocations?: { purchaseId: number; amount: number }[];
}

export interface AdjustSupplierBalanceDto {
  amount: number;
  direction: 'DEBIT' | 'CREDIT';
  description: string;
}

export const supplierService = {
  async getSuppliers(params?: SupplierQueryParams): Promise<SupplierListResponse> {
    const response = await api.get<ApiResponse<SupplierListResponse>>('/suppliers', { params });
    return response.data.data;
  },

  async getSupplierKpis(): Promise<SupplierKPIs> {
    const response = await api.get<ApiResponse<SupplierKPIs>>('/suppliers/kpis');
    return response.data.data;
  },

  async exportSuppliersCsv(params?: SupplierQueryParams): Promise<void> {
    const response = await api.get('/suppliers/export/csv', {
      params,
      responseType: 'blob',
    });
    const dateStr = new Date().toISOString().split('T')[0];
    downloadCsvResponse(response, `fournisseurs_${dateStr}.csv`);
  },

  async getSupplierById(id: number): Promise<SupplierDetail> {
    const response = await api.get<ApiResponse<SupplierDetail>>(`/suppliers/${id}`);
    return response.data.data;
  },

  async createSupplier(data: CreateSupplierDto): Promise<Supplier> {
    const response = await api.post<ApiResponse<Supplier>>('/suppliers', data);
    return response.data.data;
  },

  async updateSupplier(id: number, data: UpdateSupplierDto): Promise<Supplier> {
    const response = await api.put<ApiResponse<Supplier>>(`/suppliers/${id}`, data);
    return response.data.data;
  },

  async getSupplierStatement(id: number, params?: SupplierStatementQueryParams): Promise<SupplierStatement> {
    const response = await api.get<ApiResponse<SupplierStatement>>(`/suppliers/${id}/statement`, { params });
    return response.data.data;
  },

  async exportStatementCsv(id: number, params?: SupplierStatementQueryParams, supplierCode = 'fournisseur'): Promise<void> {
    const response = await api.get(`/suppliers/${id}/statement/csv`, {
      params,
      responseType: 'blob',
    });
    const dateStr = new Date().toISOString().split('T')[0];
    downloadCsvResponse(response, `extrait_fournisseur_${supplierCode}_${dateStr}.csv`);
  },

  async getSupplierPurchases(id: number, params?: SupplierHistoryQueryParams): Promise<PaginatedSupplierPurchasesResponse> {
    const response = await api.get<ApiResponse<PaginatedSupplierPurchasesResponse>>(`/suppliers/${id}/purchases`, { params });
    return response.data.data;
  },

  async getSupplierPayments(id: number, params?: SupplierHistoryQueryParams): Promise<PaginatedSupplierPaymentsResponse> {
    const response = await api.get<ApiResponse<PaginatedSupplierPaymentsResponse>>(`/suppliers/${id}/payments`, { params });
    return response.data.data;
  },

  async adjustSupplierBalance(id: number, data: AdjustSupplierBalanceDto): Promise<any> {
    const response = await api.post<ApiResponse<any>>(`/suppliers/${id}/adjustment`, data);
    return response.data.data;
  },

  async getPayments(params?: {
    supplierId?: number;
    startDate?: string;
    endDate?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<{ items: SupplierPayment[]; pagination: any; summary: { totalAmountSum: number } }> {
    const response = await api.get<ApiResponse<any>>('/supplier-payments', { params });
    return response.data.data;
  },

  async getPaymentById(id: number): Promise<SupplierPayment> {
    const response = await api.get<ApiResponse<SupplierPayment>>(`/supplier-payments/${id}`);
    return response.data.data;
  },

  async createPayment(data: CreateSupplierPaymentDto): Promise<SupplierPayment> {
    const response = await api.post<ApiResponse<SupplierPayment>>('/supplier-payments', data);
    return response.data.data;
  },

  async refundSupplierAdvance(supplierId: number, data: { amount: number; notes?: string }): Promise<SupplierRefund> {
    const response = await api.post<ApiResponse<SupplierRefund>>(`/suppliers/${supplierId}/refund`, data);
    return response.data.data;
  },

  async getSupplierRefunds(supplierId: number): Promise<SupplierRefund[]> {
    const response = await api.get<ApiResponse<SupplierRefund[]>>(`/suppliers/${supplierId}/refunds`);
    return response.data.data;
  },

  async getSupplierRefundById(supplierId: number, refundId: number): Promise<SupplierRefund> {
    const response = await api.get<ApiResponse<SupplierRefund>>(`/suppliers/${supplierId}/refunds/${refundId}`);
    return response.data.data;
  },
};
