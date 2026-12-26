<script setup lang="ts">
import { computed, onMounted } from 'vue';
import type { Purchase } from '../../types';
import { useCompanyStore } from '../../stores/company.store';
import { formatDateTime, formatNumber } from '../../utils/formatters';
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

const totalUnits = computed(() => {
  if (!props.purchase?.items) return 0;
  return props.purchase.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
});

const totalCartons = computed(() => {
  if (!props.purchase?.items) return 0;
  return props.purchase.items.reduce((sum, item) => {
    const boxSize = Number(item.productBoxSize || 0);
    if (boxSize > 0 && item.quantity > 0) {
      return sum + Math.floor(item.quantity / boxSize);
    }
    return sum;
  }, 0);
});

const printTimestamp = computed(() => formatDateTime(new Date(), false));

function handlePrint() {
  window.print();
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    title="Bon de Réception (Contrôle Physique)"
    max-width="900px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="doc-wrapper">
      <div class="doc-toolbar no-print">
        <div class="toolbar-info">
          <span class="toolbar-tag">Bon de Réception Magasin (Sans Prix)</span>
          <span class="font-mono text-muted">{{ purchase?.purchaseNumber }}</span>
        </div>
        <div class="toolbar-actions">
          <AppButton variant="secondary" size="sm" @click="emit('update:modelValue', false)">
            Fermer
          </AppButton>
          <AppButton variant="primary" size="sm" @click="handlePrint">
            Imprimer Bon de Réception
          </AppButton>
        </div>
      </div>

      <div v-if="purchase" class="a4-sheet printable-doc-target">
        <header class="doc-header">
          <div>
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
              <span class="badge-label">BON DE RÉCEPTION</span>
              <span class="badge-num font-mono">BR-{{ purchase.purchaseNumber.replace(/^ACH-/, '') }}</span>
            </div>
            <div class="meta-row">
              <span>N° Achat interne :</span>
              <strong class="font-mono">{{ purchase.purchaseNumber }}</strong>
            </div>
            <div v-if="purchase.supplierInvoiceNumber" class="meta-row">
              <span>BL / Facture Fourn. :</span>
              <strong class="font-mono">{{ purchase.supplierInvoiceNumber }}</strong>
            </div>
            <div class="meta-row">
              <span>Date Réception :</span>
              <strong class="font-mono">{{ formatDateTime(purchase.purchaseDate || purchase.createdAt, false) }}</strong>
            </div>
          </div>
        </header>

        <div class="header-line" />

        <div class="supplier-box">
          <div class="box-title">Origine / Fournisseur</div>
          <div class="supplier-content">
            <div>
              <strong>{{ purchase.supplierName }}</strong>
              <span v-if="purchase.supplierCode" class="font-mono code-tag">({{ purchase.supplierCode }})</span>
            </div>
            <div v-if="purchase.supplierPhone || purchase.supplierAddress" class="sub-line">
              <span v-if="purchase.supplierPhone">Tél : {{ purchase.supplierPhone }}</span>
              <span v-if="purchase.supplierPhone && purchase.supplierAddress"> — </span>
              <span v-if="purchase.supplierAddress">{{ purchase.supplierAddress }}</span>
            </div>
          </div>
        </div>

        <!-- Physical Items Received Table (No Unit Prices) -->
        <table class="items-table">
          <thead>
            <tr>
              <th style="width: 36px;">#</th>
              <th>Référence</th>
              <th>Désignation</th>
              <th class="text-center">Unité</th>
              <th class="text-center">Colisage</th>
              <th class="text-right">Cartons</th>
              <th class="text-right">Quantité Reçue</th>
              <th class="text-center" style="width: 75px;">Contrôle</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, idx) in purchase.items" :key="item.id || idx">
              <td class="font-mono">{{ idx + 1 }}</td>
              <td class="font-mono font-bold">{{ item.productReference }}</td>
              <td>{{ item.productName }}</td>
              <td class="text-center">{{ item.productUnit || 'PIECE' }}</td>
              <td class="text-center font-mono">{{ item.productBoxSize ? `${item.productBoxSize} / ctn` : '—' }}</td>
              <td class="text-right font-mono">
                {{ item.productBoxSize && item.productBoxSize > 0 ? formatNumber(Math.floor(item.quantity / item.productBoxSize)) : '—' }}
              </td>
              <td class="text-right font-mono font-bold">{{ formatNumber(item.quantity) }}</td>
              <td class="text-center check-box-cell">[ &nbsp;&nbsp; ]</td>
            </tr>
          </tbody>
        </table>

        <!-- Quantity Summary Bar -->
        <div class="summary-bar">
          <div>
            <span>Lignes reçues :</span>
            <strong class="font-mono">{{ purchase.items.length }}</strong>
          </div>
          <div>
            <span>Total Cartons :</span>
            <strong class="font-mono">{{ formatNumber(totalCartons) }}</strong>
          </div>
          <div>
            <span>Total Unités Reçues :</span>
            <strong class="font-mono">{{ formatNumber(totalUnits) }}</strong>
          </div>
        </div>

        <div v-if="purchase.notes" class="notes-box">
          <strong>Remarques / Réserves :</strong> {{ purchase.notes }}
        </div>

        <!-- Verification & Signature Blocks -->
        <div class="signatures-grid">
          <div class="sig-box">
            <div class="sig-title">Magasinier / Réceptionnaire</div>
            <div class="sig-sub">Nom, Date & Signature (Conformité vérifiée)</div>
            <div class="sig-space" />
          </div>
          <div class="sig-box">
            <div class="sig-title">Livreur / Représentant Fournisseur</div>
            <div class="sig-sub">Nom, Cachet & Signature</div>
            <div class="sig-space" />
          </div>
        </div>

        <footer class="doc-footer">
          <span>Imprimé le {{ printTimestamp }} — Réception enregistrée par {{ purchase.createdByName || purchase.userName || 'Système' }}</span>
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

.supplier-content {
  padding: 10px 12px;
  font-size: 12.5px;
}

.code-tag {
  margin-left: 6px;
  color: #525252;
}

.sub-line {
  margin-top: 3px;
  color: #525252;
  font-size: 12px;
}

.items-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  margin-bottom: 14px;
}

.items-table th,
.items-table td {
  border: 1px solid #d4d4d4;
  padding: 7px 8px;
  text-align: left;
}

.items-table th {
  background: #f3f3f3;
  font-weight: 700;
  font-size: 11px;
  text-transform: uppercase;
}

.text-right {
  text-align: right !important;
}

.text-center {
  text-align: center !important;
}

.check-box-cell {
  font-family: monospace;
  color: #525252;
}

.summary-bar {
  display: flex;
  justify-content: space-between;
  border: 1.5px solid #171717;
  background: #fafafa;
  padding: 10px 14px;
  font-size: 13px;
  margin-bottom: 14px;
}

.summary-bar strong {
  margin-left: 6px;
}

.notes-box {
  border: 1px solid #d4d4d4;
  padding: 8px 10px;
  font-size: 12px;
  margin-bottom: 14px;
}

.signatures-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 20px;
  margin-top: 18px;
}

.sig-box {
  border: 1px solid #d4d4d4;
  padding: 10px;
  text-align: center;
}

.sig-title {
  font-size: 12px;
  font-weight: 700;
  color: #171717;
}

.sig-sub {
  font-size: 10.5px;
  color: #737373;
  margin-top: 2px;
}

.sig-space {
  height: 75px;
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
