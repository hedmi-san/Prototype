<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { Purchase, PurchaseStatus, PurchaseStatusCounts } from '../../types';
import type { ComputedPeriodRange } from '../../utils/periodNavigator';
import { purchaseService } from '../../services/purchase.service';
import { useAuthStore } from '../../stores/auth.store';
import { formatCurrency, formatDateTime, formatNumber } from '../../utils/formatters';
import AppButton from '../../components/common/AppButton.vue';
import AppModal from '../../components/common/AppModal.vue';
import AppPagination from '../../components/common/AppPagination.vue';
import AppPeriodNavigator from '../../components/common/AppPeriodNavigator.vue';
import ConfirmDialog from '../../components/common/ConfirmDialog.vue';
import PurchaseEditModal from '../../components/purchases/PurchaseEditModal.vue';
import PurchaseOrderDocument from '../../components/purchases/PurchaseOrderDocument.vue';
import ReceptionSlipDocument from '../../components/purchases/ReceptionSlipDocument.vue';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const purchases = ref<Purchase[]>([]);
const loading = ref(true);
const exporting = ref(false);
const errorBanner = ref('');

function parseStatusFromQuery(val: unknown): '' | PurchaseStatus {
  const qStatus = String(val || '').toUpperCase();
  if (qStatus === 'PENDING' || qStatus === 'CONFIRMED' || qStatus === 'COMPLETED' || qStatus === 'CANCELLED') {
    return qStatus;
  }
  return '';
}

const searchQuery = ref(typeof route.query.search === 'string' ? route.query.search : '');
const statusFilter = ref<'' | PurchaseStatus>(parseStatusFromQuery(route.query.status));
const paymentStatusFilter = ref('');
const activeRange = ref<ComputedPeriodRange | null>(null);
const hasInitialFetched = ref(false);
const page = ref(1);
const limit = ref(25);
const total = ref(0);
const totalPages = ref(1);

const statusCounts = ref<PurchaseStatusCounts>({
  all: 0,
  PENDING: 0,
  CONFIRMED: 0,
  COMPLETED: 0,
  CANCELLED: 0,
});

// Modals
const selectedPurchase = ref<Purchase | null>(null);
const showDetailModal = ref(false);
const showEditModal = ref(false);
const showPurchaseOrderDoc = ref(false);
const showReceptionSlipDoc = ref(false);
const showConfirmOrderDialog = ref(false);
const showCancelConfirm = ref(false);
const showDeleteConfirm = ref(false);
const actionLoading = ref(false);

// Per-row Overflow Menu state (teleported to body so table overflow never clips it)
const openRowMenuPurchase = ref<Purchase | null>(null);
const rowMenuStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' });
const exportingRowId = ref<number | null>(null);

function closeRowMenu() {
  openRowMenuPurchase.value = null;
}

function toggleRowMenu(pur: Purchase, event: MouseEvent) {
  if (openRowMenuPurchase.value?.id === pur.id) {
    closeRowMenu();
    return;
  }
  const btn = event.currentTarget as HTMLElement | null;
  if (btn) {
    const rect = btn.getBoundingClientRect();
    const menuWidth = 220;
    const estimatedHeight = pur.status === 'CANCELLED' ? 110 : 210;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow < estimatedHeight ? Math.max(8, rect.top - estimatedHeight - 4) : rect.bottom + 6;
    rowMenuStyle.value = { top: `${top}px`, left: `${left}px` };
  }
  openRowMenuPurchase.value = pur;
}

function onGlobalClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (!target?.closest('.row-more-btn') && !target?.closest('.row-actions-popover')) {
    closeRowMenu();
  }
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closeRowMenu();
  }
}

async function handleExportRowCsv(pur: Purchase) {
  closeRowMenu();
  exportingRowId.value = pur.id;
  errorBanner.value = '';
  try {
    await purchaseService.exportPurchaseCsv(pur.id, pur.purchaseNumber);
  } catch (err: any) {
    errorBanner.value = err.response?.data?.message || err.message || "Erreur lors de l'exportation CSV du bon d'achat";
  } finally {
    exportingRowId.value = null;
  }
}

function handleExportRowPdf(pur: Purchase) {
  closeRowMenu();
  openPrintOrder(pur);
}

