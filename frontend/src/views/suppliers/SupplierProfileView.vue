<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { SupplierDetail, SupplierStatement, Purchase, SupplierPayment, SupplierRefund } from '../../types';
import { supplierService, type SupplierStatementQueryParams } from '../../services/supplier.service';
import { useAuthStore } from '../../stores/auth.store';
import { useCompanyStore } from '../../stores/company.store';
import { formatCurrency, formatDate, formatDateTime } from '../../utils/formatters';
import AppButton from '../../components/common/AppButton.vue';
import AppBadge from '../../components/common/AppBadge.vue';
import AppModal from '../../components/common/AppModal.vue';
import AppPagination from '../../components/common/AppPagination.vue';
import SupplierFormModal from '../../components/suppliers/SupplierFormModal.vue';
import SupplierPaymentModal from '../../components/suppliers/SupplierPaymentModal.vue';
import SupplierRefundModal from '../../components/suppliers/SupplierRefundModal.vue';
import SupplierPaymentReceiptDocument from '../../components/suppliers/SupplierPaymentReceiptDocument.vue';
import SupplierRefundDocument from '../../components/suppliers/SupplierRefundDocument.vue';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const companyStore = useCompanyStore();

const supplierId = computed(() => Number(route.params.id));
const supplier = ref<SupplierDetail | null>(null);
const statement = ref<SupplierStatement | null>(null);
const purchases = ref<Purchase[]>([]);
const payments = ref<SupplierPayment[]>([]);
const refunds = ref<SupplierRefund[]>([]);

const activeTab = ref<'statement' | 'purchases' | 'payments' | 'refunds'>('statement');
const loading = ref(true);
const loadingTab = ref(false);

// Statement filters & pagination
const filterStartDate = ref('');
const filterEndDate = ref('');
const statementPage = ref(1);
const statementLimit = ref(50);
const statementTotal = computed(() => statement.value?.pagination?.total || statement.value?.transactions?.length || 0);
const statementTotalPages = computed(() => statement.value?.pagination?.totalPages || 1);

// Purchases pagination
const purchasePage = ref(1);
const purchaseLimit = ref(25);
const purchaseTotal = ref(0);
const purchaseTotalPages = ref(1);

// Payments pagination
const paymentPage = ref(1);
const paymentLimit = ref(25);
const paymentTotal = ref(0);
const paymentTotalPages = ref(1);

// Modals
const showEditModal = ref(false);
const showPaymentModal = ref(false);
const showAdjustmentModal = ref(false);
const showRefundModal = ref(false);
const showPaymentReceiptModal = ref(false);
const showRefundDocModal = ref(false);
const selectedPayment = ref<SupplierPayment | null>(null);
const selectedRefund = ref<SupplierRefund | null>(null);

// Adjustment form (ADMIN / MANAGER only)
const adjustAmount = ref<number>(0);
const adjustDirection = ref<'CREDIT' | 'DEBIT'>('CREDIT');
const adjustDescription = ref('');
const adjustSubmitting = ref(false);
const adjustError = ref('');

const canAdjustBalance = computed(() => authStore.role === 'ADMIN' || authStore.role === 'MANAGER');
const printTimestamp = computed(() => formatDateTime(new Date(), false));

onMounted(async () => {
  if (!companyStore.loadedFull) {
    companyStore.fetchCompanyProfile();
  }
  await loadSupplierData();
});

watch(activeTab, async (newTab) => {
  if (newTab === 'purchases') await loadPurchases();
  else if (newTab === 'payments') await loadPayments();
  else if (newTab === 'refunds') await loadRefunds();
});

function getDefaultDateStrings(isDefault: boolean) {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const todayStr = `${yyyy}-${mm}-${dd}`;
  if (isDefault) return { start: todayStr, end: todayStr };
  return { start: `${yyyy}-${mm}-01`, end: todayStr };
}

async function loadSupplierData() {
  loading.value = true;
  try {
    const res = await supplierService.getSupplierById(supplierId.value);
    supplier.value = res;
    if (!filterStartDate.value && !filterEndDate.value) {
      const dates = getDefaultDateStrings(Boolean(res.isDefault));
      filterStartDate.value = dates.start;
      filterEndDate.value = dates.end;
    }
    statement.value = await fetchStatementData();
  } catch (err) {
    console.error('Failed to load supplier profile', err);
  } finally {
    loading.value = false;
  }
}

