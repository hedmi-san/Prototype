<script setup lang="ts">
import { computed, onMounted } from 'vue';
import type { Purchase } from '../../types';
import { useCompanyStore } from '../../stores/company.store';
import { formatCurrency, formatDateTime, formatNumber, amountInFrenchWords } from '../../utils/formatters';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';

interface Props {
  modelValue: boolean;
  purchase: Purchase | null;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void;
}>();

const companyStore = useCompanyStore();

onMounted(() => {
  if (!companyStore.loadedFull) {
    companyStore.fetchCompanyProfile();
  }
});

const isPendingOrder = computed(() => props.purchase?.status === 'PENDING');
const isConfirmedOrder = computed(() => props.purchase?.status === 'CONFIRMED');

const modalTitle = computed(() => {
  if (isPendingOrder.value) return "Bon d'Achat — Demande de prix";
  if (isConfirmedOrder.value) return "Bon d'Achat — Commande confirmée";
  return "Bon d'Achat";
});

const toolbarTag = computed(() => {
  if (isPendingOrder.value) return 'Demande de prix (En attente)';
  if (isConfirmedOrder.value) return 'Commande confirmée';
  return "Bon d'Achat (Document Financier)";
});

const badgeLabel = computed(() => {
  if (isPendingOrder.value) return "BON D'ACHAT — DEMANDE DE PRIX";
  if (isConfirmedOrder.value) return "BON D'ACHAT — COMMANDE CONFIRMÉE";
  return "BON D'ACHAT N°";
});

const amountWords = computed(() => {
  if (isPendingOrder.value || !props.purchase?.totalAmount) return '';
  return amountInFrenchWords(props.purchase.totalAmount);
});

const remainingAmount = computed(() => {
  if (!props.purchase) return 0;
  return props.purchase.remainingAmount ?? Math.max(0, props.purchase.totalAmount - (props.purchase.paidAmount || 0));
});

const printTimestamp = computed(() => formatDateTime(new Date(), false));