const canCancelOrDelete = computed(() => authStore.role === 'ADMIN' || authStore.role === 'MANAGER');
const showPaymentFilter = computed(() => statusFilter.value === '' || statusFilter.value === 'COMPLETED');
const isPreReceptionTab = computed(() => statusFilter.value === 'PENDING' || statusFilter.value === 'CONFIRMED');

function isPreReception(pur: Purchase | null | undefined): boolean {
  return Boolean(pur && (pur.status === 'PENDING' || pur.status === 'CONFIRMED'));
}

function formatAmountCell(amount: number | null | undefined): string {
  return formatNumber(amount ?? 0, 2);
}

let searchTimeout: any = null;

onMounted(() => {
  document.addEventListener('click', onGlobalClick);
  document.addEventListener('keydown', onGlobalKeydown);
  window.addEventListener('scroll', closeRowMenu, true);
  window.addEventListener('resize', closeRowMenu);
  if (!hasInitialFetched.value) {
    hasInitialFetched.value = true;
    fetchPurchases();
  }
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onGlobalClick);
  document.removeEventListener('keydown', onGlobalKeydown);
  window.removeEventListener('scroll', closeRowMenu, true);
  window.removeEventListener('resize', closeRowMenu);
});

watch(statusFilter, (newStatus) => {
  if (newStatus === 'PENDING' || newStatus === 'CONFIRMED' || newStatus === 'CANCELLED') {
    paymentStatusFilter.value = '';
  }
  page.value = 1;
  fetchPurchases();
});

watch(paymentStatusFilter, () => {
  page.value = 1;
  fetchPurchases();
});

watch(
  () => [route.query.status, route.query.search],
  ([newStatus, newSearch]) => {
    const parsedStatus = parseStatusFromQuery(newStatus);
    const parsedSearch = typeof newSearch === 'string' ? newSearch : '';
    const statusChanged = statusFilter.value !== parsedStatus;
    const searchChanged = searchQuery.value !== parsedSearch;
    if (statusChanged) {
      statusFilter.value = parsedStatus;
    }
    if (searchChanged) {
      searchQuery.value = parsedSearch;
      if (!statusChanged) {
        page.value = 1;
        fetchPurchases();
      }
    }
  }
);

function onSearchInput() {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(() => {
    page.value = 1;
    fetchPurchases();
  }, 300);
}

function onPeriodChange(range: ComputedPeriodRange) {
  activeRange.value = range;
  if (isPreReceptionTab.value && hasInitialFetched.value) {
    return;
  }
  hasInitialFetched.value = true;
  page.value = 1;
  fetchPurchases();
}

function onPageChange(payload: { page: number; limit: number }) {
  page.value = payload.page;
  limit.value = payload.limit;
  fetchPurchases();
}

async function fetchPurchases() {
  loading.value = true;
  errorBanner.value = '';
  try {
    const res = await purchaseService.getPurchases({
      startDate: activeRange.value?.startDate,
      endDate: activeRange.value?.endDate,
      includeOpenOrders: activeRange.value?.isCurrentPeriod ? true : undefined,
      status: statusFilter.value || undefined,
      paymentStatus: showPaymentFilter.value ? (paymentStatusFilter.value || undefined) : undefined,
      search: searchQuery.value.trim() || undefined,
      page: page.value,
      limit: limit.value,
    });
    purchases.value = res.items;
    total.value = res.pagination.total;
    totalPages.value = res.pagination.totalPages;
    page.value = res.pagination.page;
    if (res.counts) {
      statusCounts.value = res.counts;
    }
  } catch (err: any) {
    errorBanner.value = err.response?.data?.message || err.message || 'Erreur de chargement des achats';
  } finally {
    loading.value = false;
  }
}

async function handleExportCsv() {
  exporting.value = true;
  try {
    await purchaseService.exportPurchasesCsv({
      startDate: activeRange.value?.startDate,
      endDate: activeRange.value?.endDate,
      includeOpenOrders: activeRange.value?.isCurrentPeriod ? true : undefined,
      status: statusFilter.value || undefined,
      paymentStatus: showPaymentFilter.value ? (paymentStatusFilter.value || undefined) : undefined,
      search: searchQuery.value.trim() || undefined,
    });
  } finally {
    exporting.value = false;
  }
}

function openDetail(pur: Purchase) {
  closeRowMenu();
  selectedPurchase.value = pur;
  showDetailModal.value = true;
}

function openEdit(pur: Purchase) {
  closeRowMenu();
  selectedPurchase.value = pur;
  showEditModal.value = true;
}

