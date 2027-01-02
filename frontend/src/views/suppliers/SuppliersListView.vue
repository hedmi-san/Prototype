<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { Supplier, SupplierKPIs, SupplierPayment } from '../../types';
import { supplierService, type SupplierQueryParams } from '../../services/supplier.service';
import { formatCurrency } from '../../utils/formatters';
import AppButton from '../../components/common/AppButton.vue';
import AppPagination from '../../components/common/AppPagination.vue';
import AppBadge from '../../components/common/AppBadge.vue';
import SupplierFormModal from '../../components/suppliers/SupplierFormModal.vue';
import SupplierPaymentModal from '../../components/suppliers/SupplierPaymentModal.vue';
import SupplierPaymentReceiptDocument from '../../components/suppliers/SupplierPaymentReceiptDocument.vue';

const route = useRoute();
const router = useRouter();

const suppliers = ref<Supplier[]>([]);
const kpis = ref<SupplierKPIs>({
  totalSuppliers: 0,
  totalCreditors: 0,
  totalDebt: 0,
  totalAdvance: 0,
});
const loading = ref(true);
const exporting = ref(false);

const search = ref('');
const balanceFilter = ref<'all' | 'creditors' | 'advance' | 'settled'>('all');
const page = ref(1);
const limit = ref(25);
const total = ref(0);
const totalPages = ref(1);

// Modals
const showFormModal = ref(false);
const showPaymentModal = ref(false);
const showReceiptModal = ref(false);
const selectedSupplier = ref<Supplier | null>(null);
const selectedPayment = ref<SupplierPayment | null>(null);

let debounceTimer: any = null;

onMounted(() => {
  if (route.query.page) page.value = Number(route.query.page) || 1;
  if (route.query.limit) limit.value = Number(route.query.limit) || 25;
  if (route.query.search) search.value = String(route.query.search);
  if (route.query.balanceFilter && ['all', 'creditors', 'advance', 'settled'].includes(String(route.query.balanceFilter))) {
    balanceFilter.value = route.query.balanceFilter as any;
  }
  fetchSuppliers(false);
});

watch(page, () => {
  fetchSuppliers(true);
});

watch(balanceFilter, () => {
  page.value = 1;
  fetchSuppliers(false);
});

watch(search, () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    page.value = 1;
    fetchSuppliers(true);
  }, 250);
});

function syncUrlParams() {
  router.replace({
    query: {
      ...(page.value > 1 ? { page: page.value } : {}),
      ...(limit.value !== 25 ? { limit: limit.value } : {}),
      ...(search.value.trim() ? { search: search.value.trim() } : {}),
      ...(balanceFilter.value !== 'all' ? { balanceFilter: balanceFilter.value } : {}),
    },
  });
}

async function fetchSuppliers(isPageOnly = false) {
  loading.value = true;
  syncUrlParams();
  try {
    const params: SupplierQueryParams = {
      page: page.value,
      limit: limit.value,
      search: search.value.trim() || undefined,
      balanceFilter: balanceFilter.value,
      skipKpis: isPageOnly && kpis.value.totalSuppliers > 0,
    };
    const res = await supplierService.getSuppliers(params);
    suppliers.value = res.items;
    total.value = res.pagination.total;
    totalPages.value = res.pagination.totalPages;
    if (res.kpis) {
      kpis.value = res.kpis;
    }
  } catch (err) {
    console.error('Failed to load suppliers', err);
  } finally {
    loading.value = false;
  }
}

function onPaginationChange() {
  fetchSuppliers(true);
}

async function handleExportCsv() {
  exporting.value = true;
  try {
    await supplierService.exportSuppliersCsv({
      search: search.value.trim() || undefined,
      balanceFilter: balanceFilter.value,
    });
  } catch (err) {
    console.error('Failed to export suppliers CSV', err);
  } finally {
    exporting.value = false;
  }
}

function openCreateModal() {
  selectedSupplier.value = null;
  showFormModal.value = true;
}

function openEditModal(supplier: Supplier) {
  selectedSupplier.value = supplier;
  showFormModal.value = true;
}

function openPaymentModal(supplier?: Supplier) {
  selectedSupplier.value = supplier || null;
  showPaymentModal.value = true;
}

