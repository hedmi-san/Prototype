<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { Purchase, PurchaseStatus, PurchaseStatusCounts } from '../../types';
import type { ComputedPeriodRange } from '../../utils/periodNavigator';
import { purchaseService } from '../../services/purchase.service';
import { useAuthStore } from '../../stores/auth.store';
import { formatCurrency, formatDateTime, formatNumber } from '../../utils/formatters';
import AppButton from '../../components/common/AppButton.vue';
import AppBadge from '../../components/common/AppBadge.vue';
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

// Per-row Export dropdown state (teleported to body so table overflow never clips it)
const openExportMenuPurchase = ref<Purchase | null>(null);
const exportMenuStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' });
const exportingRowId = ref<number | null>(null);

function closeExportMenu() {
  openExportMenuPurchase.value = null;
}

function toggleRowExportMenu(pur: Purchase, event: MouseEvent) {
  if (openExportMenuPurchase.value?.id === pur.id) {
    closeExportMenu();
    return;
  }
  const btn = event.currentTarget as HTMLElement | null;
  if (btn) {
    const rect = btn.getBoundingClientRect();
    const menuWidth = 195;
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8));
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow < 110 ? Math.max(8, rect.top - 92) : rect.bottom + 4;
    exportMenuStyle.value = { top: `${top}px`, left: `${left}px` };
  }
  openExportMenuPurchase.value = pur;
}

function onGlobalClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (!target?.closest('.row-export-trigger') && !target?.closest('.row-export-popover')) {
    closeExportMenu();
  }
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closeExportMenu();
  }
}

async function handleExportRowCsv(pur: Purchase) {
  closeExportMenu();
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
  closeExportMenu();
  openPrintOrder(pur);
}

const canCancelOrDelete = computed(() => authStore.role === 'ADMIN' || authStore.role === 'MANAGER');
const showPaymentFilter = computed(() => statusFilter.value === '' || statusFilter.value === 'COMPLETED');
const isPreReceptionTab = computed(() => statusFilter.value === 'PENDING' || statusFilter.value === 'CONFIRMED');

function isPreReception(pur: Purchase | null | undefined): boolean {
  return Boolean(pur && (pur.status === 'PENDING' || pur.status === 'CONFIRMED'));
}

let searchTimeout: any = null;

onMounted(() => {
  document.addEventListener('click', onGlobalClick);
  document.addEventListener('keydown', onGlobalKeydown);
  window.addEventListener('scroll', closeExportMenu, true);
  window.addEventListener('resize', closeExportMenu);
  if (!hasInitialFetched.value) {
    hasInitialFetched.value = true;
    fetchPurchases();
  }
});

