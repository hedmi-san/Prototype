import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import type { Stock } from '../types';

export interface StockSelectionSnapshot {
  stockId: number;
  productId: number;
  reference: string;
  name: string;
  brand: string;
  purchasePrice: number;
  salePrice: number;
}

const STORAGE_KEY = 'stock-selection-v1';

function loadFromSession(): Record<number, StockSelectionSnapshot> {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<number, StockSelectionSnapshot> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const stockId = Number(k);
      const item = v as any;
      if (!isNaN(stockId) && stockId > 0 && item && Number(item.productId) > 0) {
        result[stockId] = {
          stockId,
          productId: Number(item.productId),
          reference: String(item.reference || ''),
          name: String(item.name || ''),
          brand: String(item.brand || ''),
          purchasePrice: Number(item.purchasePrice || 0),
          salePrice: Number(item.salePrice || 0),
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function saveToSession(items: Record<number, StockSelectionSnapshot>) {
  try {
    if (Object.keys(items).length === 0) {
      sessionStorage.removeItem(STORAGE_KEY);
    } else {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

function toSnapshot(stock: Stock): StockSelectionSnapshot {
  return {
    stockId: stock.id,
    productId: stock.productId,
    reference: stock.productReference || '',
    name: stock.productName || '',
    brand: stock.productBrand || '',
    purchasePrice: Number(stock.productPurchasePrice || 0),
    salePrice: Number(stock.productSalePrice || 0),
  };
}

export const useStockSelectionStore = defineStore('stockSelection', () => {
  const items = ref<Record<number, StockSelectionSnapshot>>(loadFromSession());

  const count = computed(() => Object.keys(items.value).length);
  const ids = computed<number[]>(() => Object.keys(items.value).map(Number));
  const products = computed<StockSelectionSnapshot[]>(() => Object.values(items.value));

  function has(stockId: number): boolean {
    return Boolean(items.value[stockId]);
  }

  function toggle(stock: Stock) {
    const next = { ...items.value };
    if (next[stock.id]) {
      delete next[stock.id];
    } else {
      next[stock.id] = toSnapshot(stock);
    }
    items.value = next;
    saveToSession(next);
  }

  function selectMany(stocks: Stock[]) {
    if (!stocks.length) return;
    const next = { ...items.value };
    for (const s of stocks) {
      next[s.id] = toSnapshot(s);
    }
    items.value = next;
    saveToSession(next);
  }

  function deselectMany(stockIds: number[]) {
    if (!stockIds.length) return;
    const next = { ...items.value };
    for (const id of stockIds) {
      delete next[id];
    }
    items.value = next;
    saveToSession(next);
  }

  function clear() {
    items.value = {};
    saveToSession({});
  }

  return {
    items,
    count,
    ids,
    products,
    has,
    toggle,
    selectMany,
    deselectMany,
    clear,
  };
});