function goToSupplierProfile(supplierId: number) {
  router.push(`/suppliers/${supplierId}`);
}

function onSupplierSaved() {
  fetchSuppliers(false);
}

function onPaymentSaved(payment: SupplierPayment) {
  fetchSuppliers(false);
  selectedPayment.value = payment;
  showReceiptModal.value = true;
}
</script>

<template>
  <div class="suppliers-view">
    <!-- Header -->
    <div class="view-header">
      <div>
        <h1 class="view-title">Gestion des Fournisseurs & Comptes (401)</h1>
        <p class="view-subtitle">Suivi des comptes fournisseurs, dettes à payer, versements et avances</p>
      </div>
      <div class="header-actions">
        <AppButton variant="secondary" :loading="exporting" @click="handleExportCsv">
          Exporter CSV
        </AppButton>
        <AppButton variant="secondary" @click="openPaymentModal()">
          Nouveau Versement
        </AppButton>
        <AppButton variant="primary" @click="openCreateModal">
          + Nouveau Fournisseur
        </AppButton>
      </div>
    </div>

    <!-- KPI Cards -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-content">
          <span class="kpi-label">Fournisseurs Actifs</span>
          <strong class="kpi-value">{{ kpis.totalSuppliers }}</strong>
          <span class="kpi-subtext">Comptes enregistrés</span>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-content">
          <span class="kpi-label">Dettes Fournisseurs (À Payer)</span>
          <strong class="kpi-value text-danger">{{ formatCurrency(kpis.totalDebt) }}</strong>
          <span class="kpi-subtext">{{ kpis.totalCreditors }} fournisseurs à régler</span>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-content">
          <span class="kpi-label">Avances Versées (Avoirs)</span>
          <strong class="kpi-value text-success">{{ formatCurrency(kpis.totalAdvance) }}</strong>
          <span class="kpi-subtext">Crédits disponibles chez fournisseurs</span>
        </div>
      </div>
    </div>

    <!-- Filter Bar -->
    <div class="filter-bar">
      <div class="search-input-wrap">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="search-icon">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          v-model="search"
          type="text"
          placeholder="Rechercher par code, nom, téléphone, RC, NIF..."
          class="search-input"
        />
      </div>

      <div class="filter-pills">
        <button :class="['filter-pill', { active: balanceFilter === 'all' }]" @click="balanceFilter = 'all'">
          Tous
        </button>
        <button :class="['filter-pill', { active: balanceFilter === 'creditors' }]" @click="balanceFilter = 'creditors'">
          Avec Dette (À Payer)
        </button>
        <button :class="['filter-pill', { active: balanceFilter === 'advance' }]" @click="balanceFilter = 'advance'">
          Avances
        </button>
        <button :class="['filter-pill', { active: balanceFilter === 'settled' }]" @click="balanceFilter = 'settled'">
          Soldés
        </button>
      </div>
    </div>

    <!-- Directory Table -->
    <div class="table-card">
      <div v-if="loading" class="table-state">Chargement des fournisseurs...</div>
      <div v-else-if="suppliers.length === 0" class="table-state">Aucun fournisseur trouvé.</div>
      <table v-else class="data-table">
        <thead>
          <tr>
            <th>Code</th>
            <th>Fournisseur</th>
            <th>Téléphone / Adresse</th>
            <th>Identifiants Fiscaux</th>
            <th class="text-right">Solde Actuel</th>
            <th>Statut</th>
            <th class="text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="sup in suppliers" :key="sup.id" class="clickable-row" @click="goToSupplierProfile(sup.id)">
            <td class="font-mono font-bold">{{ sup.code }}</td>
            <td>
              <div class="sup-name-cell">
                <strong>{{ sup.name }}</strong>
                <AppBadge v-if="sup.isDefault" size="sm" variant="neutral">Comptant uniquement</AppBadge>
              </div>
              <span v-if="sup.email" class="sub-text">{{ sup.email }}</span>
            </td>
            <td>
              <div>{{ sup.phone || '—' }}</div>
              <div v-if="sup.address" class="sub-text">{{ sup.address }}</div>
            </td>
            <td>
              <div v-if="sup.rc || sup.nif || sup.art" class="fiscal-tags font-mono">
                <span v-if="sup.rc">RC: {{ sup.rc }}</span>
                <span v-if="sup.nif">NIF: {{ sup.nif }}</span>
                <span v-if="sup.art">ART: {{ sup.art }}</span>
              </div>
              <span v-else class="sub-text">—</span>
            </td>
            <td class="text-right font-mono font-bold">
              <span v-if="sup.currentBalance > 0" class="text-danger">
                {{ formatCurrency(sup.currentBalance) }}
              </span>
              <span v-else-if="sup.currentBalance < 0" class="text-success">
                {{ formatCurrency(Math.abs(sup.currentBalance)) }}
              </span>
              <span v-else class="text-muted">0,00 DA</span>
            </td>
            <td>
              <AppBadge v-if="sup.currentBalance > 0" size="sm" variant="danger">Dette à payer</AppBadge>
              <AppBadge v-else-if="sup.currentBalance < 0" size="sm" variant="success">Avance</AppBadge>
              <AppBadge v-else size="sm" variant="neutral">Soldé</AppBadge>
            </td>
            <td class="text-right actions-cell" @click.stop>
              <AppButton size="sm" variant="ghost" @click="goToSupplierProfile(sup.id)">Grand Livre</AppButton>
              <AppButton
                v-if="!sup.isDefault"
                size="sm"
                variant="secondary"
                @click="openPaymentModal(sup)"
              >
                Verser
              </AppButton>
              <AppButton size="sm" variant="ghost" @click="openEditModal(sup)">Modifier</AppButton>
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
      @change="onPaginationChange"
    />

    <SupplierFormModal v-model="showFormModal" :supplier="selectedSupplier" @saved="onSupplierSaved" />
    <SupplierPaymentModal v-model="showPaymentModal" :supplier="selectedSupplier" @saved="onPaymentSaved" />
    <SupplierPaymentReceiptDocument v-model="showReceiptModal" :payment="selectedPayment" />
  </div>
