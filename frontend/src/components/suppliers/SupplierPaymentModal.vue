<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import type { Supplier, Purchase, SupplierPayment } from '../../types';
import { supplierService } from '../../services/supplier.service';
import { formatCurrency, formatDate } from '../../utils/formatters';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';
import AppSupplierCombobox from '../common/AppSupplierCombobox.vue';

interface Props {
  modelValue: boolean;
  supplier?: Supplier | null;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void;
  (e: 'saved', payment: SupplierPayment): void;
}>();

const selectedSupplierId = ref<number | null>(null);
const amount = ref<number>(0);
const paymentMethod = ref<string>('CASH');
const referenceNumber = ref('');
const notes = ref('');
const paymentDate = ref(new Date().toISOString().split('T')[0]);

const unpaidPurchases = ref<Purchase[]>([]);
const allocations = ref<Record<number, number>>({});
const loadingPurchases = ref(false);
const submitting = ref(false);
const errorMessage = ref('');

const totalAllocated = computed(() => {
  return Object.values(allocations.value).reduce((sum, val) => sum + (Number(val) || 0), 0);
});

const unallocatedRemainder = computed(() => {
  return Math.max(0, (amount.value || 0) - totalAllocated.value);
});

watch(
  () => props.modelValue,
  async (isOpen) => {
    if (isOpen) {
      errorMessage.value = '';
      submitting.value = false;
      amount.value = 0;
      paymentMethod.value = 'CASH';
      referenceNumber.value = '';
      notes.value = '';
      paymentDate.value = new Date().toISOString().split('T')[0];
      allocations.value = {};

      if (props.supplier) {
        selectedSupplierId.value = props.supplier.id;
        await fetchUnpaidPurchases(props.supplier.id);
      } else {
        selectedSupplierId.value = null;
        unpaidPurchases.value = [];
      }
    }
  }
);

watch(selectedSupplierId, async (newId) => {
  if (newId) {
    await fetchUnpaidPurchases(newId);
  } else {
    unpaidPurchases.value = [];
    allocations.value = {};
  }
});

async function fetchUnpaidPurchases(supplierId: number) {
  loadingPurchases.value = true;
  allocations.value = {};
  try {
    const res = await supplierService.getSupplierPurchases(supplierId, { limit: 100 });
    unpaidPurchases.value = res.items.filter(
      (p: Purchase) =>
        p.status === 'COMPLETED' &&
        (p.paymentStatus === 'UNPAID' || p.paymentStatus === 'PARTIALLY_PAID')
    );
  } catch (err) {
    console.error('Failed to load unpaid purchases', err);
  } finally {
    loadingPurchases.value = false;
  }
}

function autoAllocateFifo() {
  allocations.value = {};
  let remaining = Number(amount.value) || 0;
  if (remaining <= 0) return;

  const sorted = [...unpaidPurchases.value].sort(
    (a, b) => new Date(a.purchaseDate).getTime() - new Date(b.purchaseDate).getTime()
  );

  for (const pur of sorted) {
    const remToPay = pur.remainingAmount !== undefined ? pur.remainingAmount : pur.totalAmount - (pur.paidAmount || 0);
    if (remToPay <= 0) continue;

    const alloc = Math.min(remaining, remToPay);
    allocations.value[pur.id] = Math.round(alloc * 100) / 100;
    remaining = Math.round((remaining - alloc) * 100) / 100;
    if (remaining <= 0) break;
  }
}

function clearAllocations() {
  allocations.value = {};
}

