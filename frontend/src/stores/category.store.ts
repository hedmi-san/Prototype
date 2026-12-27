import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { Category } from '../types';
import { categoryService } from '../services/catalog.service';

export const useCategoryStore = defineStore('category', () => {
  const categories = ref<Category[]>([]);
  const loading = ref(false);
  const loaded = ref(false);

  async function fetchCategories(force = false): Promise<Category[]> {
    if (!force && loaded.value && categories.value.length > 0) {
      return categories.value;
    }

    loading.value = true;
    try {
      categories.value = await categoryService.getCategories();
      loaded.value = true;
      return categories.value;
    } finally {
      loading.value = false;
    }
  }

  async function createCategory(data: { name: string; description?: string }): Promise<Category> {
    const created = await categoryService.createCategory(data);
    await fetchCategories(true);
    return created;
  }

  async function updateCategory(id: number, data: { name: string; description?: string }): Promise<Category> {
    const updated = await categoryService.updateCategory(id, data);
    await fetchCategories(true);
    return updated;
  }

  async function deleteCategory(id: number): Promise<{ id: number; name: string; unassignedProductsCount: number }> {
    const res = await categoryService.deleteCategory(id);
    await fetchCategories(true);
    return res;
  }

  function getCategoryById(id: number | null | undefined): Category | undefined {
    if (!id) return undefined;
    return categories.value.find((c) => c.id === id);
  }

  return {
    categories,
    loading,
    loaded,
    fetchCategories,
    createCategory,
    updateCategory,
    deleteCategory,
    getCategoryById,
  };
});