function openPrintOrder(pur: Purchase) {
  closeRowMenu();
  selectedPurchase.value = pur;
  showPurchaseOrderDoc.value = true;
}

function openPrintReception(pur: Purchase) {
  closeRowMenu();
  selectedPurchase.value = pur;
  showReceptionSlipDoc.value = true;
}

function requestConfirmOrder(pur: Purchase) {
  closeRowMenu();
  selectedPurchase.value = pur;
  showConfirmOrderDialog.value = true;
}

async function confirmOrderAction() {
  if (!selectedPurchase.value) return;
  actionLoading.value = true;
  errorBanner.value = '';
  try {
    await purchaseService.confirmOrder(selectedPurchase.value.id);
    showConfirmOrderDialog.value = false;
    await fetchPurchases();
  } catch (err: any) {
    showConfirmOrderDialog.value = false;
    errorBanner.value = err.response?.data?.message || err.message || "Erreur lors de la confirmation du bon d'achat";
  } finally {
    actionLoading.value = false;
  }
}

function requestCancel(pur: Purchase) {
  closeRowMenu();
  selectedPurchase.value = pur;
  showCancelConfirm.value = true;
}

const cancelConfirmMessage = computed(() => {
  if (!selectedPurchase.value) return '';
  if (isPreReception(selectedPurchase.value)) {
    return `Confirmez-vous l'annulation de la commande ${selectedPurchase.value.purchaseNumber} ? Aucun mouvement de stock ni écriture comptable n'a encore été généré.`;
  }
  return `Confirmez-vous l'annulation de l'achat ${selectedPurchase.value.purchaseNumber} ? Le stock réceptionné sera déduit (bloqué si déjà vendu) et le compte fournisseur sera contre-passé.`;
});

function requestDelete(pur: Purchase) {
  closeRowMenu();
  selectedPurchase.value = pur;
  showDeleteConfirm.value = true;
}

async function confirmCancel() {
  if (!selectedPurchase.value) return;
  actionLoading.value = true;
  errorBanner.value = '';
  try {
    await purchaseService.cancelPurchase(selectedPurchase.value.id);
    showCancelConfirm.value = false;
    await fetchPurchases();
  } catch (err: any) {
    showCancelConfirm.value = false;
    errorBanner.value = err.response?.data?.message || err.message || "Erreur lors de l'annulation de l'achat";
  } finally {
    actionLoading.value = false;
  }
}

async function confirmDelete() {
  if (!selectedPurchase.value) return;
  actionLoading.value = true;
  errorBanner.value = '';
  try {
    await purchaseService.deletePurchase(selectedPurchase.value.id);
    showDeleteConfirm.value = false;
    await fetchPurchases();
  } catch (err: any) {
    showDeleteConfirm.value = false;
    errorBanner.value = err.response?.data?.message || err.message || 'Erreur lors de la suppression';
  } finally {
    actionLoading.value = false;
  }
}

function statusPillTone(pur: Purchase): 'pending' | 'confirmed' | 'received' | 'partial' | 'unpaid' | 'cancelled' {
  if (pur.status === 'PENDING') return 'pending';
  if (pur.status === 'CONFIRMED') return 'confirmed';
  if (pur.status === 'CANCELLED') return 'cancelled';
  if (pur.paymentStatus === 'PAID') return 'received';
  if (pur.paymentStatus === 'PARTIALLY_PAID') return 'partial';
  return 'unpaid';
}

function statusPillLabel(pur: Purchase): string {
  if (pur.status === 'PENDING') return 'En attente';
  if (pur.status === 'CONFIRMED') return 'Confirmé';
  if (pur.status === 'CANCELLED') return 'Annulé';
  if (pur.paymentStatus === 'PAID') return 'Réceptionné';
  if (pur.paymentStatus === 'PARTIALLY_PAID') return 'Partiel';
  return 'Non payé';
}

function primaryRowActionLabel(pur: Purchase): string {
  if (pur.status === 'PENDING') return 'Confirmer';
  if (pur.status === 'CONFIRMED') return 'Réceptionner';
  return 'Voir';
}

function handlePrimaryRowAction(pur: Purchase) {
  if (pur.status === 'PENDING') {
    requestConfirmOrder(pur);
    return;
  }
  if (pur.status === 'CONFIRMED') {
    router.push(`/purchases/${pur.id}/receive`);
    return;
  }
  openDetail(pur);
}