async function submitPayment() {
  errorMessage.value = '';
  if (!selectedSupplierId.value) {
    errorMessage.value = 'Veuillez sélectionner un fournisseur.';
    return;
  }
  if (!amount.value || amount.value <= 0) {
    errorMessage.value = 'Le montant du versement doit être supérieur à 0 DZD.';
    return;
  }
  if (totalAllocated.value > amount.value + 0.01) {
    errorMessage.value = `Le montant alloué (${formatCurrency(totalAllocated.value)}) dépasse le versement (${formatCurrency(amount.value)}).`;
    return;
  }

  const allocList = Object.entries(allocations.value)
    .filter(([_, val]) => Number(val) > 0)
    .map(([purchaseId, val]) => ({
      purchaseId: Number(purchaseId),
      amount: Number(val),
    }));

  submitting.value = true;
  try {
    const payload = {
      supplierId: selectedSupplierId.value,
      amount: Number(amount.value),
      paymentMethod: paymentMethod.value,
      referenceNumber: referenceNumber.value.trim() || undefined,
      paymentDate: paymentDate.value,
      notes: notes.value.trim() || undefined,
      allocations: allocList.length > 0 ? allocList : undefined,
    };

    const res = await supplierService.createPayment(payload);
    emit('saved', res);
    emit('update:modelValue', false);
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || err.message || "Erreur lors de l'enregistrement du versement";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    title="Enregistrer un Versement Fournisseur"
    max-width="700px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="payment-form">
      <div v-if="errorMessage" class="error-banner">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        <span>{{ errorMessage }}</span>
      </div>

      <!-- Supplier Selection -->
      <div class="form-section">
        <label class="form-label">Fournisseur *</label>
        <div v-if="props.supplier" class="supplier-fixed-card">
          <div class="supplier-fixed-info">
            <span class="supplier-code font-mono">{{ props.supplier.code }}</span>
            <strong class="supplier-name">{{ props.supplier.name }}</strong>
            <span v-if="props.supplier.phone" class="supplier-phone">{{ props.supplier.phone }}</span>
          </div>
          <div class="supplier-fixed-balance">
            <span class="balance-label">Solde actuel :</span>
            <strong
              :class="[
                'balance-val font-mono',
                props.supplier.currentBalance > 0 ? 'debt' : props.supplier.currentBalance < 0 ? 'credit' : 'settled',
              ]"
            >
              {{ formatCurrency(props.supplier.currentBalance) }}
            </strong>
          </div>
        </div>
        <AppSupplierCombobox
          v-else
          v-model="selectedSupplierId"
          :exclude-default="true"
          placeholder="Rechercher un fournisseur nominatif..."
        />
      </div>

      <!-- Payment Main Details -->
      <div class="form-grid-3">
        <div class="form-group">
          <label class="form-label">Montant Versé (DZD) *</label>
          <div class="amount-input-wrap">
            <input
              v-model.number="amount"
              type="number"
              min="1"
              step="any"
              placeholder="0.00"
              class="form-input amount-input"
            />
            <span class="currency-tag">DZD</span>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Mode de Règlement *</label>
          <select v-model="paymentMethod" class="form-select">
            <option value="CASH">Espèces</option>
            <option value="CHECK">Chèque Bancaire</option>
            <option value="BANK_TRANSFER">Virement Bancaire</option>
            <option value="CARD">Carte Bancaire</option>
          </select>
        </div>

        <div class="form-group">
          <label class="form-label">Date du Règlement</label>
          <input v-model="paymentDate" type="date" class="form-input" />
        </div>
      </div>

      <div class="form-grid-2">
        <div class="form-group">
          <label class="form-label">N° Chèque / Réf. Virement (Optionnel)</label>
          <input v-model="referenceNumber" type="text" placeholder="Ex: CHQ-123456 ou VIR-2026" class="form-input" />
        </div>
        <div class="form-group">
          <label class="form-label">Remarques (Optionnel)</label>
          <input v-model="notes" type="text" placeholder="Ex: Règlement partiel livraison" class="form-input" />
        </div>
      </div>

      <!-- Purchase Allocations -->
      <div v-if="selectedSupplierId" class="allocations-section">
        <div class="allocations-header">
          <div>
            <h4 class="allocations-title">Allocation aux Bons d'Achat Impayés</h4>
            <p class="allocations-subtitle">
              Affecter ce versement à des achats précis ou laisser en avance libre sur le compte fournisseur.
            </p>
          </div>
          <div v-if="unpaidPurchases.length > 0" class="allocations-actions">
            <AppButton size="sm" variant="ghost" @click="autoAllocateFifo">Auto (FIFO)</AppButton>
            <AppButton size="sm" variant="ghost" @click="clearAllocations">Effacer</AppButton>
          </div>
        </div>

        <div v-if="loadingPurchases" class="alloc-loading">Chargement des achats impayés...</div>

        <div v-else-if="unpaidPurchases.length === 0" class="alloc-empty">
          Aucun bon d'achat impayé pour ce fournisseur. Le versement sera enregistré comme avance sur compte.
        </div>

        <div v-else class="alloc-table-wrap">
          <table class="alloc-table">
            <thead>
              <tr>
                <th>Bon d'Achat</th>
                <th>Date</th>
                <th class="text-right">Total</th>
                <th class="text-right">Reste Dû</th>
                <th class="text-right" style="width: 145px;">Montant Alloué</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="pur in unpaidPurchases" :key="pur.id">
                <td>
                  <strong>{{ pur.purchaseNumber }}</strong>
                  <span v-if="pur.supplierInvoiceNumber" class="sub-ref">BL: {{ pur.supplierInvoiceNumber }}</span>
                </td>
                <td class="font-mono text-caption">{{ formatDate(pur.purchaseDate) }}</td>
                <td class="text-right font-mono">{{ formatCurrency(pur.totalAmount) }}</td>
                <td class="text-right font-mono text-danger">
                  {{ formatCurrency(pur.remainingAmount ?? pur.totalAmount - (pur.paidAmount || 0)) }}
                </td>
                <td class="text-right">
                  <input
                    v-model.number="allocations[pur.id]"
                    type="number"
                    min="0"
                    :max="pur.remainingAmount ?? pur.totalAmount - (pur.paidAmount || 0)"
                    step="any"
                    placeholder="0.00"
                    class="alloc-input"
                  />
                </td>
              </tr>
            </tbody>
          </table>

          <div class="alloc-summary">
            <span>Alloué : <strong class="font-mono">{{ formatCurrency(totalAllocated) }}</strong></span>
            <span>Non alloué (Avance / Libre) : <strong class="font-mono">{{ formatCurrency(unallocatedRemainder) }}</strong></span>
          </div>
        </div>
      </div>
    </div>

    <template #footer>
      <AppButton variant="secondary" :disabled="submitting" @click="emit('update:modelValue', false)">
        Annuler
      </AppButton>
      <AppButton variant="primary" :loading="submitting" @click="submitPayment">
        Enregistrer le Versement
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.payment-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.error-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 10px 12px;
  border-radius: 6px;
  font-size: 13px;
}

