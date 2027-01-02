import api from './api';
import type { ApiResponse, Purchase, PurchaseStatusCounts, PaginationParams } from '../types';
import { downloadCsvResponse } from '../utils/export';

export interface PaginatedPurchasesResponse {
  items: Purchase[];
  counts?: PurchaseStatusCounts;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface PurchaseQueryParams extends PaginationParams {
  supplierId?: number;
  paymentStatus?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  includeOpenOrders?: boolean;
  search?: string;
}

export interface PurchaseLineDto {
  productId: number;
  quantity: number;
  unitPrice: number;
  updateProductPrice?: boolean;
}

export interface CreatePurchaseDto {
  supplierId?: number | null;
  supplierInvoiceNumber?: string;
  supplierName?: string;
  supplierPhone?: string;
  purchaseDate?: string;
  notes?: string;
  paymentCondition?: 'FULL_CASH' | 'CREDIT' | 'PARTIAL_DOWNPAYMENT';
  downpaymentAmount?: number;
  paymentMethod?: string;
  useAdvanceCredit?: boolean;
  items: PurchaseLineDto[];
}

export interface UpdatePurchaseDto {
  supplierInvoiceNumber?: string;
  purchaseDate?: string;
  notes?: string;
  items: PurchaseLineDto[];
}

export interface PurchaseOrderLineDto {
  productId: number;
  quantity: number;
  unitPrice: number;
}

export interface PurchaseOrderDto {
  supplierId: number;
  notes?: string;
  items: PurchaseOrderLineDto[];
}

export const purchaseService = {
  async getPurchases(params?: PurchaseQueryParams): Promise<PaginatedPurchasesResponse> {
    const response = await api.get<ApiResponse<PaginatedPurchasesResponse>>('/purchases', { params });
    return response.data.data;
  },

  async getPurchaseById(id: number): Promise<Purchase> {
    const response = await api.get<ApiResponse<Purchase>>(`/purchases/${id}`);
    return response.data.data;
  },

  async createPurchase(data: CreatePurchaseDto): Promise<Purchase> {
    const response = await api.post<ApiResponse<Purchase>>('/purchases', data);
    return response.data.data;
  },

  async createOrder(data: PurchaseOrderDto): Promise<Purchase> {
    const response = await api.post<ApiResponse<Purchase>>('/purchases/orders', data);
    return response.data.data;
  },

  async updateOrder(id: number, data: PurchaseOrderDto): Promise<Purchase> {
    const response = await api.put<ApiResponse<Purchase>>(`/purchases/${id}/order`, data);
    return response.data.data;
  },

  async confirmOrder(id: number, data?: PurchaseOrderDto): Promise<Purchase> {
    const response = await api.post<ApiResponse<Purchase>>(`/purchases/${id}/confirm`, data || {});
    return response.data.data;
  },

  async receivePurchase(id: number, data: CreatePurchaseDto): Promise<Purchase> {
    const response = await api.post<ApiResponse<Purchase>>(`/purchases/${id}/receive`, data);
    return response.data.data;
  },

  async updatePurchase(id: number, data: UpdatePurchaseDto): Promise<any> {
    const response = await api.put<ApiResponse<any>>(`/purchases/${id}`, data);
    return response.data.data;
  },

  async cancelPurchase(id: number): Promise<any> {
    const response = await api.post<ApiResponse<any>>(`/purchases/${id}/cancel`);
    return response.data.data;
  },

  async deletePurchase(id: number): Promise<any> {
    const response = await api.delete<ApiResponse<any>>(`/purchases/${id}`);
    return response.data.data;
  },

  async exportPurchasesCsv(params?: PurchaseQueryParams): Promise<void> {
    const response = await api.get('/purchases/export/csv', {
      params,
      responseType: 'blob',
    });
    const dateStr = new Date().toISOString().split('T')[0];
    downloadCsvResponse(response, `achats_${dateStr}.csv`);
  },

  async exportPurchaseCsv(id: number, purchaseNumber?: string): Promise<void> {
    const response = await api.get(`/purchases/${id}/export/csv`, {
      responseType: 'blob',
    });
    const safeNum = (purchaseNumber || String(id)).replace(/[^a-zA-Z0-9_-]/g, '');
    downloadCsvResponse(response, `bon_achat_${safeNum}.csv`);
  },
};