async function fetchStatementData() {
  const params: SupplierStatementQueryParams = {
    startDate: filterStartDate.value || undefined,
    endDate: filterEndDate.value || undefined,
    page: statementPage.value,
    limit: statementLimit.value,
  };
  return supplierService.getSupplierStatement(supplierId.value, params);
}

async function applyStatementFilter() {
  statementPage.value = 1;
  loadingTab.value = true;
  try {
    statement.value = await fetchStatementData();
  } finally {
    loadingTab.value = false;
  }
}

async function onStatementPageChange(payload: { page: number; limit: number }) {
  statementPage.value = payload.page;
  statementLimit.value = payload.limit;
  loadingTab.value = true;
  try {
    statement.value = await fetchStatementData();
  } finally {
    loadingTab.value = false;
  }
}

async function loadPurchases() {
  loadingTab.value = true;
  try {
    const res = await supplierService.getSupplierPurchases(supplierId.value, {
      page: purchasePage.value,
      limit: purchaseLimit.value,
    });
    purchases.value = res.items;
    purchaseTotal.value = res.pagination.total;
    purchaseTotalPages.value = res.pagination.totalPages;
  } finally {
    loadingTab.value = false;
  }
}

async function loadPayments() {
  loadingTab.value = true;
  try {
    const res = await supplierService.getSupplierPayments(supplierId.value, {
      page: paymentPage.value,
      limit: paymentLimit.value,
    });
    payments.value = res.items;
    paymentTotal.value = res.pagination.total;
    paymentTotalPages.value = res.pagination.totalPages;
  } finally {
    loadingTab.value = false;
  }
}

async function loadRefunds() {
  loadingTab.value = true;
  try {
    refunds.value = await supplierService.getSupplierRefunds(supplierId.value);
  } finally {
    loadingTab.value = false;
  }
}

async function handleExportStatementCsv() {
  await supplierService.exportStatementCsv(
    supplierId.value,
    {
      startDate: filterStartDate.value || undefined,
      endDate: filterEndDate.value || undefined,
    },
    supplier.value?.code || 'fournisseur'
  );
}

function handlePrintStatement() {
  activeTab.value = 'statement';
  setTimeout(() => window.print(), 100);
}

function openPaymentReceipt(payment: SupplierPayment) {
  selectedPayment.value = {
    ...payment,
    supplierName: payment.supplierName || supplier.value?.name,
    supplierCode: payment.supplierCode || supplier.value?.code,
    supplierPhone: payment.supplierPhone || supplier.value?.phone,
    supplierAddress: payment.supplierAddress || supplier.value?.address,
  };
  showPaymentReceiptModal.value = true;
}

function openRefundDoc(refund: SupplierRefund) {
  selectedRefund.value = refund;
  showRefundDocModal.value = true;
}

function openAdjustmentModal() {
  adjustAmount.value = 0;
  adjustDirection.value = 'CREDIT';
  adjustDescription.value = '';
  adjustError.value = '';
  showAdjustmentModal.value = true;
}

async function submitAdjustment() {
  adjustError.value = '';
  if (!adjustAmount.value || adjustAmount.value <= 0) {
    adjustError.value = 'Le montant doit être supérieur à 0 DZD.';
    return;
  }
  if (!adjustDescription.value.trim()) {
    adjustError.value = 'Un motif est obligatoire pour tout ajustement.';
    return;
  }

  adjustSubmitting.value = true;
  try {
    await supplierService.adjustSupplierBalance(supplierId.value, {
      amount: Number(adjustAmount.value),
      direction: adjustDirection.value,
      description: adjustDescription.value.trim(),
    });
    showAdjustmentModal.value = false;
    await loadSupplierData();
  } catch (err: any) {
    adjustError.value = err.response?.data?.message || err.message || "Erreur lors de l'ajustement";
  } finally {
    adjustSubmitting.value = false;
  }
}

async function onPaymentSaved(payment: SupplierPayment) {
  await loadSupplierData();
  if (activeTab.value === 'payments') await loadPayments();
  if (activeTab.value === 'purchases') await loadPurchases();
  openPaymentReceipt(payment);
}