const statusTabs = computed<Array<{ value: '' | PurchaseStatus; label: string; count: number }>>(() => [
  { value: '', label: 'Tous', count: statusCounts.value.all },
  { value: 'PENDING', label: 'En attente', count: statusCounts.value.PENDING },
  { value: 'CONFIRMED', label: 'Confirmés', count: statusCounts.value.CONFIRMED },
  { value: 'COMPLETED', label: 'Réceptionnés', count: statusCounts.value.COMPLETED },
  { value: 'CANCELLED', label: 'Annulés', count: statusCounts.value.CANCELLED },
]);
</script>

<template>
  <div class="purchases-view">
    <div class="view-header">
      <div class="header-titles">
        <h1 class="view-title">Achats &amp; réceptions fournisseurs</h1>
        <p class="view-subtitle">
          Historique des approvisionnements, commandes en attente, bons d'achat et bons de réception
        </p>
      </div>
      <div class="header-actions">
        <button
          type="button"
          class="toolbar-action-btn"
          :disabled="exporting"
          @click="handleExportCsv"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          <span>{{ exporting ? 'Export...' : 'Exporter CSV' }}</span>
        </button>
        <button
          type="button"
          class="toolbar-action-btn"
          @click="router.push('/purchases/orders/new')"
        >
          Bon d'achat (commande)
        </button>
        <button
          type="button"
          class="toolbar-action-btn is-primary"
          @click="router.push('/purchases/new')"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>Nouvel achat</span>
        </button>
      </div>
    </div>

    <div v-if="errorBanner" class="error-banner">{{ errorBanner }}</div>

    <!-- Compact Filters Area (No heavy cards, no redundant ISO range chip) -->
    <div class="filters-stack">
      <!-- Lifecycle Status Tabs -->
      <div class="status-tabs-container" role="tablist" aria-label="Filtrer par statut">
        <button
          v-for="tab in statusTabs"
          :key="tab.value || 'ALL'"
          type="button"
          role="tab"
          :aria-selected="statusFilter === tab.value"
          :class="[
            'status-tab-pill',
            {
              active: statusFilter === tab.value,
              'is-empty': tab.count === 0 && statusFilter !== tab.value,
            },
          ]"
          @click="statusFilter = tab.value"
        >
          <span>{{ tab.label }}</span>
          <span :class="['tab-count', { 'is-active-count': statusFilter === tab.value }]">
            {{ formatNumber(tab.count) }}
          </span>
        </button>
      </div>

      <!-- Inline Period Navigator + Search + Payment Filter -->
      <div class="controls-bar">
        <AppPeriodNavigator
          v-show="!isPreReceptionTab"
          variant="inline"
          :show-range-badge="false"
          initial-granularity="month"
          @change="onPeriodChange"
        />

        <div class="search-and-filter">
          <div class="search-input-wrap">
            <svg class="search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              v-model="searchQuery"
              type="text"
              placeholder="N° achat, réf. BL, fournisseur, produit..."
              class="search-input"
              @input="onSearchInput"
            />
          </div>

          <select
            v-if="showPaymentFilter"
            v-model="paymentStatusFilter"
            class="filter-select"
            aria-label="Filtrer par paiement"
          >
            <option value="">Tous les paiements</option>
            <option value="PAID">Payé</option>
            <option value="PARTIALLY_PAID">Partiellement payé</option>
            <option value="UNPAID">Non payé (Crédit)</option>
          </select>
        </div>
      </div>

      <div v-if="isPreReceptionTab" class="open-orders-banner">
        <span class="open-orders-dot"></span>
        <span>
          {{
            statusFilter === 'PENDING'
              ? "Toutes les commandes en attente sont affichées (toutes périodes confondues) — elles correspondent aux quantités « en commande » du stock."
              : "Toutes les commandes confirmées en attente de réception sont affichées (toutes périodes confondues)."
          }}
        </span>
      </div>
    </div>

    <!-- Clean Data Table -->
    <div class="table-card">
      <div v-if="loading" class="table-state">Chargement des achats...</div>
      <div v-else-if="purchases.length === 0" class="table-state">
        {{ isPreReceptionTab ? "Aucun bon d'achat ouvert trouvé." : "Aucun achat trouvé sur cette période." }}
      </div>
      <table v-else class="data-table">
        <thead>
          <tr>
            <th>Achat</th>
            <th>Fournisseur</th>
            <th class="text-right">Total (DA)</th>
            <th class="text-right">Payé (DA)</th>
            <th class="text-right">Reste (DA)</th>
            <th>Statut</th>
            <th class="text-right"><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="pur in purchases" :key="pur.id" :class="{ 'cancelled-row': pur.status === 'CANCELLED' }">
            <td class="col-purchase">
              <div class="primary-cell-text tabular-nums">{{ pur.purchaseNumber }}</div>
              <div class="secondary-cell-text tabular-nums">
                <span>{{ formatDateTime(pur.purchaseDate, false) }}</span>
                <span v-if="pur.supplierInvoiceNumber" class="bl-sep">· BL {{ pur.supplierInvoiceNumber }}</span>
              </div>
            </td>
            <td class="col-supplier">
              <div class="primary-cell-text supplier-name" :title="pur.supplierName">
                {{ pur.supplierName }}
              </div>
              <div v-if="pur.supplierCode" class="secondary-cell-text">
                {{ pur.supplierCode }}
              </div>
            </td>
            <td class="text-right amount-cell tabular-nums">
              {{ formatAmountCell(pur.totalAmount) }}
            </td>
            <td class="text-right amount-cell tabular-nums" :class="{ 'muted-dash': isPreReception(pur) }">
              {{ isPreReception(pur) ? '–' : formatAmountCell(pur.paidAmount) }}
            </td>
            <td class="text-right amount-cell tabular-nums" :class="{ 'muted-dash': isPreReception(pur) }">
              {{ isPreReception(pur) ? '–' : formatAmountCell(pur.remainingAmount ?? 0) }}
            </td>
            <td class="col-status">
              <span :class="['status-pill', `tone-${statusPillTone(pur)}`]">
                {{ statusPillLabel(pur) }}
              </span>
            </td>
            <td class="text-right actions-cell">
              <div class="row-actions-group">
                <button
                  type="button"
                  class="row-primary-btn"
                  @click="handlePrimaryRowAction(pur)"
                >
                  {{ primaryRowActionLabel(pur) }}
                </button>
                <button
                  type="button"
                  class="row-more-btn"
                  :aria-expanded="openRowMenuPurchase?.id === pur.id"
                  :disabled="exportingRowId === pur.id"
                  title="Plus d'actions"
                  aria-label="Plus d'actions"
                  @click.stop="toggleRowMenu(pur, $event)"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="5" cy="12" r="1.8" />
                    <circle cx="12" cy="12" r="1.8" />
                    <circle cx="19" cy="12" r="1.8" />
                  </svg>
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <AppPagination
      v-model:page="page"
      v-model:limit="limit"
      :total="total"
      :total-pages="totalPages"
      :loading="loading"
      item-label="achats"
      compact-single-page
      @change="onPageChange"
    />

    <!-- Detail Modal -->
    <AppModal
      v-model="showDetailModal"
      :title="`Détails bon d'achat ${selectedPurchase?.purchaseNumber || ''}`"
      max-width="760px"
    >
      <div v-if="selectedPurchase" class="detail-body">
        <div class="detail-meta">
          <div><span class="detail-label">Fournisseur :</span> <strong>{{ selectedPurchase.supplierName }}</strong> ({{ selectedPurchase.supplierCode || '—' }})</div>
          <div><span class="detail-label">Date :</span> <span class="tabular-nums">{{ formatDateTime(selectedPurchase.purchaseDate, false) }}</span></div>
          <div v-if="selectedPurchase.supplierInvoiceNumber">
            <span class="detail-label">Réf. BL / Facture :</span> {{ selectedPurchase.supplierInvoiceNumber }}
          </div>
          <div><span class="detail-label">Enregistré par :</span> {{ selectedPurchase.createdByName || selectedPurchase.userName }}</div>
        </div>

        <table class="data-table detail-table">
          <thead>
            <tr>
              <th>Référence</th>
              <th>Produit</th>
              <th class="text-right">Quantité</th>
              <th class="text-right">Prix unitaire (DA)</th>
              <th class="text-right">Sous-total (DA)</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="it in selectedPurchase.items" :key="it.id">
              <td class="secondary-cell-text tabular-nums">{{ it.productReference }}</td>
              <td>{{ it.productName }}</td>
              <td class="text-right tabular-nums">{{ formatNumber(it.quantity) }}</td>
              <td class="text-right tabular-nums">{{ formatAmountCell(it.unitPrice) }}</td>
              <td class="text-right tabular-nums primary-cell-text">{{ formatAmountCell(it.subtotal) }}</td>
            </tr>
          </tbody>
        </table>

        <div class="detail-totals tabular-nums">
          <span>Total : <strong>{{ formatCurrency(selectedPurchase.totalAmount) }}</strong></span>
          <template v-if="!isPreReception(selectedPurchase)">
            <span>Payé : <strong class="text-success">{{ formatCurrency(selectedPurchase.paidAmount) }}</strong></span>
            <span>Reste : <strong class="text-danger">{{ formatCurrency(selectedPurchase.remainingAmount ?? 0) }}</strong></span>
          </template>
        </div>
      </div>
      <template #footer>
        <AppButton variant="secondary" @click="showDetailModal = false; showPurchaseOrderDoc = true">Bon d'achat</AppButton>
        <AppButton
          v-if="selectedPurchase?.status === 'COMPLETED'"
          variant="secondary"
          @click="showDetailModal = false; showReceptionSlipDoc = true"
        >
          Bon de réception
        </AppButton>
        <AppButton variant="primary" @click="showDetailModal = false">Fermer</AppButton>
      </template>
    </AppModal>

    <PurchaseEditModal v-model="showEditModal" :purchase="selectedPurchase" @saved="fetchPurchases" />
    <PurchaseOrderDocument v-model="showPurchaseOrderDoc" :purchase="selectedPurchase" />
    <ReceptionSlipDocument v-model="showReceptionSlipDoc" :purchase="selectedPurchase" />

    <!-- Teleported Row Overflow Menu -->
    <Teleport to="body">
      <div
        v-if="openRowMenuPurchase"
        class="row-actions-popover"
        role="menu"
        :style="{ top: rowMenuStyle.top, left: rowMenuStyle.left }"
      >
        <!-- PENDING overflow items -->
        <template v-if="openRowMenuPurchase.status === 'PENDING'">
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="router.push(`/purchases/${openRowMenuPurchase.id}/order`); closeRowMenu()"
          >
            Modifier / Comparer
          </button>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="router.push(`/purchases/${openRowMenuPurchase.id}/receive`); closeRowMenu()"
          >
            Réceptionner directement
          </button>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="handleExportRowPdf(openRowMenuPurchase)"
          >
            Exporter PDF / Imprimer
          </button>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="handleExportRowCsv(openRowMenuPurchase)"
          >
            Exporter CSV
          </button>
          <template v-if="canCancelOrDelete">
            <div class="row-menu-divider" />
            <button
              type="button"
              class="row-menu-item is-danger"
              role="menuitem"
              @click="requestCancel(openRowMenuPurchase)"
            >
              Annuler la commande
            </button>
          </template>
        </template>

        <!-- CONFIRMED overflow items -->
        <template v-else-if="openRowMenuPurchase.status === 'CONFIRMED'">
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="router.push(`/purchases/${openRowMenuPurchase.id}/order`); closeRowMenu()"
          >
            Modifier la commande
          </button>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="handleExportRowPdf(openRowMenuPurchase)"
          >
            Exporter PDF / Imprimer
          </button>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="handleExportRowCsv(openRowMenuPurchase)"
          >
            Exporter CSV
          </button>
          <template v-if="canCancelOrDelete">
            <div class="row-menu-divider" />
            <button
              type="button"
              class="row-menu-item is-danger"
              role="menuitem"
              @click="requestCancel(openRowMenuPurchase)"
            >
              Annuler la commande
            </button>
          </template>
        </template>

        <!-- COMPLETED overflow items -->
        <template v-else-if="openRowMenuPurchase.status === 'COMPLETED'">
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="openPrintOrder(openRowMenuPurchase)"
          >
            Imprimer bon d'achat
          </button>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="openPrintReception(openRowMenuPurchase)"
          >
            Imprimer bon de réception
          </button>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="openEdit(openRowMenuPurchase)"
          >
            Modifier l'achat
          </button>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="handleExportRowCsv(openRowMenuPurchase)"
          >
            Exporter CSV
          </button>
          <template v-if="canCancelOrDelete">
            <div class="row-menu-divider" />
            <button
              type="button"
              class="row-menu-item is-danger"
              role="menuitem"
              @click="requestCancel(openRowMenuPurchase)"
            >
              Annuler l'achat
            </button>
          </template>
        </template>

        <!-- CANCELLED overflow items -->
        <template v-else>
          <button
            type="button"
            class="row-menu-item"
            role="menuitem"
            @click="openPrintOrder(openRowMenuPurchase)"
          >
            Imprimer bon d'achat
          </button>
          <template v-if="canCancelOrDelete">
            <div class="row-menu-divider" />
            <button
              type="button"
              class="row-menu-item is-danger"
              role="menuitem"
              @click="requestDelete(openRowMenuPurchase)"
            >
              Supprimer définitivement
            </button>
          </template>
        </template>
      </div>
    </Teleport>

    <ConfirmDialog
      v-model="showConfirmOrderDialog"
      title="Confirmer cette commande ?"
      :message="`Marquer le bon d'achat ${selectedPurchase?.purchaseNumber} (${selectedPurchase?.supplierName}) comme confirmé ? Le stock et le compte fournisseur ne seront mis à jour qu'à la réception.`"
      confirm-text="Confirmer la commande"
      variant="primary"
      :loading="actionLoading"
      @confirm="confirmOrderAction"
    />

    <ConfirmDialog
      v-model="showCancelConfirm"
      title="Annuler ce bon d'achat ?"
      :message="cancelConfirmMessage"
      confirm-text="Annuler l'achat"
      variant="danger"
      :loading="actionLoading"
      @confirm="confirmCancel"
    />

    <ConfirmDialog
      v-model="showDeleteConfirm"
      title="Supprimer définitivement ?"
      :message="`Supprimer définitivement l'achat annulé ${selectedPurchase?.purchaseNumber} ?`"
      confirm-text="Supprimer"
      variant="danger"
      :loading="actionLoading"
      @confirm="confirmDelete"
    />
  </div>