.form-section,
.form-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.form-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}

.form-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}

.form-label {
  font-size: 12.5px;
  font-weight: 600;
  color: #404040;
}

.form-input,
.form-select {
  padding: 8px 10px;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  font-size: 13.5px;
  background: #ffffff;
  color: #171717;
}

.amount-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.amount-input {
  width: 100%;
  padding-right: 46px;
  font-weight: 700;
}

.currency-tag {
  position: absolute;
  right: 10px;
  font-size: 11.5px;
  font-weight: 700;
  color: #737373;
}

.supplier-fixed-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: #fafafa;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  flex-wrap: wrap;
  gap: 8px;
}

.supplier-fixed-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.supplier-code {
  font-size: 12px;
  background: #e5e5e5;
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 600;
}

.supplier-phone {
  font-size: 12px;
  color: #737373;
}

.supplier-fixed-balance {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.balance-val.debt {
  color: #b91c1c;
}

.balance-val.credit {
  color: #15803d;
}

.allocations-section {
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  padding: 12px;
  background: #fafafa;
}

.allocations-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}

.allocations-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  color: #171717;
}

.allocations-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: #737373;
}

.allocations-actions {
  display: flex;
  gap: 6px;
}

.alloc-loading,
.alloc-empty {
  padding: 12px;
  font-size: 12.5px;
  color: #525252;
  background: #ffffff;
  border: 1px dashed #d4d4d4;
  border-radius: 6px;
  text-align: center;
}

.alloc-table-wrap {
  background: #ffffff;
  border: 1px solid #e5e5e5;
  border-radius: 6px;
  overflow: hidden;
}

.alloc-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.alloc-table th,
.alloc-table td {
  padding: 8px 10px;
  border-bottom: 1px solid #f0f0f0;
  text-align: left;
}

.alloc-table th {
  background: #f5f5f5;
  font-weight: 600;
  color: #525252;
}

.text-right {
  text-align: right !important;
}

.text-danger {
  color: #b91c1c;
}

.sub-ref {
  display: block;
  font-size: 11px;
  color: #737373;
}

.alloc-input {
  width: 125px;
  padding: 5px 8px;
  border: 1px solid #d4d4d4;
  border-radius: 4px;
  text-align: right;
  font-size: 12.5px;
}

.alloc-summary {
  display: flex;
  justify-content: space-between;
  padding: 8px 12px;
  background: #f9fafb;
  font-size: 12.5px;
  color: #404040;
}
</style>
