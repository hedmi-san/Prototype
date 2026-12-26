<script setup lang="ts">
import { computed, onMounted } from 'vue';
import type { SupplierPayment } from '../../types';
import { useCompanyStore } from '../../stores/company.store';
import { formatCurrency, formatDateTime, amountInFrenchWords } from '../../utils/formatters';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';

interface Props {
  modelValue: boolean;
  payment: SupplierPayment | null;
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

const methodLabel = computed(() => {
  switch (props.payment?.paymentMethod) {
    case 'CHECK':
      return 'Chèque Bancaire';
    case 'BANK_TRANSFER':
      return 'Virement Bancaire';
    case 'CARD':
      return 'Carte Bancaire';
    default:
      return 'Espèces';
  }
});

const amountWords = computed(() => {
  if (!props.payment?.amount) return '';
  return amountInFrenchWords(props.payment.amount);
});

const printTimestamp = computed(() => formatDateTime(new Date(), false));

function handlePrint() {
  window.print();
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    title="Reçu de Versement Fournisseur"
    max-width="860px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="receipt-doc-wrapper">
      <div class="doc-toolbar no-print">
        <div class="toolbar-info">
          <span class="toolbar-tag">Pièce de Règlement Fournisseur</span>
          <span class="font-mono text-muted">{{ payment?.paymentNumber }}</span>
        </div>
        <div class="toolbar-actions">
          <AppButton variant="secondary" size="sm" @click="emit('update:modelValue', false)">
            Fermer
          </AppButton>
          <AppButton variant="primary" size="sm" @click="handlePrint">
            Imprimer Reçu de Versement
          </AppButton>
        </div>
      </div>

      <div v-if="payment" class="a4-sheet printable-doc-target">
        <header class="doc-header">
          <div class="company-block">
            <h1 class="company-name">{{ companyStore.legalName }}</h1>
            <p v-if="companyStore.profile.activity" class="company-subtitle">{{ companyStore.profile.activity }}</p>
            <div v-if="companyStore.profile.address || companyStore.profile.phone" class="company-meta">
              <span v-if="companyStore.profile.address">{{ companyStore.profile.address }}</span>
              <span v-if="companyStore.profile.address && companyStore.profile.phone"> | </span>
              <span v-if="companyStore.profile.phone">Tél : {{ companyStore.profile.phone }}</span>
            </div>
          </div>
          <div class="meta-block">
            <div class="doc-badge">
              <span class="badge-label">N° VERSEMENT</span>
              <span class="badge-num font-mono">{{ payment.paymentNumber }}</span>
            </div>
            <div class="meta-row">
              <span>Date :</span>
              <strong class="font-mono">{{ formatDateTime(payment.paymentDate || payment.createdAt, false) }}</strong>
            </div>
            <div class="meta-row">
              <span>Établi par :</span>
              <span>{{ payment.createdByName || 'Système' }}</span>
            </div>
          </div>
        </header>

        <div class="header-line" />

        <div class="doc-title-box">
          <h2 class="doc-title">REÇU DE VERSEMENT FOURNISSEUR</h2>
          <span class="doc-subtitle">Justificatif de règlement compte fournisseur (401)</span>
        </div>

        <div class="details-grid">
          <div class="detail-box">
            <div class="box-title">Fournisseur Bénéficiaire</div>
            <div class="box-content">
              <div class="info-line">
                <span class="info-label">Code :</span>
                <span class="info-value font-mono font-bold">{{ payment.supplierCode || '—' }}</span>
              </div>
              <div class="info-line">
                <span class="info-label">Fournisseur :</span>
                <span class="info-value font-bold">{{ payment.supplierName || '—' }}</span>
              </div>
              <div v-if="payment.supplierPhone" class="info-line">
                <span class="info-label">Téléphone :</span>
                <span class="info-value">{{ payment.supplierPhone }}</span>
              </div>
              <div v-if="payment.supplierAddress" class="info-line">
                <span class="info-label">Adresse :</span>
                <span class="info-value">{{ payment.supplierAddress }}</span>
              </div>
            </div>
          </div>

          <div class="detail-box">
            <div class="box-title">Détails du Règlement</div>
            <div class="box-content">
              <div class="info-line">
                <span class="info-label">Mode de Paiement :</span>
                <span class="info-value font-bold">{{ methodLabel }}</span>
              </div>
              <div v-if="payment.referenceNumber" class="info-line">
                <span class="info-label">Référence :</span>
                <span class="info-value font-mono">{{ payment.referenceNumber }}</span>
              </div>
              <div v-if="payment.notes" class="info-line">
                <span class="info-label">Observation :</span>
                <span class="info-value">{{ payment.notes }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Amount Highlight -->
        <div class="amount-box">
          <div class="amount-main">
            <span class="amount-label">MONTANT VERSÉ</span>
            <span class="amount-value font-mono">{{ formatCurrency(payment.amount) }}</span>
          </div>
          <div v-if="amountWords" class="amount-words">
            Arrêté le présent reçu à la somme de : <strong>{{ amountWords }}</strong>
          </div>
        </div>

        <!-- Allocated Purchases -->
        <div v-if="payment.allocations && payment.allocations.length > 0" class="alloc-block">
          <h3 class="block-heading">Imputation aux Bons d'Achat</h3>
          <table class="doc-table">
            <thead>
              <tr>
                <th>N° Bon d'Achat</th>
                <th>Réf. Fournisseur</th>
                <th class="text-right">Total Achat</th>
                <th class="text-right">Montant Imputé</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(alloc, idx) in payment.allocations" :key="alloc.id || idx">
                <td class="font-mono font-bold">{{ alloc.purchaseNumber }}</td>
                <td class="font-mono">{{ alloc.supplierInvoiceNumber || '—' }}</td>
                <td class="text-right font-mono">{{ formatCurrency(alloc.purchaseTotal) }}</td>
                <td class="text-right font-mono font-bold">{{ formatCurrency(alloc.allocatedAmount) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Account Balance Snapshot -->
        <div v-if="payment.previousBalance !== null && payment.previousBalance !== undefined" class="balance-summary">
          <div class="bal-item">
            <span>Ancien Solde Fournisseur :</span>
            <strong class="font-mono">{{ formatCurrency(payment.previousBalance) }}</strong>
          </div>
          <div class="bal-item">
            <span>Versement Effectué (Débit) :</span>
            <strong class="font-mono">- {{ formatCurrency(payment.amount) }}</strong>
          </div>
          <div class="bal-item total">
            <span>Nouveau Solde Fournisseur :</span>
            <strong class="font-mono">
              {{ formatCurrency(payment.newBalance ?? 0) }}
              <small v-if="(payment.newBalance ?? 0) > 0">(Dette)</small>
              <small v-else-if="(payment.newBalance ?? 0) < 0">(Avance)</small>
              <small v-else>(Soldé)</small>
            </strong>
          </div>
        </div>

        <!-- Signatures -->
        <div class="signatures-grid">
          <div class="sig-box">
            <div class="sig-title">Cachet & Signature de l'Entreprise</div>
            <div class="sig-space" />
          </div>
          <div class="sig-box">
            <div class="sig-title">Signature du Fournisseur (Reçu pour acquit)</div>
            <div class="sig-space" />
          </div>
        </div>

        <footer class="doc-footer">
          <span>Document généré le {{ printTimestamp }}</span>
          <span class="font-mono">{{ payment.paymentNumber }}</span>
        </footer>
      </div>
    </div>
  </AppModal>
</template>

<style scoped>
.receipt-doc-wrapper {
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
  font-family: 'Inter', -apple-system, sans-serif;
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

.company-subtitle {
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
  font-size: 13.5px;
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

.doc-title-box {
  text-align: center;
  margin-bottom: 18px;
}

.doc-title {
  margin: 0;
  font-size: 16px;
  font-weight: 800;
  letter-spacing: 0.04em;
}

.doc-subtitle {
  font-size: 12px;
  color: #525252;
}

.details-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 14px;
  margin-bottom: 16px;
}

.detail-box {
  border: 1px solid #d4d4d4;
  border-radius: 4px;
  overflow: hidden;
}

.box-title {
  background: #f3f3f3;
  padding: 6px 10px;
  font-size: 11.5px;
  font-weight: 700;
  text-transform: uppercase;
  border-bottom: 1px solid #d4d4d4;
}

.box-content {
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
}

.info-line {
  display: flex;
  gap: 6px;
}

.info-label {
  color: #525252;
  min-width: 110px;
}

.amount-box {
  border: 2px solid #171717;
  padding: 14px 16px;
  margin-bottom: 16px;
  background: #fafafa;
}

.amount-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.amount-label {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.amount-value {
  font-size: 20px;
  font-weight: 800;
}

.amount-words {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed #a3a3a3;
  font-size: 12px;
}

.alloc-block {
  margin-bottom: 16px;
}

.block-heading {
  margin: 0 0 6px;
  font-size: 12.5px;
  font-weight: 700;
  text-transform: uppercase;
}

.doc-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

.doc-table th,
.doc-table td {
  border: 1px solid #d4d4d4;
  padding: 6px 8px;
  text-align: left;
}

.doc-table th {
  background: #f3f3f3;
  font-weight: 700;
}

.text-right {
  text-align: right !important;
}

.balance-summary {
  border: 1px solid #d4d4d4;
  padding: 10px 14px;
  margin-bottom: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
}

.bal-item {
  display: flex;
  justify-content: space-between;
}

.bal-item.total {
  border-top: 1px solid #171717;
  padding-top: 6px;
  margin-top: 4px;
  font-size: 13.5px;
}

.signatures-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 20px;
  margin-top: 20px;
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
  height: 70px;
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