function handlePrint() {
  window.print();
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    :title="modalTitle"
    max-width="900px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="doc-wrapper">
      <div class="doc-toolbar no-print">
        <div class="toolbar-info">
          <span class="toolbar-tag">{{ toolbarTag }}</span>
          <span class="font-mono text-muted">{{ purchase?.purchaseNumber }}</span>
        </div>
        <div class="toolbar-actions">
          <AppButton variant="secondary" size="sm" @click="emit('update:modelValue', false)">
            Fermer
          </AppButton>
          <AppButton variant="primary" size="sm" @click="handlePrint">
            Imprimer Bon d'Achat
          </AppButton>
        </div>
      </div>

      <div v-if="purchase" class="a4-sheet printable-doc-target">
        <header class="doc-header">
          <div class="company-block">
            <h1 class="company-name">{{ companyStore.legalName }}</h1>
            <p v-if="companyStore.profile.activity" class="company-sub">{{ companyStore.profile.activity }}</p>
            <div v-if="companyStore.profile.address || companyStore.profile.phone" class="company-meta">
              <span v-if="companyStore.profile.address">{{ companyStore.profile.address }}</span>
              <span v-if="companyStore.profile.address && companyStore.profile.phone"> | </span>
              <span v-if="companyStore.profile.phone">Tél : {{ companyStore.profile.phone }}</span>
            </div>
          </div>

          <div class="meta-block">
            <div class="doc-badge">
              <span class="badge-label">{{ badgeLabel }}</span>
              <span class="badge-num font-mono">{{ purchase.purchaseNumber }}</span>
            </div>
            <div v-if="purchase.supplierInvoiceNumber" class="meta-row">
              <span>Réf. BL/Facture Fourn. :</span>
              <strong class="font-mono">{{ purchase.supplierInvoiceNumber }}</strong>
            </div>
            <div class="meta-row">
              <span>Date :</span>
              <strong class="font-mono">{{ formatDateTime(purchase.purchaseDate || purchase.createdAt, false) }}</strong>
            </div>
            <div class="meta-row">
              <span>Établi par :</span>
              <span>{{ purchase.createdByName || purchase.userName || 'Système' }}</span>
            </div>
          </div>
        </header>

        <div class="header-line" />

        <div class="supplier-box">
          <div class="box-title">Fournisseur</div>
          <div class="supplier-grid">
            <div>
              <strong>{{ purchase.supplierName }}</strong>
              <span v-if="purchase.supplierCode" class="font-mono code-tag">({{ purchase.supplierCode }})</span>
              <div v-if="purchase.supplierAddress" class="sub-line">{{ purchase.supplierAddress }}</div>
              <div v-if="purchase.supplierPhone" class="sub-line">Tél : {{ purchase.supplierPhone }}</div>
            </div>
            <div v-if="purchase.supplierRc || purchase.supplierNif || purchase.supplierArt || purchase.supplierNis" class="fiscal-col font-mono">
              <div v-if="purchase.supplierRc">RC : {{ purchase.supplierRc }}</div>
              <div v-if="purchase.supplierNif">NIF : {{ purchase.supplierNif }}</div>
              <div v-if="purchase.supplierArt">ART : {{ purchase.supplierArt }}</div>
              <div v-if="purchase.supplierNis">NIS : {{ purchase.supplierNis }}</div>
            </div>
          </div>
        </div>

        <!-- Items Table: Demande de prix (PENDING) -->
        <table v-if="isPendingOrder" class="items-table">
          <thead>
            <tr>
              <th style="width: 36px;">#</th>
              <th>Référence</th>
              <th>Désignation</th>
              <th class="text-right" style="width: 100px;">Quantité</th>
              <th class="text-right" style="width: 160px;">Prix Unitaire</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, idx) in purchase.items" :key="item.id || idx">
              <td class="font-mono">{{ idx + 1 }}</td>
              <td class="font-mono font-bold">{{ item.productReference }}</td>
              <td>{{ item.productName }}</td>
              <td class="text-right font-mono">{{ formatNumber(item.quantity) }}</td>
              <td class="text-right blank-price-cell"></td>
            </tr>
          </tbody>
        </table>

        <!-- Items Table: Confirmed / Completed -->
        <table v-else class="items-table">
          <thead>
            <tr>
              <th style="width: 36px;">#</th>
              <th>Référence</th>
              <th>Désignation</th>
              <th class="text-right">Quantité</th>
              <th class="text-right">Prix Unitaire</th>
              <th class="text-right">Sous-total</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, idx) in purchase.items" :key="item.id || idx">
              <td class="font-mono">{{ idx + 1 }}</td>
              <td class="font-mono font-bold">{{ item.productReference }}</td>
              <td>{{ item.productName }}</td>
              <td class="text-right font-mono">{{ formatNumber(item.quantity) }}</td>
              <td class="text-right font-mono">{{ formatCurrency(item.unitPrice) }}</td>
              <td class="text-right font-mono font-bold">{{ formatCurrency(item.subtotal) }}</td>
            </tr>
          </tbody>
        </table>

        <!-- Pending: Notes only (no prices/totals/payment) -->
        <div v-if="isPendingOrder">
          <div v-if="purchase.notes" class="notes-box">
            <strong>Observations :</strong>
            <p>{{ purchase.notes }}</p>
          </div>
        </div>

        <!-- Confirmed: Total & amount in words only (no payment block) -->
        <div v-else-if="isConfirmedOrder" class="totals-section">
          <div class="notes-col">
            <div v-if="purchase.notes" class="notes-box">
              <strong>Observations :</strong>
              <p>{{ purchase.notes }}</p>
            </div>
            <div v-if="amountWords" class="words-box">
              Arrêté la présente commande confirmée à la somme de :<br />
              <strong>{{ amountWords }}</strong>
            </div>
          </div>

          <div class="totals-box">
            <div class="tot-row grand no-border">
              <span>TOTAL COMMANDE</span>
              <strong class="font-mono">{{ formatCurrency(purchase.totalAmount) }}</strong>
            </div>
          </div>
        </div>

        <!-- Completed / Cancelled: Full Financial Summary -->
        <div v-else class="totals-section">
          <div class="notes-col">
            <div v-if="purchase.notes" class="notes-box">
              <strong>Observations :</strong>
              <p>{{ purchase.notes }}</p>
            </div>
            <div v-if="amountWords" class="words-box">
              Arrêté le présent bon d'achat à la somme de :<br />
              <strong>{{ amountWords }}</strong>
            </div>
          </div>

          <div class="totals-box">
            <div class="tot-row grand">
              <span>TOTAL ACHAT</span>
              <strong class="font-mono">{{ formatCurrency(purchase.totalAmount) }}</strong>
            </div>
            <div v-if="(purchase.advanceDeducted || 0) > 0" class="tot-row">
              <span>Avance imputée</span>
              <span class="font-mono">{{ formatCurrency(purchase.advanceDeducted) }}</span>
            </div>
            <div class="tot-row">
              <span>Total payé / réglé</span>
              <span class="font-mono">{{ formatCurrency(purchase.paidAmount) }}</span>
            </div>
            <div class="tot-row remaining">
              <span>Reste à payer</span>
              <strong class="font-mono">{{ formatCurrency(remainingAmount) }}</strong>
            </div>
          </div>
        </div>

        <div class="signatures-grid">
          <div class="sig-box">
            <div class="sig-title">Responsable Achats / Cachet</div>
            <div class="sig-space" />
          </div>
          <div class="sig-box">
            <div class="sig-title">Fournisseur</div>
            <div class="sig-space" />
          </div>
        </div>

        <footer class="doc-footer">
          <span>Imprimé le {{ printTimestamp }}</span>
          <span class="font-mono">{{ purchase.purchaseNumber }}</span>
        </footer>
      </div>
    </div>
  </AppModal>