async function onRefundSaved(refund: SupplierRefund) {
  await loadSupplierData();
  if (activeTab.value === 'refunds') await loadRefunds();
  openRefundDoc(refund);
}

function goNewPurchase() {
  router.push({ path: '/purchases/new', query: { supplierId: String(supplierId.value) } });
}

function txTypeLabel(type: string): string {
  switch (type) {
    case 'OPENING_BALANCE': return 'Solde initial';
    case 'PURCHASE': return 'Achat';
    case 'PAYMENT': return 'Versement';
    case 'CREDIT_NOTE': return 'Avoir / Annulation';
    case 'ADJUSTMENT': return 'Ajustement';
    case 'REFUND': return 'Remboursement';
    default: return type;
  }
}

function paymentMethodLabel(method: string): string {
  switch (method) {
    case 'CHECK': return 'Chèque';
    case 'BANK_TRANSFER': return 'Virement';
    case 'CARD': return 'Carte';
    default: return 'Espèces';
  }
}
</script>

<template>
  <div class="supplier-profile">
    <div v-if="loading" class="state-card">Chargement du compte fournisseur...</div>
    <div v-else-if="!supplier" class="state-card">Fournisseur introuvable.</div>

    <template v-else>
      <!-- Top Bar (Screen Only) -->
      <div class="profile-header no-print">
        <div class="header-left">
          <button class="back-btn" @click="router.push('/suppliers')">← Retour aux fournisseurs</button>
          <div class="title-row">
            <span class="code-pill font-mono">{{ supplier.code }}</span>
            <h1 class="profile-title">{{ supplier.name }}</h1>
            <AppBadge v-if="supplier.isDefault" variant="neutral" size="sm">Comptant uniquement</AppBadge>
            <AppBadge v-if="!supplier.active" variant="danger" size="sm">Inactif</AppBadge>
          </div>
          <div class="meta-line">
            <span v-if="supplier.phone">Tél : {{ supplier.phone }}</span>
            <span v-if="supplier.email">Email : {{ supplier.email }}</span>
            <span v-if="supplier.address">{{ supplier.address }}</span>
          </div>
          <div v-if="supplier.rc || supplier.nif || supplier.art || supplier.nis" class="fiscal-line font-mono">
            <span v-if="supplier.rc">RC: {{ supplier.rc }}</span>
            <span v-if="supplier.nif">NIF: {{ supplier.nif }}</span>
            <span v-if="supplier.art">ART: {{ supplier.art }}</span>
            <span v-if="supplier.nis">NIS: {{ supplier.nis }}</span>
          </div>
        </div>

        <div class="header-actions">
          <AppButton variant="secondary" @click="showEditModal = true">Modifier</AppButton>
          <AppButton v-if="!supplier.isDefault" variant="secondary" @click="showPaymentModal = true">
            Nouveau Versement
          </AppButton>
          <AppButton
            v-if="!supplier.isDefault && supplier.currentBalance < 0"
            variant="secondary"
            @click="showRefundModal = true"
          >
            Rembourser Avance
          </AppButton>
          <AppButton
            v-if="canAdjustBalance && !supplier.isDefault"
            variant="ghost"
            @click="openAdjustmentModal"
          >
            Ajuster Solde
          </AppButton>
          <AppButton variant="primary" @click="goNewPurchase">+ Nouvel Achat</AppButton>
        </div>
      </div>

      <!-- KPI & Balance Summary Banner (Screen Only) -->
      <div class="stats-grid no-print">
        <div
          :class="[
            'stat-card balance-card',
            supplier.currentBalance > 0 ? 'debt' : supplier.currentBalance < 0 ? 'advance' : 'settled',
          ]"
        >
          <span class="stat-label">
            <template v-if="supplier.currentBalance > 0">Solde Actuel (Dette à Payer)</template>
            <template v-else-if="supplier.currentBalance < 0">Solde Actuel (Avance Disponible)</template>
            <template v-else>Solde Actuel (Soldé)</template>
          </span>
          <strong class="stat-value font-mono">
            {{ formatCurrency(Math.abs(supplier.currentBalance)) }}
          </strong>
        </div>

        <div class="stat-card">
          <span class="stat-label">Total Achats ({{ supplier.stats?.purchasesCount || 0 }})</span>
          <strong class="stat-value font-mono">{{ formatCurrency(supplier.stats?.totalPurchased || 0) }}</strong>
        </div>

        <div class="stat-card">
          <span class="stat-label">Total Payé / Imputé</span>
          <strong class="stat-value font-mono">{{ formatCurrency(supplier.stats?.totalPaid || 0) }}</strong>
        </div>

        <div class="stat-card">
          <span class="stat-label">Achats Non Soldés</span>
          <strong class="stat-value font-mono">{{ supplier.stats?.openPurchasesCount || 0 }}</strong>
        </div>
      </div>

      <!-- Tabs (Screen Only) -->
      <div class="tabs-bar no-print">
        <button :class="['tab-btn', { active: activeTab === 'statement' }]" @click="activeTab = 'statement'">
          Extrait de Compte (401)
        </button>
        <button :class="['tab-btn', { active: activeTab === 'purchases' }]" @click="activeTab = 'purchases'">
          Bons d'Achat
        </button>
        <button :class="['tab-btn', { active: activeTab === 'payments' }]" @click="activeTab = 'payments'">
          Versements
        </button>
        <button
          v-if="!supplier.isDefault"
          :class="['tab-btn', { active: activeTab === 'refunds' }]"
          @click="activeTab = 'refunds'"
        >
          Remboursements d'Avance
        </button>
      </div>

      <!-- TAB 1: STATEMENT OF ACCOUNT (Also Printable A4 Extrait de Compte Fournisseur) -->
      <div v-if="activeTab === 'statement'" class="tab-panel statement-print-scope">
        <!-- Print-Only Official Statement Header -->
        <div class="print-only statement-print-header">
          <div class="print-company">
            <h1>{{ companyStore.legalName }}</h1>
            <p v-if="companyStore.profile.address">{{ companyStore.profile.address }}</p>
            <p v-if="companyStore.profile.phone">Tél : {{ companyStore.profile.phone }}</p>
          </div>
          <div class="print-doc-meta">
            <h2>EXTRAIT DE COMPTE FOURNISSEUR (401)</h2>
            <p><strong>{{ supplier.code }} — {{ supplier.name }}</strong></p>
            <p>Période : {{ filterStartDate || 'Début' }} au {{ filterEndDate || 'Aujourd\'hui' }}</p>
            <p>Imprimé le : {{ printTimestamp }}</p>
          </div>
        </div>

        <!-- Screen Controls -->
        <div class="statement-controls no-print">
          <div class="date-filters">
            <label>
              <span>Du</span>
              <input v-model="filterStartDate" type="date" class="date-input" />
            </label>
            <label>
              <span>Au</span>
              <input v-model="filterEndDate" type="date" class="date-input" />
            </label>
            <AppButton size="sm" variant="secondary" @click="applyStatementFilter">Filtrer</AppButton>
          </div>
          <div class="export-actions">
            <AppButton size="sm" variant="secondary" @click="handleExportStatementCsv">Exporter CSV</AppButton>
            <AppButton size="sm" variant="primary" @click="handlePrintStatement">Imprimer Extrait</AppButton>
          </div>
        </div>

        <!-- Statement Summary Strip -->
        <div v-if="statement" class="statement-summary">
          <div class="sum-cell">
            <span>Solde d'Ouverture</span>
            <strong class="font-mono">{{ formatCurrency(statement.periodOpeningBalance) }}</strong>
          </div>
          <div class="sum-cell">
            <span>Total Débit (Payé / Avoirs)</span>
            <strong class="font-mono text-success">{{ formatCurrency(statement.totalDebit) }}</strong>
          </div>
          <div class="sum-cell">
            <span>Total Crédit (Achats)</span>
            <strong class="font-mono text-danger">{{ formatCurrency(statement.totalCredit) }}</strong>
          </div>
          <div class="sum-cell">
            <span>Solde de Clôture</span>
            <strong class="font-mono">{{ formatCurrency(statement.closingBalance) }}</strong>
          </div>
        </div>

        <div class="table-card">
          <div v-if="loadingTab" class="table-state">Chargement du grand livre...</div>
          <div v-else-if="!statement || statement.transactions.length === 0" class="table-state">
            Aucune écriture sur cette période.
          </div>
          <table v-else class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Libellé</th>
                <th class="text-right">Débit (Payé)</th>
                <th class="text-right">Crédit (Achat)</th>
                <th class="text-right">Solde Progressif</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="tx in statement.transactions" :key="tx.id">
                <td class="font-mono text-caption">{{ formatDateTime(tx.transactionDate, false) }}</td>
                <td><AppBadge size="sm" variant="neutral">{{ txTypeLabel(tx.type) }}</AppBadge></td>
                <td>{{ tx.description }}</td>
                <td class="text-right font-mono text-success">{{ tx.debit > 0 ? formatCurrency(tx.debit) : '—' }}</td>
                <td class="text-right font-mono text-danger">{{ tx.credit > 0 ? formatCurrency(tx.credit) : '—' }}</td>
                <td
                  :class="[
                    'text-right font-mono font-bold',
                    tx.runningBalance > 0 ? 'text-danger' : tx.runningBalance < 0 ? 'text-success' : '',
                  ]"
                >
                  {{ formatCurrency(tx.runningBalance) }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="no-print">
          <AppPagination
            v-model:page="statementPage"
            v-model:limit="statementLimit"
            :total="statementTotal"
            :total-pages="statementTotalPages"
            :loading="loadingTab"
            @change="onStatementPageChange"
          />
        </div>
      </div>

      <!-- TAB 2: PURCHASES -->
      <div v-if="activeTab === 'purchases'" class="tab-panel no-print">
        <div class="table-card">
          <div v-if="loadingTab" class="table-state">Chargement des achats...</div>
          <div v-else-if="purchases.length === 0" class="table-state">Aucun bon d'achat enregistré.</div>
          <table v-else class="data-table">
            <thead>
              <tr>
                <th>N° Achat</th>
                <th>Réf. Fournisseur</th>
                <th>Date</th>
                <th class="text-right">Total</th>
                <th class="text-right">Payé</th>
                <th class="text-right">Reste</th>
                <th>Statut</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in purchases" :key="p.id">
                <td class="font-mono font-bold">{{ p.purchaseNumber }}</td>
                <td class="font-mono">{{ p.supplierInvoiceNumber || '—' }}</td>
                <td class="font-mono text-caption">{{ formatDate(p.purchaseDate) }}</td>
                <td class="text-right font-mono font-bold">{{ formatCurrency(p.totalAmount) }}</td>
                <td class="text-right font-mono" :class="{ 'text-success': p.status !== 'PENDING' && p.status !== 'CONFIRMED' }">
                  {{ p.status === 'PENDING' || p.status === 'CONFIRMED' ? '—' : formatCurrency(p.paidAmount) }}
                </td>
                <td class="text-right font-mono" :class="{ 'text-danger': p.status !== 'PENDING' && p.status !== 'CONFIRMED' }">
                  {{ p.status === 'PENDING' || p.status === 'CONFIRMED' ? '—' : formatCurrency(p.remainingAmount ?? 0) }}
                </td>
                <td>
                  <AppBadge
                    size="sm"
                    :variant="p.status === 'PENDING' ? 'neutral' : p.status === 'CONFIRMED' ? 'info' : p.status === 'CANCELLED' ? 'danger' : p.paymentStatus === 'PAID' ? 'success' : p.paymentStatus === 'PARTIALLY_PAID' ? 'warning' : 'danger'"
                  >
                    {{ p.status === 'PENDING' ? 'En attente' : p.status === 'CONFIRMED' ? 'Confirmé' : p.status === 'CANCELLED' ? 'Annulé' : p.paymentStatus === 'PAID' ? 'Payé' : p.paymentStatus === 'PARTIALLY_PAID' ? 'Partiel' : 'Non payé' }}
                  </AppBadge>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <AppPagination
          v-model:page="purchasePage"
          v-model:limit="purchaseLimit"
          :total="purchaseTotal"
          :total-pages="purchaseTotalPages"
          :loading="loadingTab"
          @change="loadPurchases"
        />
      </div>

      <!-- TAB 3: PAYMENTS -->
      <div v-if="activeTab === 'payments'" class="tab-panel no-print">
        <div class="table-card">
          <div v-if="loadingTab" class="table-state">Chargement des versements...</div>
          <div v-else-if="payments.length === 0" class="table-state">Aucun versement enregistré.</div>
          <table v-else class="data-table">
            <thead>
              <tr>
                <th>N° Versement</th>
                <th>Date</th>
                <th>Mode / Réf.</th>
                <th>Imputation Achats</th>
                <th class="text-right">Montant</th>
                <th class="text-right">Reçu</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="pay in payments" :key="pay.id">
                <td class="font-mono font-bold">{{ pay.paymentNumber }}</td>
                <td class="font-mono text-caption">{{ formatDateTime(pay.paymentDate, false) }}</td>
                <td>
                  <strong>{{ paymentMethodLabel(pay.paymentMethod) }}</strong>
                  <span v-if="pay.referenceNumber" class="sub-text font-mono">{{ pay.referenceNumber }}</span>
                </td>
                <td>
                  <div v-if="pay.allocations && pay.allocations.length > 0" class="alloc-chips">
                    <span v-for="a in pay.allocations" :key="a.id" class="alloc-chip font-mono">
                      {{ a.purchaseNumber }}: {{ formatCurrency(a.allocatedAmount) }}
                    </span>
                  </div>
                  <span v-else class="sub-text">Versement libre / avance</span>
                </td>
                <td class="text-right font-mono font-bold text-success">{{ formatCurrency(pay.amount) }}</td>
                <td class="text-right">
                  <AppButton size="sm" variant="secondary" @click="openPaymentReceipt(pay)">
                    Imprimer Reçu
                  </AppButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <AppPagination
          v-model:page="paymentPage"
          v-model:limit="paymentLimit"
          :total="paymentTotal"
          :total-pages="paymentTotalPages"
          :loading="loadingTab"
          @change="loadPayments"
        />
      </div>

      <!-- TAB 4: REFUNDS -->
      <div v-if="activeTab === 'refunds'" class="tab-panel no-print">
        <div class="table-card">
          <div v-if="loadingTab" class="table-state">Chargement des remboursements...</div>
          <div v-else-if="refunds.length === 0" class="table-state">Aucun remboursement d'avance enregistré.</div>
          <table v-else class="data-table">
            <thead>
              <tr>
                <th>N° Décharge</th>
                <th>Date</th>
                <th>Notes / Motif</th>
                <th class="text-right">Montant</th>
                <th class="text-right">Document</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="refItem in refunds" :key="refItem.id">
                <td class="font-mono font-bold">{{ refItem.refundNumber }}</td>
                <td class="font-mono text-caption">{{ formatDateTime(refItem.createdAt, false) }}</td>
                <td>{{ refItem.notes || '—' }}</td>
                <td class="text-right font-mono font-bold">{{ formatCurrency(refItem.amount) }}</td>
                <td class="text-right">
                  <AppButton size="sm" variant="secondary" @click="openRefundDoc(refItem)">
                    Bon de Décharge
                  </AppButton>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Modals -->
      <SupplierFormModal v-model="showEditModal" :supplier="supplier" @saved="loadSupplierData" />
      <SupplierPaymentModal v-model="showPaymentModal" :supplier="supplier" @saved="onPaymentSaved" />
      <SupplierRefundModal v-model="showRefundModal" :supplier="supplier" @saved="onRefundSaved" />
      <SupplierPaymentReceiptDocument v-model="showPaymentReceiptModal" :payment="selectedPayment" />
      <SupplierRefundDocument v-model="showRefundDocModal" :refund="selectedRefund" />

      <!-- Manual Balance Adjustment Modal (ADMIN / MANAGER) -->
      <AppModal v-model="showAdjustmentModal" title="Ajustement Manuel du Solde Fournisseur" max-width="480px">
        <div class="adjust-form">
          <div v-if="adjustError" class="error-banner">{{ adjustError }}</div>

          <div class="form-group">
            <label class="form-label">Sens de l'écriture (Compte 401)</label>
            <select v-model="adjustDirection" class="form-input">
              <option value="CREDIT">CRÉDIT — Augmente la dette envers le fournisseur</option>
              <option value="DEBIT">DÉBIT — Diminue la dette / Augmente l'avance</option>
            </select>
          </div>

          <div class="form-group">
            <label class="form-label">Montant (DZD) *</label>
            <input v-model.number="adjustAmount" type="number" min="1" step="any" class="form-input" />
          </div>

          <div class="form-group">
            <label class="form-label">Motif obligatoire *</label>
            <textarea
              v-model="adjustDescription"
              rows="3"
              class="form-input"
              placeholder="Ex: Régularisation remise annuelle fournisseur..."
            ></textarea>
          </div>
        </div>
        <template #footer>
          <AppButton variant="secondary" :disabled="adjustSubmitting" @click="showAdjustmentModal = false">
            Annuler
          </AppButton>
          <AppButton variant="primary" :loading="adjustSubmitting" @click="submitAdjustment">
            Valider l'Ajustement
          </AppButton>
        </template>
      </AppModal>
    </template>
  </div>
</template>

<style scoped>
.supplier-profile {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.state-card {
  background: #ffffff;
  border: 1px solid #e5e5e5;
  border-radius: 10px;
  padding: 40px;
  text-align: center;
  color: #737373;
}

.profile-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
}

.back-btn {
  display: inline-flex;
  align-items: center;
  height: 32px;
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  padding: 0 12px;
  color: #111827;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  margin-bottom: 8px;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.back-btn:hover {
  background: #f9fafb;
  border-color: #a3a3a3;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.code-pill {
  background: #f3f4f6;
  color: #374151;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 4px 9px;
  border-radius: 6px;
}

.profile-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #111827;
}

