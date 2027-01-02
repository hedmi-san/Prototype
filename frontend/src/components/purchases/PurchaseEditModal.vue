<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import type { Purchase, Product } from '../../types';
import { useProductStore } from '../../stores/product.store';
import { purchaseService } from '../../services/purchase.service';
import { formatCurrency } from '../../utils/formatters';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';
import AppDateTimeInput from '../common/AppDateTimeInput.vue';
import AppProductCombobox from '../common/AppProductCombobox.vue';

interface Props {
  modelValue: boolean;
  purchase: Purchase | null;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  (e: 'update:modelValue', val: boolean): void;
  (e: 'saved'): void;
}>();

const productStore = useProductStore();

interface EditLine {
  _uid: string;
  productId: number | null;
  quantity: number;
  unitPrice: number;
  catalogPurchasePrice: number;
  updateProductPrice: boolean;
  userTouchedCheckbox: boolean;
}

let uidCounter = 0;

const supplierInvoiceNumber = ref('');
const purchaseDate = ref('');
const notes = ref('');
const lines = ref<EditLine[]>([]);
const submitting = ref(false);
const errorMessage = ref('');

function toLocalDateTimeInput(val?: string | null): string {
  if (!val) return '';
  const d = new Date(val);
  if (isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${h}:${min}`;
}

watch(
  () => props.modelValue,
  async (isOpen) => {
    if (isOpen && props.purchase) {
      errorMessage.value = '';
      submitting.value = false;
      if (!productStore.products.length) {
        await productStore.fetchProducts();
      }

      supplierInvoiceNumber.value = props.purchase.supplierInvoiceNumber || '';
      purchaseDate.value = toLocalDateTimeInput(props.purchase.purchaseDate || props.purchase.createdAt);
      notes.value = props.purchase.notes || '';

      lines.value = (props.purchase.items || []).map((item) => {
        const catalogProd = productStore.getProductById(item.productId);
        const catPrice = item.currentProductPurchasePrice ?? catalogProd?.purchasePrice ?? item.unitPrice;
        return {
          _uid: `edit_line_${++uidCounter}`,
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          catalogPurchasePrice: Number(catPrice || 0),
          updateProductPrice: Boolean(item.updateProductPrice),
          userTouchedCheckbox: true,
        };
      });
    }
  }
);

function addLine() {
  lines.value.push({
    _uid: `edit_line_${++uidCounter}`,
    productId: null,
    quantity: 1,
    unitPrice: 0,
    catalogPurchasePrice: 0,
    updateProductPrice: false,
    userTouchedCheckbox: false,
  });
}

function removeLine(idx: number) {
  if (lines.value.length > 1) {
    lines.value.splice(idx, 1);
  }
}

function onProductSelect(line: EditLine, prod: Product | null) {
  if (prod) {
    line.productId = prod.id;
    line.catalogPurchasePrice = Number(prod.purchasePrice || 0);
    line.unitPrice = Number(prod.purchasePrice || 0);
    line.updateProductPrice = false;
    line.userTouchedCheckbox = false;
  }
}

function onUnitPriceInput(line: EditLine) {
  const changed = Math.abs(Number(line.unitPrice || 0) - Number(line.catalogPurchasePrice || 0)) > 0.001;
  if (!line.userTouchedCheckbox) {
    line.updateProductPrice = changed;
  }
}

function onCheckboxToggle(line: EditLine) {
  line.userTouchedCheckbox = true;
}

const totalAmount = computed(() => {
  return lines.value.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);
});

async function submitEdit() {
  if (!props.purchase) return;
  errorMessage.value = '';

  const validLines = lines.value.filter((l) => l.productId && l.quantity > 0);
  if (validLines.length === 0) {
    errorMessage.value = 'Veuillez conserver au moins un article valide.';
    return;
  }

  submitting.value = true;
  try {
    await purchaseService.updatePurchase(props.purchase.id, {
      supplierInvoiceNumber: supplierInvoiceNumber.value.trim(),
      purchaseDate: purchaseDate.value || undefined,
      notes: notes.value.trim(),
      items: validLines.map((l) => ({
        productId: Number(l.productId),
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        updateProductPrice: Boolean(l.updateProductPrice),
      })),
    });
    await productStore.fetchProducts(true);
    emit('saved');
    emit('update:modelValue', false);
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || err.message || "Erreur lors de la modification de l'achat";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    :title="`Modifier Bon d'Achat ${purchase?.purchaseNumber || ''}`"
    max-width="920px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="edit-purchase-body">
      <div v-if="errorMessage" class="error-banner">{{ errorMessage }}</div>

      <div class="meta-grid">
        <div class="form-group">
          <label class="form-label">Réf. Facture / BL Fournisseur</label>
          <input v-model="supplierInvoiceNumber" type="text" class="form-input" placeholder="Ex: BL-2026-412" />
        </div>
        <div class="form-group">
          <label class="form-label">Date d'achat</label>
          <AppDateTimeInput v-model="purchaseDate" helper-text="jj/mm/aaaa hh:mm" />
        </div>
        <div class="form-group">
          <label class="form-label">Notes</label>
          <input v-model="notes" type="text" class="form-input" placeholder="Remarques..." />
        </div>
      </div>

      <div class="lines-table-wrap">
        <table class="lines-table">
          <thead>
            <tr>
              <th style="min-width: 240px;">Produit</th>
              <th style="width: 90px;">Qté</th>
              <th style="width: 150px;">Prix Achat (DA)</th>
              <th style="width: 170px;">MàJ Prix Catalogue</th>
              <th class="text-right" style="width: 130px;">Sous-total</th>
              <th style="width: 44px;"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(line, idx) in lines" :key="line._uid">
              <td>
                <AppProductCombobox
                  v-model="line.productId"
                  @select="(p) => onProductSelect(line, p)"
                />
              </td>
              <td>
                <input v-model.number="line.quantity" type="number" min="1" step="1" class="num-input" />
              </td>
              <td>
                <input
                  v-model.number="line.unitPrice"
                  type="number"
                  min="0"
                  step="any"
                  class="num-input"
                  @input="onUnitPriceInput(line)"
                />
                <div
                  v-if="line.productId && Math.abs((line.unitPrice || 0) - line.catalogPurchasePrice) > 0.001"
                  class="price-delta font-mono"
                >
                  {{ formatCurrency(line.catalogPurchasePrice) }} → {{ formatCurrency(line.unitPrice) }}
                </div>
              </td>
              <td>
                <label
                  v-if="line.productId && Math.abs((line.unitPrice || 0) - line.catalogPurchasePrice) > 0.001"
                  class="price-update-check"
                >
                  <input
                    v-model="line.updateProductPrice"
                    type="checkbox"
                    @change="onCheckboxToggle(line)"
                  />
                  <span>Mettre à jour catalogue</span>
                </label>
              </td>
              <td class="text-right font-mono font-bold">
                {{ formatCurrency((line.quantity || 0) * (line.unitPrice || 0)) }}
              </td>
              <td>
                <button
                  type="button"
                  class="remove-btn"
                  :disabled="lines.length <= 1"
                  title="Supprimer la ligne"
                  @click="removeLine(idx)"
                >
                  ×
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="lines-footer">
        <AppButton size="sm" variant="secondary" @click="addLine">+ Ajouter un article</AppButton>
        <div class="total-readout">
          <span>Nouveau Total :</span>
          <strong class="font-mono">{{ formatCurrency(totalAmount) }}</strong>
        </div>
      </div>
    </div>

    <template #footer>
      <AppButton variant="secondary" :disabled="submitting" @click="emit('update:modelValue', false)">
        Annuler
      </AppButton>
      <AppButton variant="primary" :loading="submitting" @click="submitEdit">
        Enregistrer les Modifications
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.edit-purchase-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.error-banner {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 10px 12px;
  border-radius: 6px;
  font-size: 13px;
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.form-label {
  font-size: 12px;
  font-weight: 600;
  color: #404040;
}

.form-input,
.num-input {
  padding: 7px 9px;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  font-size: 13px;
  width: 100%;
}

.lines-table-wrap {
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  overflow-x: auto;
}

.lines-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.lines-table th,
.lines-table td {
  padding: 8px;
  border-bottom: 1px solid #f0f0f0;
  text-align: left;
  vertical-align: top;
}

.lines-table th {
  background: #fafafa;
  font-size: 11.5px;
  font-weight: 700;
  color: #525252;
}

.price-delta {
  font-size: 11px;
  color: #b45309;
  margin-top: 3px;
}

.price-update-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #262626;
  cursor: pointer;
  margin-top: 6px;
}

.text-right {
  text-align: right !important;
}

.remove-btn {
  background: none;
  border: 1px solid #e5e5e5;
  border-radius: 4px;
  width: 28px;
  height: 28px;
  cursor: pointer;
  color: #737373;
  font-size: 16px;
}

.remove-btn:hover:not(:disabled) {
  color: #dc2626;
  border-color: #fecaca;
}

.lines-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.total-readout {
  font-size: 15px;
  display: flex;
  gap: 8px;
  align-items: baseline;
}
</style>
