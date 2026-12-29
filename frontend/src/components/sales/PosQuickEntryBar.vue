<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue';
import type { Product, Stock, SellingPriceTier } from '../../types';
import { resolveTierPrice } from '../../stores/pos.store';
import { formatCurrency, formatNumber } from '../../utils/formatters';
import ProductThumbnail from '../common/ProductThumbnail.vue';

interface Props {
  products: Product[];
  stockList: Stock[];
  priceTier: SellingPriceTier;
  askQtyOnAdd: boolean;
  getOtherTabsQuantity: (productId: number) => number;
  getCurrentTabQuantity: (productId: number) => number;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'add-product', payload: { product: Product; quantity: number }): void;
  (e: 'change-tier', tier: SellingPriceTier): void;
  (e: 'toggle-ask-qty'): void;
  (e: 'zoom-product', product: Product): void;
}>();

const searchInputRef = ref<HTMLInputElement | null>(null);
const qtyInputRef = ref<HTMLInputElement | null>(null);
const colisInputRef = ref<HTMLInputElement | null>(null);
const resultsListRef = ref<HTMLElement | null>(null);

const searchQuery = ref('');
const entryQty = ref<number>(1);
const entryColis = ref<number | null>(null);
const highlightedIndex = ref<number>(0);
const isSearchFocused = ref<boolean>(false);
const pendingProduct = ref<Product | null>(null);

const priceTierOptions: { value: SellingPriceTier; label: string; short: string }[] = [
  { value: 'gros', label: 'Gros', short: 'G' },
  { value: 'detail', label: 'Détail', short: 'D' },
  { value: 'reparateur', label: 'Réparateur', short: 'R' },
];

const stockByProductId = computed(() => {
  const map = new Map<number, number>();
  for (const s of props.stockList) {
    map.set(s.productId, Number(s.physicalQuantity));
  }
  return map;
});

function getStockQty(productId: number): number {
  return stockByProductId.value.get(productId) ?? 0;
}

const filteredProducts = computed<Product[]>(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return [];

  const tokens = q.split(/\s+/).filter(Boolean);
  const matches: { product: Product; score: number }[] = [];

  for (const p of props.products) {
    const refLower = (p.reference || '').toLowerCase();
    const nameLower = (p.name || '').toLowerCase();
    const brandLower = (p.brand || '').toLowerCase();
    const catLower = (p.categoryName || '').toLowerCase();

    const allMatch = tokens.every(
      (token) =>
        refLower.includes(token) ||
        nameLower.includes(token) ||
        brandLower.includes(token) ||
        catLower.includes(token)
    );
    if (!allMatch) continue;

    // Prioritize exact ref, ref prefix, name prefix
    let score = 10;
    if (refLower === q) score = 0;
    else if (refLower.startsWith(q)) score = 1;
    else if (nameLower.startsWith(q)) score = 2;
    else if (refLower.includes(q)) score = 3;

    matches.push({ product: p, score });
  }

  matches.sort((a, b) => a.score - b.score || a.product.name.localeCompare(b.product.name));
  return matches.slice(0, 14).map((m) => m.product);
});

const showResultsPanel = computed(() => {
  return searchQuery.value.trim().length > 0 && !pendingProduct.value;
});

const highlightedProduct = computed<Product | null>(() => {
  if (!filteredProducts.value.length) return null;
  return filteredProducts.value[highlightedIndex.value] || filteredProducts.value[0] || null;
});

const activeBoxSize = computed<number>(() => {
  if (pendingProduct.value && (pendingProduct.value.boxSize || 0) > 0) {
    return pendingProduct.value.boxSize || 0;
  }
  const highlighted = filteredProducts.value[highlightedIndex.value];
  if (highlighted && (highlighted.boxSize || 0) > 0) {
    return highlighted.boxSize || 0;
  }
  return 0;
});

watch(filteredProducts, () => {
  highlightedIndex.value = 0;
});

function focusSearch() {
  nextTick(() => {
    searchInputRef.value?.focus();
  });
}

function resetEntryAndFocusSearch() {
  searchQuery.value = '';
  entryQty.value = 1;
  entryColis.value = null;
  pendingProduct.value = null;
  highlightedIndex.value = 0;
  focusSearch();
}