onBeforeUnmount(() => {
  document.removeEventListener('click', onGlobalClick);
  document.removeEventListener('keydown', onGlobalKeydown);
  window.removeEventListener('scroll', closeExportMenu, true);
  window.removeEventListener('resize', closeExportMenu);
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
  selectedPurchase.value = pur;
  showDetailModal.value = true;
}

function openEdit(pur: Purchase) {
  selectedPurchase.value = pur;
  showEditModal.value = true;
}

function openPrintOrder(pur: Purchase) {
  selectedPurchase.value = pur;
  showPurchaseOrderDoc.value = true;
}

function openPrintReception(pur: Purchase) {
  selectedPurchase.value = pur;
  showReceptionSlipDoc.value = true;
}

function requestConfirmOrder(pur: Purchase) {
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

function statusBadgeVariant(pur: Purchase): 'success' | 'warning' | 'danger' | 'neutral' | 'info' {
  if (pur.status === 'PENDING') return 'neutral';
  if (pur.status === 'CONFIRMED') return 'info';
  if (pur.status === 'CANCELLED') return 'danger';
  if (pur.paymentStatus === 'PAID') return 'success';
  if (pur.paymentStatus === 'PARTIALLY_PAID') return 'warning';
  return 'danger';
}

function statusBadgeLabel(pur: Purchase): string {
  if (pur.status === 'PENDING') return 'En attente';
  if (pur.status === 'CONFIRMED') return 'Confirmé';
  if (pur.status === 'CANCELLED') return 'Annulé';
  if (pur.paymentStatus === 'PAID') return 'Payé';
  if (pur.paymentStatus === 'PARTIALLY_PAID') return 'Partiel';
  return 'Non payé';
}
</script>

<template>
  <div class="purchases-view">
    <div class="view-header">
      <div>
        <h1 class="view-title">Achats & Réceptions Fournisseurs</h1>
        <p class="view-subtitle">Historique des approvisionnements, commandes en attente, bons d'achat et bons de réception</p>
      </div>
      <div class="header-actions">
        <AppButton variant="secondary" :loading="exporting" @click="handleExportCsv">Exporter CSV</AppButton>
        <AppButton variant="secondary" @click="router.push('/purchases/orders/new')">+ Bon d'Achat (Commande)</AppButton>
        <AppButton variant="primary" @click="router.push('/purchases/new')">+ Nouvel Achat</AppButton>
      </div>
    </div>

    <div v-if="errorBanner" class="error-banner">{{ errorBanner }}</div>

    <!-- Lifecycle Status Tabs -->
    <div class="status-tabs-container">
      <button
        type="button"
        class="status-tab-pill"
        :class="{ active: statusFilter === '' }"
        @click="statusFilter = ''"
      >
        <span>Tous</span>
        <span class="tab-badge">{{ formatNumber(statusCounts.all) }}</span>
      </button>
      <button
        type="button"
        class="status-tab-pill"
        :class="{ active: statusFilter === 'PENDING' }"
        @click="statusFilter = 'PENDING'"
      >
        <span>En attente</span>
        <span class="tab-badge badge-neutral">{{ formatNumber(statusCounts.PENDING) }}</span>
      </button>
      <button
        type="button"
        class="status-tab-pill"
        :class="{ active: statusFilter === 'CONFIRMED' }"
        @click="statusFilter = 'CONFIRMED'"
      >
        <span>Confirmés</span>
        <span class="tab-badge badge-info">{{ formatNumber(statusCounts.CONFIRMED) }}</span>
      </button>
      <button
        type="button"
        class="status-tab-pill"
        :class="{ active: statusFilter === 'COMPLETED' }"
        @click="statusFilter = 'COMPLETED'"
      >
        <span>Réceptionnés</span>
        <span class="tab-badge badge-success">{{ formatNumber(statusCounts.COMPLETED) }}</span>
      </button>
      <button
        type="button"
        class="status-tab-pill"
        :class="{ active: statusFilter === 'CANCELLED' }"
        @click="statusFilter = 'CANCELLED'"
      >
        <span>Annulés</span>
        <span class="tab-badge badge-danger">{{ formatNumber(statusCounts.CANCELLED) }}</span>
      </button>
    </div>

    <AppPeriodNavigator v-show="!isPreReceptionTab" initial-granularity="month" @change="onPeriodChange" />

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

    <div class="filter-bar">
      <input
        v-model="searchQuery"
        type="text"
        placeholder="Rechercher par N° achat, réf. BL/Facture, fournisseur, produit..."
        class="search-input"
        @input="onSearchInput"
      />
      <select v-if="showPaymentFilter" v-model="paymentStatusFilter" class="filter-select">
        <option value="">Tous les statuts de paiement</option>
        <option value="PAID">Payé</option>
        <option value="PARTIALLY_PAID">Partiellement payé</option>
        <option value="UNPAID">Non payé (Crédit)</option>
      </select>
    </div>

    <div class="table-card">
      <div v-if="loading" class="table-state">Chargement des achats...</div>
      <div v-else-if="purchases.length === 0" class="table-state">
        {{ isPreReceptionTab ? "Aucun bon d'achat ouvert trouvé." : "Aucun bon d'achat trouvé sur cette période." }}
      </div>
      <table v-else class="data-table">
        <thead>
          <tr>
            <th>N° Achat / Réf. BL</th>
            <th>Date</th>
            <th>Fournisseur</th>
            <th class="text-right">Total</th>
            <th class="text-right">Payé</th>
            <th class="text-right">Reste</th>
            <th>Statut</th>
            <th class="text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="pur in purchases" :key="pur.id" :class="{ 'cancelled-row': pur.status === 'CANCELLED' }">
            <td>
              <strong class="font-mono">{{ pur.purchaseNumber }}</strong>
              <span v-if="pur.supplierInvoiceNumber" class="sub-text font-mono">
                BL/Fact: {{ pur.supplierInvoiceNumber }}
              </span>
            </td>
            <td class="font-mono text-caption">{{ formatDateTime(pur.purchaseDate, false) }}</td>
            <td>
              <strong>{{ pur.supplierName }}</strong>
              <span v-if="pur.supplierCode" class="sub-text font-mono">{{ pur.supplierCode }}</span>
            </td>
            <td class="text-right font-mono font-bold">{{ formatCurrency(pur.totalAmount) }}</td>
            <td class="text-right font-mono" :class="{ 'text-success': !isPreReception(pur) }">
              {{ isPreReception(pur) ? '—' : formatCurrency(pur.paidAmount) }}
            </td>
            <td class="text-right font-mono" :class="{ 'text-danger': !isPreReception(pur) }">
              {{ isPreReception(pur) ? '—' : formatCurrency(pur.remainingAmount ?? 0) }}
            </td>
            <td>
              <AppBadge size="sm" :variant="statusBadgeVariant(pur)">
                {{ statusBadgeLabel(pur) }}
              </AppBadge>
            </td>
            <td class="text-right actions-cell">
              <!-- PENDING actions -->
              <template v-if="pur.status === 'PENDING'">
                <AppButton size="sm" variant="secondary" @click="router.push(`/purchases/${pur.id}/order`)">Modifier</AppButton>
                <button
                  type="button"
                  class="row-export-trigger"
                  :disabled="exportingRowId === pur.id"
                  @click.stop="toggleRowExportMenu(pur, $event)"
                >
                  <span>Exporter</span>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
                <AppButton size="sm" variant="primary" @click="router.push(`/purchases/${pur.id}/order?intent=confirm`)">Confirmer</AppButton>
                <AppButton size="sm" variant="ghost" @click="router.push(`/purchases/${pur.id}/receive`)">Réceptionner</AppButton>
                <AppButton
                  v-if="canCancelOrDelete"
                  size="sm"
                  variant="ghost"
                  class="danger-text-btn"
                  @click="requestCancel(pur)"
                >
                  Annuler
                </AppButton>
              </template>

              <!-- CONFIRMED actions -->
              <template v-else-if="pur.status === 'CONFIRMED'">
                <AppButton size="sm" variant="primary" @click="router.push(`/purchases/${pur.id}/receive`)">Réceptionner</AppButton>
                <AppButton size="sm" variant="secondary" @click="router.push(`/purchases/${pur.id}/order`)">Modifier</AppButton>
                <button
                  type="button"
                  class="row-export-trigger"
                  :disabled="exportingRowId === pur.id"
                  @click.stop="toggleRowExportMenu(pur, $event)"
                >
                  <span>Exporter</span>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
                <AppButton
                  v-if="canCancelOrDelete"
                  size="sm"
                  variant="ghost"
                  class="danger-text-btn"
                  @click="requestCancel(pur)"
                >
                  Annuler
                </AppButton>
              </template>

              <!-- COMPLETED actions (unchanged) -->
              <template v-else-if="pur.status === 'COMPLETED'">
                <AppButton size="sm" variant="ghost" @click="openDetail(pur)">Détails</AppButton>
                <AppButton size="sm" variant="ghost" @click="openPrintOrder(pur)">Bon d'Achat</AppButton>
                <AppButton size="sm" variant="ghost" @click="openPrintReception(pur)">Réception</AppButton>
                <AppButton size="sm" variant="secondary" @click="openEdit(pur)">Modifier</AppButton>
                <AppButton
                  v-if="canCancelOrDelete"
                  size="sm"
                  variant="ghost"
                  class="danger-text-btn"
                  @click="requestCancel(pur)"
                >
                  Annuler
                </AppButton>
              </template>

              <!-- CANCELLED actions -->
              <template v-else>
                <AppButton size="sm" variant="ghost" @click="openDetail(pur)">Détails</AppButton>
                <AppButton size="sm" variant="ghost" @click="openPrintOrder(pur)">Bon d'Achat</AppButton>
                <AppButton
                  v-if="canCancelOrDelete"
                  size="sm"
                  variant="ghost"
                  class="danger-text-btn"
                  @click="requestDelete(pur)"
                >
                  Supprimer
                </AppButton>
              </template>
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
      @change="onPageChange"
    />

    <!-- Detail Modal -->
    <AppModal
      v-model="showDetailModal"
      :title="`Détails Bon d'Achat ${selectedPurchase?.purchaseNumber || ''}`"
      max-width="760px"
    >
      <div v-if="selectedPurchase" class="detail-body">
        <div class="detail-meta">
          <div><strong>Fournisseur :</strong> {{ selectedPurchase.supplierName }} ({{ selectedPurchase.supplierCode || '—' }})</div>
          <div><strong>Date :</strong> {{ formatDateTime(selectedPurchase.purchaseDate, false) }}</div>
          <div v-if="selectedPurchase.supplierInvoiceNumber">
            <strong>Réf. BL/Facture :</strong> {{ selectedPurchase.supplierInvoiceNumber }}
          </div>
          <div><strong>Enregistré par :</strong> {{ selectedPurchase.createdByName || selectedPurchase.userName }}</div>
        </div>

        <table class="data-table">
          <thead>
            <tr>
              <th>Réf.</th>
              <th>Produit</th>
              <th class="text-right">Qté</th>
              <th class="text-right">Prix Unit.</th>
              <th class="text-right">Sous-total</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="it in selectedPurchase.items" :key="it.id">
              <td class="font-mono">{{ it.productReference }}</td>
              <td>{{ it.productName }}</td>
              <td class="text-right font-mono">{{ formatNumber(it.quantity) }}</td>
              <td class="text-right font-mono">{{ formatCurrency(it.unitPrice) }}</td>
              <td class="text-right font-mono font-bold">{{ formatCurrency(it.subtotal) }}</td>
            </tr>
          </tbody>
        </table>

        <div class="detail-totals">
          <span>Total : <strong class="font-mono">{{ formatCurrency(selectedPurchase.totalAmount) }}</strong></span>
          <template v-if="!isPreReception(selectedPurchase)">
            <span>Payé : <strong class="font-mono text-success">{{ formatCurrency(selectedPurchase.paidAmount) }}</strong></span>
            <span>Reste : <strong class="font-mono text-danger">{{ formatCurrency(selectedPurchase.remainingAmount ?? 0) }}</strong></span>
          </template>
        </div>
      </div>
      <template #footer>
        <AppButton variant="secondary" @click="showDetailModal = false; showPurchaseOrderDoc = true">Bon d'Achat</AppButton>
        <AppButton
          v-if="selectedPurchase?.status === 'COMPLETED'"
          variant="secondary"
          @click="showDetailModal = false; showReceptionSlipDoc = true"
        >
          Bon de Réception
        </AppButton>
        <AppButton variant="primary" @click="showDetailModal = false">Fermer</AppButton>
      </template>
    </AppModal>

    <PurchaseEditModal v-model="showEditModal" :purchase="selectedPurchase" @saved="fetchPurchases" />
    <PurchaseOrderDocument v-model="showPurchaseOrderDoc" :purchase="selectedPurchase" />
    <ReceptionSlipDocument v-model="showReceptionSlipDoc" :purchase="selectedPurchase" />

    <!-- Teleported Row Export Dropdown (PDF / CSV) -->
    <Teleport to="body">
      <div
        v-if="openExportMenuPurchase"
        class="row-export-popover"
        :style="{ top: exportMenuStyle.top, left: exportMenuStyle.left }"
      >
        <button
          type="button"
          class="row-export-option"
          @click="handleExportRowPdf(openExportMenuPurchase)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
          </svg>
          <span>Exporter PDF / Imprimer</span>
        </button>
        <button
          type="button"
          class="row-export-option"
          @click="handleExportRowCsv(openExportMenuPurchase)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          <span>Exporter CSV</span>
        </button>
      </div>
    </Teleport>

    <ConfirmDialog
      v-model="showConfirmOrderDialog"
      title="Confirmer cette commande ?"
      :message="`Marquer le bon d'achat ${selectedPurchase?.purchaseNumber} (${selectedPurchase?.supplierName}) comme Confirmé ? Le stock et le compte fournisseur ne seront mis à jour qu'à la réception.`"
      confirm-text="Confirmer la commande"
      variant="primary"
      :loading="actionLoading"
      @confirm="confirmOrderAction"
    />

    <ConfirmDialog
      v-model="showCancelConfirm"
      title="Annuler ce Bon d'Achat ?"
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
  gap: 16px;
}

.view-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}