</template>

<style scoped>
.purchases-view {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.view-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}

.header-titles {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.view-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #111827;
}

.view-subtitle {
  margin: 0;
  font-size: 13.5px;
  color: #6b7280;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.toolbar-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 36px;
  padding: 0 14px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  color: #1f2937;
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.toolbar-action-btn:hover:not(:disabled) {
  background: #f9fafb;
  border-color: #a3a3a3;
}

.toolbar-action-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.toolbar-action-btn.is-primary {
  background: #171717;
  color: #ffffff;
  border-color: #171717;
  font-weight: 600;
}

.toolbar-action-btn.is-primary:hover:not(:disabled) {
  background: #262626;
  border-color: #262626;
}

.filters-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.status-tabs-container {
  display: flex;
  align-items: center;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.status-tab-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 13px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  border-radius: 8px;
  background-color: #ffffff;
  border: 1px solid #d4d4d4;
  color: #374151;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  white-space: nowrap;
}

.status-tab-pill:hover {
  background-color: #f9fafb;
  border-color: #a3a3a3;
  color: #111827;
}

.status-tab-pill.active {
  background-color: #ffffff;
  color: #111827;
  border-color: #a3a3a3;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
}

.status-tab-pill.is-empty {
  color: #9ca3af;
  border-color: #e5e7eb;
  background-color: #ffffff;
}

.status-tab-pill.is-empty:hover {
  color: #6b7280;
  border-color: #d4d4d4;
}

.tab-count {
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: #6b7280;
}

.status-tab-pill.is-empty .tab-count {
  color: #9ca3af;
}

.tab-count.is-active-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background-color: #e5e7eb;
  color: #111827;
  font-weight: 600;
}