function commitProduct(product: Product, quantityOverride?: number) {
  const qty = Math.max(1, Math.floor(Number(quantityOverride ?? entryQty.value) || 1));
  emit('add-product', { product, quantity: qty });
  resetEntryAndFocusSearch();
}

function handlePickProduct(product: Product) {
  if (props.askQtyOnAdd) {
    pendingProduct.value = product;
    entryQty.value = 1;
    entryColis.value = null;
    nextTick(() => {
      qtyInputRef.value?.focus();
      qtyInputRef.value?.select();
    });
  } else {
    commitProduct(product, Math.max(1, Math.floor(Number(entryQty.value) || 1)));
  }
}

function handleSearchInput() {
  if (pendingProduct.value) {
    pendingProduct.value = null;
    entryColis.value = null;
  }
  highlightedIndex.value = 0;
}

function handleSearchKeyDown(event: KeyboardEvent) {
  const list = filteredProducts.value;

  if (event.key === 'Escape') {
    event.preventDefault();
    resetEntryAndFocusSearch();
    return;
  }

  if (!list.length) return;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    highlightedIndex.value = (highlightedIndex.value + 1) % list.length;
    scrollHighlightedIntoView();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    highlightedIndex.value = (highlightedIndex.value - 1 + list.length) % list.length;
    scrollHighlightedIntoView();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const target = list[highlightedIndex.value] || list[0];
    if (target) {
      handlePickProduct(target);
    }
  }
}

function handleColisInput() {
  const boxSize = activeBoxSize.value;
  if (boxSize > 0 && entryColis.value && entryColis.value > 0) {
    entryQty.value = Math.floor(entryColis.value) * boxSize;
  }
}

function handleQtyKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    resetEntryAndFocusSearch();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const target = pendingProduct.value || filteredProducts.value[highlightedIndex.value];
    if (target) {
      commitProduct(target, entryQty.value);
    } else {
      focusSearch();
    }
  }
}

function scrollHighlightedIntoView() {
  nextTick(() => {
    if (!resultsListRef.value) return;
    const row = resultsListRef.value.querySelector('.result-row.is-highlighted') as HTMLElement | null;
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
    }
  });
}

function getTierDisplayPrice(prod: Product): number {
  return resolveTierPrice(prod, props.priceTier).price;
}

defineExpose({
  focusSearch,
  resetEntryAndFocusSearch,
});
</script>

