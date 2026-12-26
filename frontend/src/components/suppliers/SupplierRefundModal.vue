<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import type { Supplier, SupplierDetail, SupplierRefund } from '../../types';
import { supplierService } from '../../services/supplier.service';
import { formatCurrency } from '../../utils/formatters';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';

interface Props {
  modelValue: boolean;
  supplier?: Supplier | SupplierDetail | null;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void;
  (e: 'saved', refund: SupplierRefund): void;
}>();

const amount = ref<number>(0);
const notes = ref('');
const submitting = ref(false);
const errorMessage = ref('');

const currentBalance = computed(() => Number(props.supplier?.currentBalance || 0));
const hasAdvance = computed(() => currentBalance.value < 0);
const availableAdvance = computed(() => (hasAdvance.value ? Math.abs(currentBalance.value) : 0));
const remainingAdvance = computed(() => Math.max(0, availableAdvance.value - (amount.value || 0)));
const isAmountExceeded = computed(() => (amount.value || 0) > availableAdvance.value + 0.001);

const isValid = computed(() => {
  return (
    hasAdvance.value &&
    (amount.value || 0) > 0 &&
    !isAmountExceeded.value &&
    !props.supplier?.isDefault &&
    !submitting.value
  );
});

watch(
  () => props.modelValue,
  (isOpen) => {
    if (isOpen) {
      errorMessage.value = '';
      submitting.value = false;
      notes.value = '';
      amount.value = availableAdvance.value > 0 ? availableAdvance.value : 0;
    }
  }
);

function handleSetFullAdvance() {
  amount.value = availableAdvance.value;
  errorMessage.value = '';
}

async function handleSubmit() {
  if (!props.supplier?.id) {
    errorMessage.value = 'Fournisseur introuvable';
    return;
  }
  if (!isValid.value) {
    if (isAmountExceeded.value) {
      errorMessage.value = `Le montant ne peut pas dépasser l'avance disponible (${formatCurrency(availableAdvance.value)}).`;
    } else if ((amount.value || 0) <= 0) {
      errorMessage.value = 'Veuillez saisir un montant supérieur à 0 DZD.';
    }
    return;
  }

  submitting.value = true;
  errorMessage.value = '';

  try {
    const refund = await supplierService.refundSupplierAdvance(props.supplier.id, {
      amount: Number(amount.value),
      notes: notes.value.trim(),
    });
    emit('saved', refund);
    emit('update:modelValue', false);
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || err.message || "Erreur lors de l'enregistrement du remboursement";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    title="Remboursement d'Avance Fournisseur (Espèces)"
    max-width="560px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="refund-modal-body">
      <div v-if="errorMessage" class="error-alert">{{ errorMessage }}</div>

      <div v-if="!hasAdvance" class="warning-banner">
        <strong>Aucune avance disponible</strong>
        <p>Ce fournisseur ne dispose d'aucun solde d'avance récupérable (solde actuel : {{ formatCurrency(currentBalance) }}).</p>
      </div>

      <div v-else class="advance-banner">
        <div>
          <span class="sup-code font-mono">{{ props.supplier?.code }}</span>
          <strong class="sup-name">{{ props.supplier?.name }}</strong>
        </div>
        <div class="advance-pill">
          <span>Avance Disponible</span>
          <strong class="font-mono">{{ formatCurrency(availableAdvance) }}</strong>
        </div>
      </div>

      <form v-if="hasAdvance" class="refund-form" @submit.prevent="handleSubmit">
        <div class="form-group">
          <div class="label-row">
            <label class="form-label">Montant Remboursé par le Fournisseur (Espèces) *</label>
            <button type="button" class="quick-btn" @click="handleSetFullAdvance">
              Tout récupérer ({{ formatCurrency(availableAdvance) }})
            </button>
          </div>
          <div class="amount-input-wrap">
            <input
              v-model.number="amount"
              type="number"
              min="1"
              :max="availableAdvance"
              step="any"
              class="form-input amount-input"
              required
            />
            <span class="currency-tag">DZD</span>
          </div>
          <p v-if="isAmountExceeded" class="input-error">
            Le montant dépasse l'avance disponible ({{ formatCurrency(availableAdvance) }}).
          </p>
        </div>

        <div class="form-group">
          <label class="form-label">Motif / Remarques (Optionnel)</label>
          <textarea
            v-model="notes"
            rows="2"
            class="form-input"
            placeholder="Ex: Restitution d'avance suite annulation ou trop-versé..."
          ></textarea>
        </div>

        <div class="projection-card">
          <div class="proj-row">
            <span>Avance disponible avant :</span>
            <span class="font-mono text-success">{{ formatCurrency(availableAdvance) }}</span>
          </div>
          <div class="proj-row">
            <span>Montant remboursé en espèces :</span>
            <span class="font-mono text-danger">- {{ formatCurrency(amount || 0) }}</span>
          </div>
          <div class="proj-divider" />
          <div class="proj-row total">
            <strong>Avance restante après opération :</strong>
            <strong class="font-mono">{{ formatCurrency(remainingAdvance) }}</strong>
          </div>
        </div>

        <div class="modal-actions">
          <AppButton type="button" variant="secondary" :disabled="submitting" @click="emit('update:modelValue', false)">
            Annuler
          </AppButton>
          <AppButton type="submit" variant="primary" :loading="submitting" :disabled="!isValid">
            Valider le Remboursement
          </AppButton>
        </div>
      </form>
    </div>
  </AppModal>
</template>

<style scoped>
.refund-modal-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.error-alert {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 10px 12px;
  border-radius: 6px;
  font-size: 13px;
}

.warning-banner {
  background: #fffbeb;
  border: 1px solid #fde68a;
  color: #92400e;
  padding: 12px;
  border-radius: 8px;
  font-size: 13px;
}

.warning-banner p {
  margin: 4px 0 0;
}

.advance-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 8px;
  gap: 10px;
}

.sup-code {
  font-size: 11.5px;
  background: #dcfce7;
  color: #166534;
  padding: 2px 6px;
  border-radius: 4px;
  margin-right: 8px;
}

.advance-pill {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  font-size: 12px;
  color: #166534;
}

.advance-pill strong {
  font-size: 15px;
}

.refund-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.form-label {
  font-size: 12.5px;
  font-weight: 600;
  color: #404040;
}

.quick-btn {
  background: none;
  border: none;
  color: #171717;
  text-decoration: underline;
  font-size: 12px;
  cursor: pointer;
}

.amount-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.form-input {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  font-size: 13.5px;
  font-family: inherit;
}

.amount-input {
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

.input-error {
  margin: 0;
  font-size: 12px;
  color: #dc2626;
}

.projection-card {
  background: #fafafa;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
}

.proj-row {
  display: flex;
  justify-content: space-between;
}

.proj-divider {
  border-top: 1px solid #e5e5e5;
  margin: 2px 0;
}

.text-success {
  color: #15803d;
}

.text-danger {
  color: #b91c1c;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}
</style>
