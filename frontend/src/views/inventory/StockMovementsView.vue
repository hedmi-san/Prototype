<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { inventoryService } from '../../services/operations.service';
import type { StockMovement } from '../../types';
import type { ComputedPeriodRange } from '../../utils/periodNavigator';
import { formatDateTime, formatNumber, formatMovementType } from '../../utils/formatters';
import AppTable from '../../components/common/AppTable.vue';
import AppBadge from '../../components/common/AppBadge.vue';
import AppPeriodNavigator from '../../components/common/AppPeriodNavigator.vue';
import AppPagination from '../../components/common/AppPagination.vue';

const movements = ref<StockMovement[]>([]);
const loading = ref(true);
const searchQuery = ref('');
const typeFilter = ref('');

// Period & Pagination state
const activeRange = ref<ComputedPeriodRange | null>(null);
const page = ref(1);
const limit = ref(25);
const total = ref(0);
const totalPages = ref(1);

onMounted(async () => {
  if (!activeRange.value) {
    await fetchMovements();
  }
});

watch(typeFilter, async () => {
  page.value = 1;
  await fetchMovements();
});

let searchTimeout: any = null;
function onSearchInput() {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(async () => {
    page.value = 1;
    await fetchMovements();
  }, 300);
}

async function onPeriodChange(range: ComputedPeriodRange) {
  activeRange.value = range;
  page.value = 1;
  await fetchMovements();
}

function onPageChange(payload: { page: number; limit: number }) {
  page.value = payload.page;
  limit.value = payload.limit;
  fetchMovements();
}

async function fetchMovements() {
  loading.value = true;
  try {
    const res = await inventoryService.getMovements({
      startDate: activeRange.value?.startDate,
      endDate: activeRange.value?.endDate,
      type: typeFilter.value || undefined,
      search: searchQuery.value.trim() || undefined,
      page: page.value,
      limit: limit.value,
    });
    movements.value = res.items;
    total.value = res.pagination.total;
    totalPages.value = res.pagination.totalPages;
    page.value = res.pagination.page;
  } catch (err) {
    console.error('Failed to load movements', err);
  } finally {
    loading.value = false;
  }
}

function getBadgeVariant(type?: string): 'neutral' | 'success' | 'danger' | 'warning' | 'info' {
  switch (type) {
    case 'INITIAL_STOCK': return 'info';
    case 'SALE': return 'danger';
    case 'SALE_EDIT': return 'warning';
    case 'SALE_CANCEL': return 'danger';
    case 'PURCHASE': return 'success';
    case 'PURCHASE_EDIT': return 'warning';
    case 'PURCHASE_CANCEL': return 'danger';
    case 'ADJUSTMENT': return 'neutral';
    default: return 'neutral';
  }
}
</script>

<template>
  <div class="movements-view">
    <div class="page-header">
      <div>
        <h1 class="page-title">Grand Livre des Mouvements de Stock</h1>
        <p class="text-muted">Journal d'audit exhaustif des entrées, sorties et ajustements de stock</p>
      </div>
      <div class="header-actions">
        <button class="refresh-btn" @click="fetchMovements">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
          Actualiser
        </button>
      </div>
    </div>

    <!-- Reusable Period Navigator -->
    <AppPeriodNavigator
      initial-granularity="month"
      @change="onPeriodChange"
    />

    <!-- Filter Bar -->
    <div class="filter-bar">
      <div class="search-box">
        <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Rechercher par produit, référence, motif..."
          class="search-input"
          @input="onSearchInput"
        />
      </div>

      <div class="type-filter">
        <select v-model="typeFilter" class="filter-select">
          <option value="">Tous les types de mouvement</option>
          <option value="INITIAL_STOCK">Stock initial</option>
          <option value="PURCHASE">Entrée Achat</option>
          <option value="PURCHASE_EDIT">Modif. Achat</option>
          <option value="PURCHASE_CANCEL">Annulation Achat</option>
          <option value="SALE">Sortie Vente</option>
          <option value="SALE_EDIT">Modif. Vente</option>
          <option value="SALE_CANCEL">Annulation Vente</option>
          <option value="ADJUSTMENT">Ajustement inventaire</option>
        </select>
      </div>

      <div class="count-badge text-muted font-mono">
        {{ total }} {{ total > 1 ? 'mouvements trouvés' : 'mouvement trouvé' }}
      </div>
    </div>

    <!-- Table -->
    <AppTable :loading="loading" :empty="!movements.length" empty-text="Aucun mouvement de stock trouvé pour cette période" :columns-count="6">
      <template #header>
        <th>Date & Heure</th>
        <th>Produit</th>
        <th>Type</th>
        <th>Quantité Delta</th>
        <th>Motif / Référence</th>
        <th>Enregistré par</th>
      </template>
      <template #body>
        <tr v-for="m in movements" :key="m.id">
          <td class="font-mono text-caption">{{ formatDateTime(m.createdAt) }}</td>
          <td>
            <strong>{{ m.productName }}</strong>
            <span class="text-caption font-mono" style="display: block;">{{ m.productReference }}</span>
          </td>
          <td>
            <AppBadge :variant="getBadgeVariant(m.movementType || m.type)" size="sm">
              {{ formatMovementType(m.movementType || m.type) }}
            </AppBadge>
          </td>
          <td :class="['font-mono', 'font-bold', (m.quantityChange ?? m.quantity ?? 0) > 0 ? 'text-success' : 'text-danger']">
            {{ (m.quantityChange ?? m.quantity ?? 0) > 0 ? '+' : '' }}{{ formatNumber(m.quantityChange ?? m.quantity ?? 0) }}
          </td>
          <td>
            <div class="reason-cell">
              <span class="reason-text">{{ m.reason || m.notes || m.reference || '—' }}</span>
              <span v-if="m.reference && m.reference !== m.reason && m.reference !== m.notes" class="text-caption text-muted">
                Réf : {{ m.reference }}
              </span>
              <span v-else-if="m.referenceType" class="text-caption text-muted">
                Réf : {{ m.referenceType }} #{{ m.referenceId || '' }}
              </span>
            </div>
          </td>
          <td>
            <span class="text-caption">{{ m.createdByName || 'Système' }}</span>
          </td>
        </tr>
      </template>
    </AppTable>

    <!-- Pagination -->
    <AppPagination
      v-model:page="page"
      v-model:limit="limit"
      :total="total"
      :total-pages="totalPages"
      :loading="loading"
      @change="onPageChange"
    />
  </div>
</template>

<style scoped>
.movements-view {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.filter-bar {
  display: flex;
  align-items: center;
  gap: 16px;
}

.search-box {
  position: relative;
  flex: 1;
  max-width: 480px;
}

.search-icon {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-text-secondary);
}

.search-input, .filter-select {
  height: 36px;
  padding: 0 12px;
  background-color: var(--color-bg);
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  font-size: 13px;
  color: var(--color-text-primary);
  outline: none;
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.search-input {
  width: 100%;
  padding-left: 36px;
}

.search-input:focus, .filter-select:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-primary);
}

.font-bold {
  font-weight: 600;
}

.text-success {
  color: var(--color-success);
}

.text-danger {
  color: var(--color-danger);
}

.reason-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.refresh-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  background-color: #ffffff;
  border: 1px solid var(--color-border-dark);
  padding: 0 14px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  color: #1f2937;
  transition: background-color var(--transition-fast), border-color var(--transition-fast);
}

.refresh-btn:hover {
  background-color: var(--color-surface);
  border-color: var(--color-border-hover);
  color: #111827;
}
</style>