<template>
  <div class="pos-quick-entry">
    <!-- Top Fixed Entry Strip -->
    <div class="entry-strip">
      <!-- Search input -->
      <div class="entry-search-box" :class="{ 'has-pending': !!pendingProduct }">
        <svg class="search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          ref="searchInputRef"
          v-model="searchQuery"
          type="text"
          class="entry-search-input"
          placeholder="Taper nom ou référence produit... (↑↓ Entrée)"
          autocomplete="off"
          spellcheck="false"
          @focus="isSearchFocused = true"
          @blur="isSearchFocused = false"
          @input="handleSearchInput"
          @keydown="handleSearchKeyDown"
        />
        <button
          v-if="searchQuery || pendingProduct"
          type="button"
          class="search-clear-btn"
          tabindex="-1"
          title="Effacer (Esc)"
          @click="resetEntryAndFocusSearch"
        >
          &times;
        </button>
      </div>

      <!-- Quantity -->
      <div class="entry-num-field">
        <label class="mini-label" for="pos-entry-qty">Qté</label>
        <input
          id="pos-entry-qty"
          ref="qtyInputRef"
          v-model.number="entryQty"
          type="number"
          min="1"
          step="1"
          class="entry-num-input font-mono"
          :class="{ 'is-pending-focus': !!pendingProduct }"
          @keydown="handleQtyKeyDown"
        />
      </div>

      <!-- Colis (Boxes) -->
      <div
        class="entry-num-field colis-field"
        :title="activeBoxSize > 0 ? `Colisage : ${activeBoxSize} u./colis (auto-calcule Qté)` : 'Colisage non défini sur ce produit'"
      >
        <label class="mini-label" for="pos-entry-colis">
          Colis<span v-if="activeBoxSize > 0" class="box-hint">×{{ activeBoxSize }}</span>
        </label>
        <input
          id="pos-entry-colis"
          ref="colisInputRef"
          v-model.number="entryColis"
          type="number"
          min="1"
          step="1"
          placeholder="—"
          :disabled="activeBoxSize <= 0"
          class="entry-num-input font-mono"
          @input="handleColisInput"
          @keydown="handleQtyKeyDown"
        />
      </div>

      <!-- Price Tier Segmented Switch -->
      <div class="tier-group" role="group" aria-label="Tarif de vente">
        <button
          v-for="opt in priceTierOptions"
          :key="opt.value"
          type="button"
          class="tier-btn"
          :class="{ active: priceTier === opt.value }"
          @click="emit('change-tier', opt.value)"
        >
          {{ opt.label }}
        </button>
      </div>

      <!-- EasyCom-style F2 Quantity Mode Toggle -->
      <button
        type="button"
        class="ask-qty-toggle"
        :class="{ active: askQtyOnAdd }"
        title="Activé : Entrée sélectionne le produit puis saute sur Qté. Désactivé : Entrée ajoute directement +1 unité. (F2)"
        @click="emit('toggle-ask-qty')"
      >
        <span class="check-box">{{ askQtyOnAdd ? '✓' : '' }}</span>
        <span>Qté &gt; 1</span>
        <kbd class="kbd-mini">F2</kbd>
      </button>
    </div>

    <!-- Pending Product Banner (when F2 mode is ON and waiting for Qty + Enter) -->
    <div v-if="pendingProduct" class="pending-banner">
      <div class="pending-info">
        <span class="pending-tag">Saisir quantité</span>
        <strong class="pending-name">[{{ pendingProduct.reference }}] {{ pendingProduct.name }}</strong>
        <span class="pending-price font-mono">{{ formatCurrency(getTierDisplayPrice(pendingProduct)) }}</span>
        <span v-if="activeBoxSize > 0" class="pending-box-note">({{ activeBoxSize }} u./colis)</span>
      </div>
      <div class="pending-actions">
        <button type="button" class="pending-confirm-btn" @click="commitProduct(pendingProduct, entryQty)">
          Ajouter (Entrée)
        </button>
        <button type="button" class="pending-cancel-btn" @click="resetEntryAndFocusSearch">
          Annuler (Esc)
        </button>
      </div>
    </div>

    <!-- Live Search Results Table + Synced Large Preview (appears while typing) -->
    <div v-if="showResultsPanel" class="live-results-panel">
      <div v-if="filteredProducts.length === 0" class="results-empty">
        Aucun produit trouvé pour « {{ searchQuery }} »
      </div>
      <div v-else class="live-results-split">
        <div ref="resultsListRef" class="live-results-table-wrap">
          <table class="results-table">
            <thead>
              <tr>
                <th class="r-col-thumb"></th>
                <th class="r-col-name">Désignation</th>
                <th class="r-col-ref">Référence</th>
                <th class="r-col-stock">Stock</th>
                <th class="r-col-price">Prix ({{ priceTier === 'detail' ? 'Détail' : priceTier === 'reparateur' ? 'Rép.' : 'Gros' }})</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(prod, idx) in filteredProducts"
                :key="prod.id"
                :class="['result-row', { 'is-highlighted': idx === highlightedIndex }]"
                @mouseenter="highlightedIndex = idx"
                @mousedown.prevent="handlePickProduct(prod)"
              >
                <td class="r-col-thumb" @mousedown.stop.prevent @click.stop.prevent>
                  <ProductThumbnail
                    :product-id="prod.id"
                    :has-image="prod.hasImage"
                    :image-updated-at="prod.imageUpdatedAt"
                    :alt="prod.name"
                    :size="36"
                    clickable
                    eager
                    @zoom="emit('zoom-product', prod)"
                  />
                </td>
                <td class="r-col-name">
                  <span class="res-name">{{ prod.name }}</span>
                  <span v-if="prod.brand" class="res-brand">({{ prod.brand }})</span>
                  <span v-if="prod.boxSize && prod.boxSize > 0" class="res-box-pill">{{ prod.boxSize }}/colis</span>
                  <span v-if="getCurrentTabQuantity(prod.id) > 0" class="res-incart-pill">
                    Dans ce ticket: {{ getCurrentTabQuantity(prod.id) }}
                  </span>
                </td>
                <td class="r-col-ref font-mono">{{ prod.reference }}</td>
                <td class="r-col-stock font-mono">
                  <span
                    :class="[
                      'stock-pill',
                      getStockQty(prod.id) <= 0 ? 'is-deficit' : getStockQty(prod.id) <= (prod.minStockAlert ?? 1) ? 'is-low' : 'is-ok',
                    ]"
                  >
                    {{ formatNumber(getStockQty(prod.id)) }} u.
                  </span>
                  <span v-if="getOtherTabsQuantity(prod.id) > 0" class="other-tabs-hint" title="Quantité déjà dans d'autres tickets ouverts">
                    ({{ getOtherTabsQuantity(prod.id) }} autres)
                  </span>
                </td>
                <td class="r-col-price font-mono font-bold">
                  {{ formatCurrency(getTierDisplayPrice(prod)) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Large Preview Panel (synced to both mouse hover and ↑/↓ arrow highlight) -->
        <aside v-if="highlightedProduct" class="live-preview-pane" @mousedown.stop.prevent>
          <ProductThumbnail
            :product-id="highlightedProduct.id"
            :has-image="highlightedProduct.hasImage"
            :image-updated-at="highlightedProduct.imageUpdatedAt"
            :alt="highlightedProduct.name"
            :size="144"
            clickable
            eager
            @zoom="emit('zoom-product', highlightedProduct)"
          />
          <div class="preview-caption">
            <div class="preview-name" :title="highlightedProduct.name">{{ highlightedProduct.name }}</div>
            <div class="preview-ref font-mono">{{ highlightedProduct.reference }}</div>
            <div v-if="!highlightedProduct.hasImage" class="preview-no-photo">Aucune photo</div>
          </div>
        </aside>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pos-quick-entry {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}

.entry-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
}

.entry-search-box {
  flex: 1;
  min-width: 180px;
  display: flex;
  align-items: center;
  gap: 7px;
  height: 38px;
  padding: 0 10px;
  background-color: var(--color-bg);
  border: 1.5px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.entry-search-box:focus-within {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px rgba(23, 23, 23, 0.08);
}

.entry-search-box.has-pending {
  border-color: var(--color-info);
  background-color: var(--color-info-bg);
}

.search-icon {
  color: var(--color-text-secondary);
  flex-shrink: 0;
}

.entry-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--color-text-primary);
}

