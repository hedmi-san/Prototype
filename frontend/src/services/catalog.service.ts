import api from './api';
import type {
  ApiResponse,
  Category,
  DeleteProductResult,
  PaginatedData,
  Product,
  ProductDeletionPreview,
  ProductQueryParams,
  ProductStatusCounts,
} from '../types';
import { downloadCsvResponse } from '../utils/export';

export interface ProductPaginatedData extends Omit<PaginatedData<Product>, 'counts'> {
  counts?: ProductStatusCounts;
}

function normalizePaginatedResponse<T>(data: any): Omit<PaginatedData<T>, 'counts'> & { counts?: ProductStatusCounts } {
  if (data && typeof data === 'object' && Array.isArray(data.items) && data.pagination) {
    return data as Omit<PaginatedData<T>, 'counts'> & { counts?: ProductStatusCounts };
  }
  const items = Array.isArray(data) ? data : [];
  return {
    items,
    pagination: {
      page: 1,
      limit: items.length || 25,
      total: items.length,
      totalPages: 1,
    },
  };
}

function formatQueryParams(params?: ProductQueryParams): Record<string, any> | undefined {
  if (!params) return undefined;
  const copy: Record<string, any> = { ...params };
  if (Array.isArray(copy.ids)) {
    copy.ids = copy.ids.join(',');
  }
  return copy;
}

export const categoryService = {
  async getCategories(): Promise<Category[]> {
    const response = await api.get<ApiResponse<Category[]>>('/categories');
    return response.data.data || [];
  },
  async createCategory(data: { name: string; description?: string }): Promise<Category> {
    const response = await api.post<ApiResponse<Category>>('/categories', data);
    return response.data.data;
  },
  async updateCategory(id: number, data: { name: string; description?: string }): Promise<Category> {
    const response = await api.put<ApiResponse<Category>>(`/categories/${id}`, data);
    return response.data.data;
  },
  async deleteCategory(id: number): Promise<{ id: number; name: string; unassignedProductsCount: number }> {
    const response = await api.delete<ApiResponse<{ id: number; name: string; unassignedProductsCount: number }>>(`/categories/${id}`);
    return response.data.data;
  },
};

export const productService = {
  async getProducts(params?: ProductQueryParams): Promise<ProductPaginatedData> {
    const formattedParams = formatQueryParams(params);
    const response = await api.get<ApiResponse<any>>('/products', { params: formattedParams });
    return normalizePaginatedResponse<Product>(response.data.data);
  },
  async getAllProducts(params?: Omit<ProductQueryParams, 'all'>): Promise<Product[]> {
    const formattedParams = formatQueryParams({ ...params, all: true });
    const response = await api.get<ApiResponse<any>>('/products', { params: formattedParams });
    if (Array.isArray(response.data.data)) {
      return response.data.data;
    }
    return response.data.data?.items || [];
  },
  async getBrands(status?: 'active' | 'archived' | 'all'): Promise<string[]> {
    const response = await api.get<ApiResponse<string[]>>('/products/brands', {
      params: status ? { status } : undefined,
    });
    return response.data.data || [];
  },
  async getProductById(id: number): Promise<Product> {
    const response = await api.get<ApiResponse<Product>>(`/products/${id}`);
    return response.data.data;
  },
  async createProduct(data: Partial<Product>): Promise<Product> {
    const response = await api.post<ApiResponse<Product>>('/products', data);
    return response.data.data;
  },
  async updateProduct(id: number, data: Partial<Product>): Promise<Product> {
    const response = await api.put<ApiResponse<Product>>(`/products/${id}`, data);
    return response.data.data;
  },
  async updatePrice(
    id: number,
    data: { purchasePrice?: number; salePrice?: number; retailPrice?: number; repairerPrice?: number }
  ): Promise<Product> {
    const response = await api.patch<ApiResponse<Product>>(`/products/${id}/price`, data);
    return response.data.data;
  },
  async getProductDeletionPreview(id: number): Promise<ProductDeletionPreview> {
    const response = await api.get<ApiResponse<ProductDeletionPreview>>(`/products/${id}/deletion-preview`);
    return response.data.data;
  },
  async deleteProduct(id: number): Promise<DeleteProductResult> {
    const response = await api.delete<ApiResponse<DeleteProductResult>>(`/products/${id}`);
    return response.data.data;
  },
  async restoreProduct(id: number): Promise<Product> {
    const response = await api.post<ApiResponse<Product>>(`/products/${id}/restore`);
    return response.data.data;
  },
  async bulkAssignCategory(
    productIds: number[],
    categoryId: number | null
  ): Promise<{ updatedCount: number; categoryId: number | null; categoryName: string | null }> {
    const response = await api.patch<
      ApiResponse<{ updatedCount: number; categoryId: number | null; categoryName: string | null }>
    >('/products/bulk-category', { productIds, categoryId });
    return response.data.data;
  },
  async exportProductsCsv(params?: { search?: string; brand?: string; categoryId?: number | string; status?: 'active' | 'archived' | 'all'; ids?: number[] | string }): Promise<void> {
    const queryParams: Record<string, any> = { ...params };
    if (Array.isArray(params?.ids)) {
      queryParams.ids = params.ids.join(',');
    }
    const response = await api.get('/products/export/csv', {
      params: queryParams,
      responseType: 'blob',
    });
    downloadCsvResponse(response, `produits_${new Date().toISOString().split('T')[0]}.csv`);
  },
  async importBatch(items: any[]): Promise<{
    processed: number;
    created: number;
    existing: number;
    stockUpdated: number;
  }> {
    const response = await api.post<ApiResponse<any>>('/products/import-batch', {
      items,
    });
    return response.data.data;
  },
  async uploadProductImage(
    id: number,
    blob: Blob
  ): Promise<{ productId: number; hasImage: boolean; imageUpdatedAt: string | null; mimeType: string; sizeBytes: number }> {
    const response = await api.put<
      ApiResponse<{ productId: number; hasImage: boolean; imageUpdatedAt: string | null; mimeType: string; sizeBytes: number }>
    >(`/products/${id}/image`, blob, {
      headers: {
        'Content-Type': blob.type || 'application/octet-stream',
      },
    });
    return response.data.data;
  },
  async deleteProductImage(id: number): Promise<{ productId: number; hasImage: boolean; imageUpdatedAt: null }> {
    const response = await api.delete<ApiResponse<{ productId: number; hasImage: boolean; imageUpdatedAt: null }>>(
      `/products/${id}/image`
    );
    return response.data.data;
  },
};