</template>

<style scoped>
.doc-wrapper {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.doc-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: #fafafa;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
}

.toolbar-info {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}

.toolbar-tag {
  background: #171717;
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 4px;
}

.toolbar-actions {
  display: flex;
  gap: 8px;
}

.a4-sheet {
  background: #ffffff;
  color: #111111;
  border: 1px solid #d4d4d4;
  padding: 28px 32px;
}

.doc-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}

.company-name {
  margin: 0;
  font-size: 19px;
  font-weight: 800;
  text-transform: uppercase;
}

.company-sub {
  margin: 3px 0 0;
  font-size: 12px;
  color: #404040;
}

.company-meta {
  margin-top: 4px;
  font-size: 11.5px;
  color: #525252;
}

.meta-block {
  text-align: right;
  font-size: 12px;
}

.doc-badge {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-end;
  border: 1.5px solid #171717;
  padding: 5px 10px;
  margin-bottom: 6px;
}

.badge-label {
  font-size: 9.5px;
  letter-spacing: 0.08em;
  color: #525252;
}

.badge-num {
  font-size: 14px;
  font-weight: 800;
}

.meta-row {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 2px;
}

.header-line {
  border-top: 2px solid #171717;
  margin: 14px 0;
}

.supplier-box {
  border: 1px solid #d4d4d4;
  border-radius: 4px;
  margin-bottom: 16px;
  overflow: hidden;
}

.box-title {
  background: #f3f3f3;
  padding: 6px 10px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  border-bottom: 1px solid #d4d4d4;
}

.supplier-grid {
  padding: 10px 12px;
  display: flex;
  justify-content: space-between;
  gap: 16px;
  font-size: 12.5px;
}

.code-tag {
  margin-left: 6px;
  color: #525252;
}

.sub-line {
  margin-top: 2px;
  color: #525252;
  font-size: 12px;
}

.fiscal-col {
  text-align: right;
  font-size: 11.5px;
  color: #404040;
}

.items-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
  margin-bottom: 16px;
}

.items-table th,
.items-table td {
  border: 1px solid #d4d4d4;
  padding: 7px 9px;
  text-align: left;
}

.items-table th {
  background: #f3f3f3;
  font-weight: 700;
  font-size: 11.5px;
  text-transform: uppercase;
}

.text-right {
  text-align: right !important;
}

.totals-section {
  display: grid;
  grid-template-columns: 1.3fr 1fr;
  gap: 16px;
  align-items: start;
}

.notes-box {
  border: 1px solid #e5e5e5;
  padding: 8px 10px;
  font-size: 12px;
  margin-bottom: 10px;
}

.notes-box p {
  margin: 4px 0 0;
}

.words-box {
  font-size: 12px;
  color: #262626;
}

.totals-box {
  border: 1.5px solid #171717;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
}

.tot-row {
  display: flex;
  justify-content: space-between;
}

.tot-row.grand {
  font-size: 14.5px;
  border-bottom: 1px solid #d4d4d4;
  padding-bottom: 6px;
}

.tot-row.grand.no-border {
  border-bottom: none;
  padding-bottom: 0;
}

.blank-price-cell {
  min-height: 24px;
}

.tot-row.remaining {
  border-top: 1px solid #171717;
  padding-top: 6px;
  font-size: 13.5px;
}

.signatures-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 20px;
  margin-top: 22px;
}

.sig-box {
  border: 1px solid #d4d4d4;
  padding: 10px;
  text-align: center;
}

.sig-title {
  font-size: 11.5px;
  font-weight: 700;
  color: #404040;
}

.sig-space {
  height: 68px;
}

.doc-footer {
  margin-top: 18px;
  padding-top: 8px;
  border-top: 1px solid #e5e5e5;
  display: flex;
  justify-content: space-between;
  font-size: 10.5px;
  color: #737373;
}

@media print {
  .no-print {
    display: none !important;
  }
  .a4-sheet {
    border: none;
    padding: 0;
  }
}
</style>