.entry-search-input::placeholder {
  color: var(--color-text-secondary);
  font-weight: 400;
}

.search-clear-btn {
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
}

.search-clear-btn:hover {
  color: var(--color-text-primary);
}

.entry-num-field {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 38px;
  padding: 0 8px;
  background-color: var(--color-bg-subtle);
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  flex-shrink: 0;
}

.mini-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-secondary);
  white-space: nowrap;
}

.box-hint {
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--color-info);
  margin-left: 2px;
}

.entry-num-input {
  width: 52px;
  height: 26px;
  border: 1px solid var(--color-border);
  border-radius: 5px;
  padding: 0 6px;
  font-size: 13px;
  font-weight: 700;
  text-align: center;
  background-color: var(--color-bg);
  color: var(--color-text-primary);
  outline: none;
}

.entry-num-input:focus,
.entry-num-input.is-pending-focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px rgba(23, 23, 23, 0.14);
}

.entry-num-input:disabled {
  background-color: var(--color-surface);
  color: var(--color-text-tertiary);
  cursor: not-allowed;
}

.tier-group {
  display: inline-flex;
  align-items: center;
  height: 38px;
  padding: 3px;
  background-color: var(--color-surface);
  border-radius: var(--radius-sm);
  gap: 2px;
  flex-shrink: 0;
}

.tier-btn {
  height: 30px;
  padding: 0 9px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}

.tier-btn:hover {
  color: var(--color-text-primary);
}

.tier-btn.active {
  background-color: var(--color-primary);
  color: var(--color-text-inverse);
}

.ask-qty-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 38px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border-dark);
  background-color: var(--color-bg-subtle);
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: all var(--transition-fast);
}