.meta-line,
.fiscal-line {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: #525252;
  margin-top: 5px;
}

.header-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
}

.stat-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.balance-card.debt .stat-value {
  color: #b91c1c;
}

.balance-card.advance .stat-value {
  color: #15803d;
}

.stat-label {
  font-size: 12.5px;
  font-weight: 500;
  color: #6b7280;
}

.stat-value {
  font-size: 20px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #111827;
}

.tabs-bar {
  display: flex;
  gap: 6px;
  border-bottom: 1px solid #e5e5e5;
}

.tab-btn {
  padding: 10px 16px;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  font-size: 13.5px;
  font-weight: 600;
  color: #525252;
  cursor: pointer;
}

.tab-btn.active {
  color: #171717;
  border-bottom-color: #171717;
}

.tab-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.statement-controls {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.date-filters {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.date-filters label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 600;
  color: #404040;
}

.date-input {
  padding: 6px 10px;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  font-size: 13px;
}

.export-actions {
  display: flex;
  gap: 8px;
}

.statement-summary {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  background: #fafafa;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  padding: 12px 14px;
}

.sum-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 12px;
  color: #525252;
}

.sum-cell strong {
  font-size: 15px;
  color: #171717;
}

.table-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  overflow-x: auto;
}

.table-state {
  padding: 32px;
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
  padding: 11px 14px;
  border-bottom: 1px solid #f3f4f6;
  text-align: left;
}