</template>

<style scoped>
.suppliers-view {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.view-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.view-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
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

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}

.kpi-card {
  background: #ffffff;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: 16px 20px;
}

.kpi-content {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.kpi-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--color-text-secondary);
}

.kpi-value {
  font-size: 21px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #111827;
}

.kpi-subtext {
  font-size: 12px;
  color: #737373;
}

.text-danger {
  color: #b91c1c;
}

.text-success {
  color: #15803d;
}

.text-muted {
  color: #737373;
}

.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.search-input-wrap {
  position: relative;
  flex: 1;
  min-width: 260px;
}

.search-icon {
  position: absolute;
  left: 11px;
  top: 50%;
  transform: translateY(-50%);
  color: #737373;
}

.search-input {
  width: 100%;
  height: 36px;
  padding: 0 12px 0 34px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-size: 13px;
  background: #ffffff;
  outline: none;
}

.search-input:focus {
  border-color: #171717;
  box-shadow: 0 0 0 1px #171717;
}

.filter-pills {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.filter-pill {
  height: 34px;
  padding: 0 13px;
  border: 1px solid #d4d4d4;
  background: #ffffff;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  color: #374151;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.filter-pill:hover {
  background: #f9fafb;
  border-color: #a3a3a3;
  color: #111827;
}

.filter-pill.active {
  background: #f3f4f6;
  color: #111827;
  border-color: #a3a3a3;
  font-weight: 600;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  overflow-x: auto;
}

.table-state {
  padding: 36px;
  text-align: center;
  color: #6b7280;
  font-size: 13.5px;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
}

.data-table th,
.data-table td {
  padding: 12px 14px;
  border-bottom: 1px solid #f3f4f6;
  text-align: left;
  vertical-align: middle;
}

.data-table th {
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
  font-size: 12px;
  font-weight: 500;
  color: #6b7280;
  white-space: nowrap;
}

.clickable-row {
  cursor: pointer;
}

.clickable-row:hover {
  background: #fafafa;
}

.sup-name-cell {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sub-text {
  display: block;
  font-size: 12px;
  color: #737373;
  margin-top: 2px;
}

.fiscal-tags {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11.5px;
  color: #404040;
}

.text-right {
  text-align: right !important;
}

.actions-cell {
  white-space: nowrap;
}

@media (max-width: 900px) {
  .kpi-grid {
    grid-template-columns: 1fr;
  }
}
</style>
