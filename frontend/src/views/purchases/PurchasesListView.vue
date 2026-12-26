<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { Purchase } from '../../types';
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

const router = useRouter();
const authStore = useAuthStore();

const purchases = ref<Purchase[]>([]);
const loading = ref(true);
const exporting = ref(false);
const errorBanner = ref('');

const searchQuery = ref('');
const paymentStatusFilter = ref('');
const activeRange = ref<ComputedPeriodRange | null>(null);
const page = ref(1);
const limit = ref(25);
const total = ref(0);
const totalPages = ref(1);

// Modals
const selectedPurchase = ref<Purchase | null>(null);
const showDetailModal = ref(false);
const showEditModal = ref(false);
const showPurchaseOrderDoc = ref(false);
const showReceptionSlipDoc = ref(false);
const showCancelConfirm = ref(false);
const showDeleteConfirm = ref(false);
const actionLoading = ref(false);

const canCancelOrDelete = computed(() => authStore.role === 'ADMIN' || authStore.role === 'MANAGER');

let searchTimeout: any = null;

onMounted(() => {
  if (!activeRange.value) {
    fetchPurchases();
  }
});

watch(paymentStatusFilter, () => {
  page.value = 1;
  fetchPurchases();
});

function onSearchInput() {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(() => {
    page.value = 1;
    fetchPurchases();
  }, 300);
}

function onPeriodChange(range: ComputedPeriodRange) {
  activeRange.value = range;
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
      paymentStatus: paymentStatusFilter.value || undefined,
      search: searchQuery.value.trim() || undefined,
      page: page.value,
      limit: limit.value,
    });
    purchases.value = res.items;
    total.value = res.pagination.total;
    totalPages.value = res.pagination.totalPages;
    page.value = res.pagination.page;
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
      paymentStatus: paymentStatusFilter.value || undefined,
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

function requestCancel(pur: Purchase) {
  selectedPurchase.value = pur;
  showCancelConfirm.value = true;
}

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

function statusBadgeVariant(pur: Purchase): 'success' | 'warning' | 'danger' | 'neutral' {
  if (pur.status === 'CANCELLED') return 'danger';
  if (pur.paymentStatus === 'PAID') return 'success';
  if (pur.paymentStatus === 'PARTIALLY_PAID') return 'warning';
  return 'danger';
}

function statusBadgeLabel(pur: Purchase): string {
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
        <p class="view-subtitle">Historique des approvisionnements, entrées en stock, bons d'achat et bons de réception</p>
      </div>
      <div class="header-actions">
        <AppButton variant="secondary" :loading="exporting" @click="handleExportCsv">Exporter CSV</AppButton>
        <AppButton variant="primary" @click="router.push('/purchases/new')">+ Nouvel Achat</AppButton>
      </div>
    </div>

    <div v-if="errorBanner" class="error-banner">{{ errorBanner }}</div>

    <AppPeriodNavigator initial-granularity="month" @change="onPeriodChange" />

    <div class="filter-bar">
      <input
        v-model="searchQuery"
        type="text"
        placeholder="Rechercher par N° achat, réf. BL/Facture, fournisseur..."
        class="search-input"
        @input="onSearchInput"
      />
      <select v-model="paymentStatusFilter" class="filter-select">
        <option value="">Tous les statuts de paiement</option>
        <option value="PAID">Payé</option>
        <option value="PARTIALLY_PAID">Partiellement payé</option>
        <option value="UNPAID">Non payé (Crédit)</option>
        <option value="CANCELLED">Annulé</option>
      </select>
    </div>

    <div class="table-card">
      <div v-if="loading" class="table-state">Chargement des achats...</div>
      <div v-else-if="purchases.length === 0" class="table-state">Aucun bon d'achat trouvé sur cette période.</div>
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
            <td class="text-right font-mono text-success">{{ formatCurrency(pur.paidAmount) }}</td>
            <td class="text-right font-mono text-danger">{{ formatCurrency(pur.remainingAmount ?? 0) }}</td>
            <td>
              <AppBadge size="sm" :variant="statusBadgeVariant(pur)">
                {{ statusBadgeLabel(pur) }}
              </AppBadge>
            </td>
            <td class="text-right actions-cell">
              <AppButton size="sm" variant="ghost" @click="openDetail(pur)">Détails</AppButton>
              <AppButton size="sm" variant="ghost" @click="openPrintOrder(pur)">Bon d'Achat</AppButton>
              <AppButton size="sm" variant="ghost" @click="openPrintReception(pur)">Réception</AppButton>
              <AppButton
                v-if="pur.status !== 'CANCELLED'"
                size="sm"
                variant="secondary"
                @click="openEdit(pur)"
              >
                Modifier
              </AppButton>
              <AppButton
                v-if="canCancelOrDelete && pur.status !== 'CANCELLED'"
                size="sm"
                variant="ghost"
                class="danger-text-btn"
                @click="requestCancel(pur)"
              >
                Annuler
              </AppButton>
              <AppButton
                v-if="canCancelOrDelete && pur.status === 'CANCELLED'"
                size="sm"
                variant="ghost"
                class="danger-text-btn"
                @click="requestDelete(pur)"
              >
                Supprimer
              </AppButton>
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
          <span>Payé : <strong class="font-mono text-success">{{ formatCurrency(selectedPurchase.paidAmount) }}</strong></span>
          <span>Reste : <strong class="font-mono text-danger">{{ formatCurrency(selectedPurchase.remainingAmount ?? 0) }}</strong></span>
        </div>
      </div>
      <template #footer>
        <AppButton variant="secondary" @click="showDetailModal = false; showPurchaseOrderDoc = true">Bon d'Achat</AppButton>
        <AppButton variant="secondary" @click="showDetailModal = false; showReceptionSlipDoc = true">Bon de Réception</AppButton>
        <AppButton variant="primary" @click="showDetailModal = false">Fermer</AppButton>
      </template>
    </AppModal>

    <PurchaseEditModal v-model="showEditModal" :purchase="selectedPurchase" @saved="fetchPurchases" />
    <PurchaseOrderDocument v-model="showPurchaseOrderDoc" :purchase="selectedPurchase" />
    <ReceptionSlipDocument v-model="showReceptionSlipDoc" :purchase="selectedPurchase" />

    <ConfirmDialog
      v-model="showCancelConfirm"
      title="Annuler ce Bon d'Achat ?"
      :message="`Confirmez-vous l'annulation de l'achat ${selectedPurchase?.purchaseNumber} ? Le stock réceptionné sera déduit (bloqué si déjà vendu) et le compte fournisseur sera contre-passé.`"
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
}

.error-banner {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 11px 14px;
  border-radius: 8px;
  font-size: 13px;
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