.ask-qty-toggle.active {
  background-color: var(--color-info-bg);
  border-color: var(--color-info-border);
  color: var(--color-info);
}

.check-box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  border: 1.5px solid currentColor;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
}

.kbd-mini {
  font-family: var(--font-mono);
  font-size: 10px;
  padding: 1px 4px;
  border-radius: 4px;
  border: 1px solid currentColor;
  opacity: 0.75;
}

.pending-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 10px;
  background-color: var(--color-info-bg);
  border: 1px solid var(--color-info-border);
  border-radius: var(--radius-sm);
  font-size: 12.5px;
}

.pending-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.pending-tag {
  background-color: var(--color-info);
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 4px;
  text-transform: uppercase;
}

.pending-name {
  color: var(--color-text-primary);
}

.pending-price {
  color: var(--color-success);
  font-weight: 700;
}

.pending-box-note {
  color: var(--color-text-secondary);
  font-size: 11.5px;
}

.pending-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.pending-confirm-btn {
  height: 26px;
  padding: 0 10px;
  border-radius: 5px;
  border: none;
  background-color: var(--color-primary);
  color: #ffffff;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.pending-cancel-btn {
  height: 26px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--color-border-dark);
  background-color: var(--color-bg);
  color: var(--color-text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}

.live-results-panel {
  border: 1.5px solid var(--color-primary);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
}

.live-results-split {
  display: flex;
  align-items: stretch;
  max-height: 230px;
}

.live-results-table-wrap {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
}

.live-preview-pane {
  width: 172px;
  flex-shrink: 0;
  border-left: 1px solid var(--color-border);
  background-color: var(--color-bg-subtle);
  padding: 10px 10px 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
}

.preview-caption {
  width: 100%;
  text-align: center;
  min-width: 0;
}

.preview-name {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-ref {
  font-size: 10.5px;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-no-photo {
  font-size: 10px;
  color: var(--color-text-tertiary);
  margin-top: 2px;
}

.r-col-thumb {
  width: 48px;
  padding-right: 2px !important;
}

.results-empty {
  padding: 14px;
  text-align: center;
  font-size: 12.5px;
  color: var(--color-text-secondary);
}

.results-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.results-table thead th {
  position: sticky;
  top: 0;
  background-color: var(--color-bg-subtle);
  border-bottom: 1px solid var(--color-border);
  padding: 5px 8px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--color-text-secondary);
  text-align: left;
}

.results-table tbody td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--color-border-subtle);
  vertical-align: middle;
}

.result-row {
  cursor: pointer;
  transition: background-color 80ms ease;
}

.result-row.is-highlighted {
  background-color: #eef4ff;
}

.r-col-ref {
  width: 130px;
  color: var(--color-text-secondary);
  font-size: 11.5px;
}

.r-col-stock {
  width: 125px;
  white-space: nowrap;
}

.r-col-price {
  width: 115px;
  text-align: right;
  white-space: nowrap;
}

.results-table thead th.r-col-price {
  text-align: right;
}

.res-name {
  font-weight: 600;
  color: var(--color-text-primary);
}

.res-brand {
  margin-left: 5px;
  font-size: 11.5px;
  color: var(--color-text-secondary);
}

.res-box-pill {
  margin-left: 6px;
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 4px;
  background-color: var(--color-surface);
  color: var(--color-text-secondary);
  font-family: var(--font-mono);
}

.res-incart-pill {
  margin-left: 6px;
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background-color: var(--color-info-bg);
  color: var(--color-info);
  border: 1px solid var(--color-info-border);
}

.stock-pill {
  font-size: 11.5px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
}

.stock-pill.is-ok {
  background-color: var(--color-success-bg);
  color: var(--color-success);
}

.stock-pill.is-low {
  background-color: var(--color-warning-bg);
  color: var(--color-warning);
}

.stock-pill.is-deficit {
  background-color: var(--color-danger-bg);
  color: var(--color-danger);
}

.other-tabs-hint {
  margin-left: 4px;
  font-size: 10.5px;
  color: var(--color-warning);
}

.font-mono {
  font-family: var(--font-mono);
}

.font-bold {
  font-weight: 700;
}

@media (max-width: 1200px) {
  .entry-strip {
    flex-wrap: wrap;
  }
}
</style>
