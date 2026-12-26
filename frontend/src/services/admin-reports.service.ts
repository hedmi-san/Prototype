import api from './api';
import type { ApiResponse, Expense, Employee, EmployeePerformanceMetrics, SalaryRecord, DashboardMetrics, PeriodPreset, StockValuationReport, FinancialReport, AuditLog, User, Sale, RoleType, PaginationParams, PaginatedData } from '../types';

export interface ExpenseQueryParams {
  startDate?: string;
  endDate?: string;
  category?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedExpenses extends PaginatedData<Expense> {
  summary?: {
    totalAmount: number;
  };
}

export const expenseService = {
  async getExpenses(params?: ExpenseQueryParams): Promise<PaginatedExpenses> {
    const response = await api.get<ApiResponse<any>>('/expenses', { params: params || {} });
    const data = response.data.data;
    if (data && typeof data === 'object' && Array.isArray(data.items) && data.pagination) {
      return data as PaginatedExpenses;
    }
    const items = Array.isArray(data) ? data : [];
    const totalAmount = items.reduce((sum: number, e: any) => sum + (Number(e.amount) || 0), 0);
    return {
      items,
      pagination: {
        page: 1,
        limit: items.length || 25,
        total: items.length,
        totalPages: 1,
      },
      summary: {
        totalAmount,
      },
    };
  },
  async createExpense(data: Partial<Expense>): Promise<Expense> {
    const response = await api.post<ApiResponse<Expense>>('/expenses', data);
    return response.data.data;
  },
  async updateExpense(id: number, data: Partial<Expense>): Promise<Expense> {
    const response = await api.put<ApiResponse<Expense>>(`/expenses/${id}`, data);
    return response.data.data;
  },
  async deleteExpense(id: number): Promise<{ id: number }> {
    const response = await api.delete<ApiResponse<{ id: number }>>(`/expenses/${id}`);
    return response.data.data;
  },
};

export const employeeService = {
  async getEmployees(params?: { status?: string }): Promise<Employee[]> {
    const response = await api.get<ApiResponse<Employee[]>>('/employees', { params: params || {} });
    return response.data.data;
  },
  async getEmployee(id: number): Promise<Employee> {
    const response = await api.get<ApiResponse<Employee>>(`/employees/${id}`);
    return response.data.data;
  },
  async createEmployee(data: Partial<Employee>): Promise<Employee> {
    const response = await api.post<ApiResponse<Employee>>('/employees', data);
    return response.data.data;
  },
  async updateEmployee(id: number, data: Partial<Employee>): Promise<Employee> {
    const response = await api.put<ApiResponse<Employee>>(`/employees/${id}`, data);
    return response.data.data;
  },
  async getEmployeePerformance(id: number, params?: { preset?: string; startDate?: string; endDate?: string; granularity?: string }): Promise<EmployeePerformanceMetrics> {
    const response = await api.get<ApiResponse<EmployeePerformanceMetrics>>(`/employees/${id}/performance`, { params });
    return response.data.data;
  },
  async getEmployeeSales(id: number, params?: { page?: number; limit?: number; startDate?: string; endDate?: string; search?: string }): Promise<PaginatedData<Sale>> {
    const response = await api.get<ApiResponse<PaginatedData<Sale>>>(`/employees/${id}/sales`, { params });
    return response.data.data;
  },
  async getEmployeeSalaries(id: number): Promise<SalaryRecord[]> {
    const response = await api.get<ApiResponse<SalaryRecord[]>>(`/employees/${id}/salaries`);
    return response.data.data;
  },
};

export interface SalaryQueryParams {
  period?: string;
  startDate?: string;
  endDate?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedSalaries extends PaginatedData<SalaryRecord> {
  summary?: {
    totalDisbursed: number;
  };
}

export const salaryService = {
  async getSalaries(params?: SalaryQueryParams): Promise<PaginatedSalaries> {
    const response = await api.get<ApiResponse<any>>('/salaries', { params: params || {} });
    const data = response.data.data;
    if (data && typeof data === 'object' && Array.isArray(data.items) && data.pagination) {
      return data as PaginatedSalaries;
    }
    const items = Array.isArray(data) ? data : [];
    const totalDisbursed = items.reduce((sum: number, s: any) => sum + (Number(s.totalAmount) || 0), 0);
    return {
      items,
      pagination: {
        page: 1,
        limit: items.length || 25,
        total: items.length,
        totalPages: 1,
      },
      summary: {
        totalDisbursed,
      },
    };
  },
  async recordSalary(data: { employeeId: number; period: string; baseSalary: number; bonus1?: number; bonus2?: number; paymentDate: string }): Promise<SalaryRecord> {
    const response = await api.post<ApiResponse<SalaryRecord>>('/salaries', data);
    return response.data.data;
  },
  async updateSalary(id: number, data: { period?: string; baseSalary?: number; bonus1?: number; bonus2?: number; paymentDate?: string }): Promise<SalaryRecord> {
    const response = await api.put<ApiResponse<SalaryRecord>>(`/salaries/${id}`, data);
    return response.data.data;
  },
  async deleteSalary(id: number): Promise<{ id: number }> {
    const response = await api.delete<ApiResponse<{ id: number }>>(`/salaries/${id}`);
    return response.data.data;
  },
};

export const reportService = {
  async getDashboardMetrics(
    preset?: PeriodPreset,
    startDate?: string,
    endDate?: string
  ): Promise<DashboardMetrics> {
    const params: Record<string, string | number> = {};
    if (preset) params.preset = preset;
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    const response = await api.get<ApiResponse<DashboardMetrics>>('/reports/dashboard', { params });
    return response.data.data;
  },
  async getStockValuation(): Promise<StockValuationReport> {
    const response = await api.get<ApiResponse<StockValuationReport>>('/reports/stock-valuation');
    return response.data.data;
  },
  async getSalesReport(startDate?: string, endDate?: string): Promise<Sale[]> {
    const params: Record<string, string | number> = {};
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    const response = await api.get<ApiResponse<Sale[]>>('/reports/sales', { params });
    return response.data.data;
  },
  async getFinancialReport(
    periodOrRange?: string | { period?: string; startDate?: string; endDate?: string }
  ): Promise<FinancialReport> {
    const params: Record<string, string | number> = {};
    if (typeof periodOrRange === 'string') {
      if (periodOrRange) params.period = periodOrRange;
    } else if (periodOrRange) {
      if (periodOrRange.startDate) params.startDate = periodOrRange.startDate;
      if (periodOrRange.endDate) params.endDate = periodOrRange.endDate;
      if (periodOrRange.period) params.period = periodOrRange.period;
    }
    const response = await api.get<ApiResponse<FinancialReport>>('/reports/financial', { params });
    return response.data.data;
  },
};

export const auditService = {
  async getAuditLogs(params?: PaginationParams): Promise<PaginatedData<AuditLog>> {
    const response = await api.get<ApiResponse<any>>('/admin/audit-logs', { params: params || {} });
    const data = response.data.data;
    if (data && typeof data === 'object' && Array.isArray(data.items) && data.pagination) {
      return data as PaginatedData<AuditLog>;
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
  },
};

export const adminService = {
  async getUsers(): Promise<User[]> {
    const response = await api.get<ApiResponse<User[]>>('/admin/users');
    return response.data.data;
  },
  async createUser(data: { username: string; password: string; fullName: string; roleName: string }): Promise<User> {
    const response = await api.post<ApiResponse<User>>('/admin/users', data);
    return response.data.data;
  },
  async updateUser(id: number, data: { fullName?: string; roleName?: RoleType; active?: boolean; password?: string }): Promise<User> {
    const response = await api.put<ApiResponse<User>>(`/admin/users/${id}`, data);
    return response.data.data;
  },
  async deleteUser(id: number): Promise<{ id: number }> {
    const response = await api.delete<ApiResponse<{ id: number }>>(`/admin/users/${id}`);
    return response.data.data;
  },
};
