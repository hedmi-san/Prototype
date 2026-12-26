<script setup lang="ts">
import { computed, onMounted } from 'vue';
import type { SupplierRefund } from '../../types';
import { useCompanyStore } from '../../stores/company.store';
import { formatCurrency, formatDateTime, amountInFrenchWords } from '../../utils/formatters';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';

interface Props {
  modelValue: boolean;
  refund: SupplierRefund | null;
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

const amountWords = computed(() => {
  if (!props.refund?.amount) return '';
  return amountInFrenchWords(props.refund.amount);
});

const printTimestamp = computed(() => formatDateTime(new Date(), false));

function handlePrint() {
  window.print();
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    title="Bon de Décharge - Remboursement d'Avance Fournisseur"
    max-width="850px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="refund-doc-wrapper">
      <div class="doc-toolbar no-print">
        <div class="toolbar-info">
          <span class="toolbar-tag">Document Officiel de Caisse</span>
          <span class="font-mono text-muted">{{ refund?.refundNumber }}</span>
        </div>
        <div class="toolbar-actions">
          <AppButton variant="secondary" size="sm" @click="emit('update:modelValue', false)">
            Fermer
          </AppButton>
          <AppButton variant="primary" size="sm" @click="handlePrint">
            Imprimer Bon de Décharge
          </AppButton>
        </div>
      </div>

      <div v-if="refund" class="a4-sheet printable-doc-target">
        <header class="doc-header">
          <div>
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
              <span class="badge-label">N° DE DÉCHARGE</span>
              <span class="badge-num font-mono">{{ refund.refundNumber }}</span>
            </div>
            <div class="meta-row">
              <span>Date :</span>
              <strong class="font-mono">{{ formatDateTime(refund.createdAt, false) }}</strong>
            </div>
            <div class="meta-row">
              <span>Enregistré par :</span>
              <span>{{ refund.createdByName || 'Caisse' }}</span>
            </div>
          </div>
        </header>

        <div class="header-line" />

        <div class="doc-title-box">
          <h2 class="doc-title">BON DE DÉCHARGE — RESTITUTION D'AVANCE FOURNISSEUR</h2>
          <span class="doc-subtitle">Encaissement espèces en restitution d'avance sur compte fournisseur (401)</span>
        </div>

        <div class="details-grid">
          <div class="detail-box">
            <div class="box-title">Fournisseur</div>
            <div class="box-content">
              <div class="info-line">
                <span class="info-label">Code :</span>
                <span class="font-mono font-bold">{{ refund.supplierCode }}</span>
              </div>
              <div class="info-line">
                <span class="info-label">Nom :</span>
                <span class="font-bold">{{ refund.supplierName }}</span>
              </div>
              <div v-if="refund.supplierPhone" class="info-line">
                <span class="info-label">Téléphone :</span>
                <span>{{ refund.supplierPhone }}</span>
              </div>
              <div v-if="refund.supplierAddress" class="info-line">
                <span class="info-label">Adresse :</span>
                <span>{{ refund.supplierAddress }}</span>
              </div>
            </div>
          </div>

          <div class="detail-box">
            <div class="box-title">Modalités</div>
            <div class="box-content">
              <div class="info-line">
                <span class="info-label">Mode :</span>
                <span class="font-bold">ESPÈCES (Caisse)</span>
              </div>
              <div class="info-line">
                <span class="info-label">Écriture :</span>
                <span>Crédit Compte Fournisseur (Diminution avance)</span>
              </div>
              <div v-if="refund.notes" class="info-line">
                <span class="info-label">Motif :</span>
                <span>{{ refund.notes }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="amount-box">
          <div class="amount-main">
            <span class="amount-label">MONTANT REMBOURSÉ EN ESPÈCES</span>
            <span class="amount-value font-mono">{{ formatCurrency(refund.amount) }}</span>
          </div>
          <div v-if="amountWords" class="amount-words">
            Arrêté le présent bon de décharge à la somme de : <strong>{{ amountWords }}</strong>
          </div>
        </div>

        <div v-if="refund.priorBalance !== null && refund.priorBalance !== undefined" class="balance-summary">
          <div class="bal-item">
            <span>Solde avant remboursement :</span>
            <strong class="font-mono">{{ formatCurrency(refund.priorBalance) }}</strong>
          </div>
          <div class="bal-item">
            <span>Montant restitué :</span>
            <strong class="font-mono">+ {{ formatCurrency(refund.amount) }}</strong>
          </div>
          <div class="bal-item total">
            <span>Nouveau solde fournisseur :</span>
            <strong class="font-mono">{{ formatCurrency(refund.newBalance ?? 0) }}</strong>
          </div>
        </div>

        <div class="signatures-grid">
          <div class="sig-box">
            <div class="sig-title">Signature du Responsable Caisse</div>
            <div class="sig-space" />
          </div>
          <div class="sig-box">
            <div class="sig-title">Cachet & Signature du Fournisseur</div>
            <div class="sig-space" />
          </div>
        </div>

        <footer class="doc-footer">
          <span>Document généré le {{ printTimestamp }}</span>
          <span class="font-mono">{{ refund.refundNumber }}</span>
        </footer>
      </div>
    </div>
  </AppModal>
</template>

<style scoped>
.refund-doc-wrapper {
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
  font-size: 15.5px;
  font-weight: 800;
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
  min-width: 90px;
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