.data-table th {
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
  font-size: 12px;
  font-weight: 500;
  color: #6b7280;
  white-space: nowrap;
}

.text-right {
  text-align: right !important;
}

.text-danger {
  color: #b91c1c !important;
}

.text-success {
  color: #15803d !important;
}

.sub-text {
  display: block;
  font-size: 11.5px;
  color: #737373;
}

.alloc-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.alloc-chip {
  background: #f3f3f3;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 11.5px;
}

.adjust-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.form-label {
  font-size: 12.5px;
  font-weight: 600;
  color: #404040;
}

.form-input {
  padding: 8px 10px;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  font-size: 13.5px;
  font-family: inherit;
}

.error-banner {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 9px 12px;
  border-radius: 6px;
  font-size: 13px;
}

.print-only {
  display: none;
}

@media (max-width: 900px) {
  .stats-grid,
  .statement-summary {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media print {
  .no-print {
    display: none !important;
  }
  .print-only {
    display: flex !important;
  }
  .statement-print-header {
    justify-content: space-between;
    border-bottom: 2px solid #171717;
    padding-bottom: 12px;
    margin-bottom: 14px;
  }
  .print-company h1 {
    margin: 0;
    font-size: 18px;
    text-transform: uppercase;
  }
  .print-company p,
  .print-doc-meta p {
    margin: 2px 0;
    font-size: 12px;
  }
  .print-doc-meta {
    text-align: right;
  }
  .print-doc-meta h2 {
    margin: 0 0 4px;
    font-size: 15px;
  }
  .table-card {
    border: none;
  }
  .data-table th,
  .data-table td {
    border: 1px solid #d4d4d4;
    padding: 6px 8px;
    font-size: 11.5px;
  }
}
</style>