.view-title {
  margin: 0;
  font-size: 22px;
  font-weight: 800;
  color: #171717;
}

.view-subtitle {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: #737373;
}

.header-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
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
  padding: 7px 13px;
  font-size: 13px;
  font-weight: 500;
  border-radius: 8px;
  background-color: #ffffff;
  border: 1px solid #d4d4d4;
  color: #525252;
  cursor: pointer;
  transition: all 0.15s ease;
  white-space: nowrap;
}

.status-tab-pill:hover {
  background-color: #f5f5f5;
  color: #171717;
}

.status-tab-pill.active {
  background-color: #171717;
  color: #ffffff;
  border-color: #171717;
}

.tab-badge {
  display: inline-block;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 9999px;
  background-color: #e5e5e5;
  color: #262626;
}

.status-tab-pill.active .tab-badge {
  background-color: rgba(255, 255, 255, 0.22);
  color: #ffffff;
}

.badge-neutral {
  background-color: #f3f4f6;
  color: #374151;
}

.badge-info {
  background-color: #dbeafe;
  color: #1d4ed8;
}

.badge-success {
  background-color: #dcfce7;
  color: #15803d;
}

.badge-danger {
  background-color: #fee2e2;
  color: #b91c1c;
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

.filter-bar {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.search-input {
  flex: 1;
  min-width: 240px;
  padding: 9px 12px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-size: 13.5px;
  background: #ffffff;
}

.filter-select {
  padding: 9px 12px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-size: 13.5px;
  background: #ffffff;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e5e5;
  border-radius: 10px;
  overflow-x: auto;
}

.table-state {
  padding: 36px;
  text-align: center;
  color: #737373;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.data-table th,
.data-table td {
  padding: 11px 12px;
  border-bottom: 1px solid #f0f0f0;
  text-align: left;
  vertical-align: middle;
}

.data-table th {
  background: #fafafa;
  font-size: 11.5px;
  font-weight: 700;
  color: #525252;
  text-transform: uppercase;
}

.cancelled-row {
  opacity: 0.65;
}

.sub-text {
  display: block;
  font-size: 11.5px;
  color: #737373;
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
}

.danger-text-btn {
  color: #dc2626 !important;
}

.row-export-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  font-size: 12.5px;
  font-weight: 500;
  color: #171717;
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  cursor: pointer;
  vertical-align: middle;
  margin: 0 2px;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.row-export-trigger:hover:not(:disabled) {
  background: #f5f5f5;
  border-color: #a3a3a3;
}

.row-export-trigger:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.detail-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.detail-meta {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  background: #fafafa;
  padding: 12px;
  border-radius: 8px;
  font-size: 13px;
}

.detail-totals {
  display: flex;
  justify-content: flex-end;
  gap: 18px;
  font-size: 14px;
  padding-top: 8px;
  border-top: 1px solid #e5e5e5;
}
</style>

<style>
.row-export-popover {
  position: fixed;
  z-index: 99999;
  min-width: 195px;
  background: #ffffff;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.12), 0 4px 6px rgba(0, 0, 0, 0.05);
  padding: 5px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.row-export-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  font-size: 12.5px;
  font-weight: 500;
  color: #171717;
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.row-export-option:hover {
  background: #f5f5f5;
  color: #2563eb;
}

.row-export-option svg {
  color: #737373;
  flex-shrink: 0;
}

.row-export-option:hover svg {
  color: #2563eb;
}
</style>