.controls-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.search-and-filter {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 260px;
  justify-content: flex-end;
  flex-wrap: wrap;
}

.search-input-wrap {
  position: relative;
  flex: 1;
  min-width: 220px;
  max-width: 380px;
}

.search-icon {
  position: absolute;
  left: 11px;
  top: 50%;
  transform: translateY(-50%);
  color: #9ca3af;
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 36px;
  padding: 0 12px 0 34px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 13px;
  color: #111827;
  background: #ffffff;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.search-input:focus {
  border-color: #171717;
  box-shadow: 0 0 0 1px #171717;
}

.search-input::placeholder {
  color: #9ca3af;
}

.filter-select {
  height: 36px;
  padding: 0 28px 0 12px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 13px;
  color: #111827;
  background: #ffffff;
  outline: none;
  cursor: pointer;
}

.filter-select:focus {
  border-color: #171717;
}

.error-banner {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 11px 14px;
  border-radius: 8px;
  font-size: 13px;
}

.open-orders-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: 8px;
  font-size: 12.5px;
  color: #1e40af;
}

.open-orders-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #2563eb;
  flex-shrink: 0;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  overflow-x: auto;
}

.table-state {
  padding: 40px 24px;
  text-align: center;
  font-size: 13.5px;
  color: #6b7280;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-sans);
  font-size: 13.5px;
}

