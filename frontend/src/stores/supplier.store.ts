import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Supplier, SupplierKPIs } from '../types';
import { supplierService, type SupplierQueryParams } from '../services/supplier.service';

export const useSupplierStore = defineStore('supplier', () => {
  const suppliers = ref<Supplier[]>([]);
  const kpis = ref<SupplierKPIs>({
    totalSuppliers: 0,
    totalCreditors: 0,
    totalDebt: 0,
    totalAdvance: 0,
  });
  const loading = ref(false);
  const lastFetched = ref<number | null>(null);

  const CACHE_TTL = 3 * 60 * 1000;

  async function fetchSuppliers(params?: SupplierQueryParams, force = false) {
    const isCacheValid = lastFetched.value && (Date.now() - lastFetched.value < CACHE_TTL);
    if (!force && suppliers.value.length > 0 && isCacheValid && !params?.search && !params?.balanceFilter) {
      return suppliers.value;
    }

    loading.value = true;
    try {
      const res = await supplierService.getSuppliers(params || { limit: 500, activeOnly: true });
      suppliers.value = res.items;
      if (res.kpis) {
        kpis.value = res.kpis;
      }
      lastFetched.value = Date.now();
      return suppliers.value;
    } finally {
      loading.value = false;
    }
  }

  async function fetchKpis() {
    try {
      const res = await supplierService.getSupplierKpis();
      kpis.value = res;
      return res;
    } catch (err) {
      console.error('Failed to fetch supplier KPIs', err);
    }
  }

  function getSupplierById(id: number): Supplier | undefined {
    return suppliers.value.find((s) => s.id === id);
  }

  return {
    suppliers,
    kpis,
    loading,
    lastFetched,
    fetchSuppliers,
    fetchKpis,
    getSupplierById,
  };
});