.data-table th {
  padding: 11px 14px;
  border-bottom: 1px solid #e5e7eb;
  background: #ffffff;
  font-size: 12px;
  font-weight: 500;
  color: #6b7280;
  text-align: left;
  white-space: nowrap;
}

.data-table td {
  padding: 12px 14px;
  border-bottom: 1px solid #f3f4f6;
  text-align: left;
  vertical-align: middle;
  color: #111827;
}

.data-table tbody tr:last-child td {
  border-bottom: none;
}

.data-table tbody tr:hover {
  background: #fafafa;
}

.cancelled-row {
  opacity: 0.65;
}

.col-purchase {
  white-space: nowrap;
}

.col-supplier {
  max-width: 240px;
}

.supplier-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.primary-cell-text {
  font-size: 13.5px;
  font-weight: 600;
  color: #111827;
  line-height: 1.35;
}

.secondary-cell-text {
  font-size: 12px;
  font-weight: 400;
  color: #6b7280;
  line-height: 1.35;
  margin-top: 2px;
}

.bl-sep {
  margin-left: 4px;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}

.amount-cell {
  white-space: nowrap;
  font-size: 13.5px;
  font-weight: 500;
  color: #111827;
}

.muted-dash {
  color: #9ca3af;
}

.col-status {
  white-space: nowrap;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
}

.status-pill.tone-pending {
  background-color: #fef3c7;
  color: #b45309;
}

.status-pill.tone-confirmed {
  background-color: #dbeafe;
  color: #1d4ed8;
}

.status-pill.tone-received {
  background-color: #dcfce7;
  color: #15803d;
}

.status-pill.tone-partial {
  background-color: #fef3c7;
  color: #b45309;
}

.status-pill.tone-unpaid,
.status-pill.tone-cancelled {
  background-color: #fee2e2;
  color: #b91c1c;
}

.text-right {
  text-align: right !important;
}

.text-success {
  color: #15803d;
}

.text-danger {
  color: #b91c1c;
}

.actions-cell {
  white-space: nowrap;
  width: 1%;
}

.row-actions-group {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.row-primary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  min-width: 84px;
  padding: 0 14px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  color: #111827;
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.row-primary-btn:hover {
  background: #f9fafb;
  border-color: #a3a3a3;
}

.row-more-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  color: #374151;
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.row-more-btn:hover:not(:disabled) {
  background: #f9fafb;
  border-color: #a3a3a3;
  color: #111827;
}

.row-more-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.detail-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.detail-meta {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px 16px;
  background: #f9fafb;
  border: 1px solid #f3f4f6;
  padding: 12px 14px;
  border-radius: 8px;
  font-size: 13px;
}

.detail-label {
  color: #6b7280;
}

.detail-table th {
  background: #f9fafb;
}

.detail-totals {
  display: flex;
  justify-content: flex-end;
  gap: 20px;
  font-size: 14px;
  padding-top: 10px;
  border-top: 1px solid #e5e7eb;
}

@media (max-width: 900px) {
  .controls-bar {
    flex-direction: column;
    align-items: stretch;
  }

  .search-and-filter {
    justify-content: stretch;
  }

  .search-input-wrap {
    max-width: none;
  }

  .filter-select {
    width: 100%;
  }
}
</style>

<style>
.row-actions-popover {
  position: fixed;
  z-index: 99999;
  min-width: 215px;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.12), 0 4px 8px rgba(0, 0, 0, 0.05);
  padding: 5px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--font-sans);
}

.row-menu-item {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 8px 10px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  color: #1f2937;
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.row-menu-item:hover {
  background: #f3f4f6;
  color: #111827;
}

.row-menu-item.is-danger {
  color: #dc2626;
}

.row-menu-item.is-danger:hover {
  background: #fef2f2;
  color: #b91c1c;
}

.row-menu-divider {
  height: 1px;
  background: #f3f4f6;
  margin: 4px 6px;
}
</style>
