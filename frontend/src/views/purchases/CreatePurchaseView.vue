<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useProductStore } from '../../stores/product.store';
import { useSupplierStore } from '../../stores/supplier.store';
import { inventoryService } from '../../services/operations.service';
import { purchaseService } from '../../services/purchase.service';
import type { Product, Stock, Supplier, Purchase } from '../../types';
import { formatCurrency } from '../../utils/formatters';
import AppButton from '../../components/common/AppButton.vue';
import AppProductCombobox from '../../components/common/AppProductCombobox.vue';
import AppSupplierCombobox from '../../components/common/AppSupplierCombobox.vue';
import SupplierFormModal from '../../components/suppliers/SupplierFormModal.vue';
import PurchaseOrderDocument from '../../components/purchases/PurchaseOrderDocument.vue';
import ReceptionSlipDocument from '../../components/purchases/ReceptionSlipDocument.vue';

const route = useRoute();
const router = useRouter();
const productStore = useProductStore();
const supplierStore = useSupplierStore();

const storeStock = ref<Stock[]>([]);
const loading = ref(true);
const submitting = ref(false);
const errorMessage = ref('');

// Supplier Selection
const selectedSupplierId = ref<number | null>(null);
const selectedSupplierObj = ref<Supplier | null>(null);
const supplierInvoiceNumber = ref('');
const notes = ref('');
const showNewSupplierModal = ref(false);

// Payment Conditions
const paymentCondition = ref<'FULL_CASH' | 'CREDIT' | 'PARTIAL_DOWNPAYMENT'>('FULL_CASH');
const downpaymentAmount = ref<number>(0);
const paymentMethod = ref<string>('CASH');
const useAdvanceCredit = ref<boolean>(true);

const getLocalDefaultDateTime = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

const purchaseDate = ref(getLocalDefaultDateTime());

// Post-save success & print modal state
const createdPurchase = ref<Purchase | null>(null);
const showPurchaseOrderDoc = ref(false);
const showReceptionSlipDoc = ref(false);

interface PurchaseLine {
  _uid: string;
  productId: number | null;
  quantity: number;
  unitPrice: number;
  catalogPurchasePrice: number;
  catalogSalePrice: number;
  updateProductPrice: boolean;
  userTouchedCheckbox: boolean;
}

let uidCounter = 0;
function createLine(initial?: Partial<PurchaseLine>): PurchaseLine {
  return {
    _uid: `pur_line_${++uidCounter}_${Date.now()}`,
    productId: null,
    quantity: 1,
    unitPrice: 0,
    catalogPurchasePrice: 0,
    catalogSalePrice: 0,
    updateProductPrice: false,
    userTouchedCheckbox: false,
    ...initial,
  };
}

const lineItems = ref<PurchaseLine[]>([createLine()]);

const isDefaultSupplier = computed(() => Boolean(selectedSupplierObj.value?.isDefault));

const availableAdvance = computed(() => {
  if (!selectedSupplierObj.value || isDefaultSupplier.value) return 0;
  const bal = Number(selectedSupplierObj.value.currentBalance || 0);
  return bal < 0 ? Math.abs(bal) : 0;
});

const grandTotal = computed(() => {
  return Math.round(
    lineItems.value.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0) * 100
  ) / 100;
});

const appliedAdvance = computed(() => {
  if (isDefaultSupplier.value || availableAdvance.value <= 0 || !useAdvanceCredit.value) return 0;
  return Math.min(grandTotal.value, availableAdvance.value);
});

const netAfterAdvance = computed(() => {
  return Math.max(0, Math.round((grandTotal.value - appliedAdvance.value) * 100) / 100);
});

const computedCashToPay = computed(() => {
  if (isDefaultSupplier.value) return grandTotal.value;
  if (paymentCondition.value === 'CREDIT') return 0;
  if (paymentCondition.value === 'PARTIAL_DOWNPAYMENT') {
    return Math.max(0, Math.min(netAfterAdvance.value, Number(downpaymentAmount.value) || 0));
  }
  return netAfterAdvance.value;
});

const computedRemainingDebt = computed(() => {
  return Math.max(0, Math.round((netAfterAdvance.value - computedCashToPay.value) * 100) / 100);
});

onMounted(async () => {
  loading.value = true;
  try {
    const [, , stockRes] = await Promise.all([
      productStore.fetchProducts(),
      supplierStore.fetchSuppliers({ limit: 500, activeOnly: true }),
      inventoryService.getStock({ limit: 500 }),
    ]);
    storeStock.value = stockRes.items;

    const querySupId = route.query.supplierId ? Number(route.query.supplierId) : null;
    if (querySupId) {
      const found = supplierStore.getSupplierById(querySupId);
      if (found) {
        selectedSupplierId.value = found.id;
        selectedSupplierObj.value = found;
      } else {
        selectedSupplierId.value = querySupId;
      }
    } else if (supplierStore.suppliers.length > 0) {
      const defSup = supplierStore.suppliers.find((s) => s.isDefault) || supplierStore.suppliers[0];
      selectedSupplierId.value = defSup.id;
      selectedSupplierObj.value = defSup;
    }
  } finally {
    loading.value = false;
  }
});

watch(isDefaultSupplier, (isDef) => {
  if (isDef) {
    paymentCondition.value = 'FULL_CASH';
    downpaymentAmount.value = 0;
    useAdvanceCredit.value = false;
  } else {
    useAdvanceCredit.value = true;
  }
});

function onSupplierSelect(sup: Supplier | null) {
  selectedSupplierObj.value = sup;
  if (sup?.isDefault) {
    paymentCondition.value = 'FULL_CASH';
    downpaymentAmount.value = 0;
  } else {
    useAdvanceCredit.value = true;
  }
}

function onNewSupplierCreated(sup: Supplier) {
  supplierStore.fetchSuppliers({ limit: 500, activeOnly: true }, true);
  selectedSupplierId.value = sup.id;
  selectedSupplierObj.value = sup;
}

function onProductSelect(line: PurchaseLine, product: Product | null) {
  if (product) {
    line.productId = product.id;
    line.catalogPurchasePrice = Number(product.purchasePrice || 0);
    line.catalogSalePrice = Number(product.salePrice || 0);
    line.unitPrice = Number(product.purchasePrice || 0);
    line.updateProductPrice = false;
    line.userTouchedCheckbox = false;
  }
}

function onUnitPriceInput(line: PurchaseLine) {
  const priceChanged = Math.abs(Number(line.unitPrice || 0) - Number(line.catalogPurchasePrice || 0)) > 0.001;
  if (!line.userTouchedCheckbox) {
    line.updateProductPrice = priceChanged;
  }
}

function onPriceCheckboxChange(line: PurchaseLine) {
  line.userTouchedCheckbox = true;
}

function hasPriceChanged(line: PurchaseLine): boolean {
  return Boolean(line.productId) && Math.abs(Number(line.unitPrice || 0) - Number(line.catalogPurchasePrice || 0)) > 0.001;
}

function addLine() {
  lineItems.value.push(createLine());
}

function removeLine(idx: number) {
  if (lineItems.value.length > 1) {
    lineItems.value.splice(idx, 1);
  }
}

async function submitPurchase() {
  errorMessage.value = '';
  const validLines = lineItems.value.filter((l) => l.productId && l.quantity > 0);
  if (validLines.length === 0) {
    errorMessage.value = 'Veuillez ajouter au moins un article avec une quantité positive.';
    return;
  }

  for (const l of validLines) {
    if (l.unitPrice === undefined || l.unitPrice === null || Number(l.unitPrice) < 0) {
      errorMessage.value = "Chaque ligne doit avoir un prix d'achat valide (>= 0).";
      return;
    }
  }

  submitting.value = true;
  try {
    const payload = {
      supplierId: selectedSupplierId.value,
      supplierInvoiceNumber: supplierInvoiceNumber.value.trim() || undefined,
      purchaseDate: purchaseDate.value || undefined,
      notes: notes.value.trim() || undefined,
      paymentCondition: isDefaultSupplier.value ? ('FULL_CASH' as const) : paymentCondition.value,
      downpaymentAmount:
        !isDefaultSupplier.value && paymentCondition.value === 'PARTIAL_DOWNPAYMENT'
          ? Number(downpaymentAmount.value) || 0
          : undefined,
      paymentMethod: paymentMethod.value,
      useAdvanceCredit: isDefaultSupplier.value ? false : useAdvanceCredit.value,
      items: validLines.map((l) => ({
        productId: Number(l.productId),
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        updateProductPrice: Boolean(l.updateProductPrice),
      })),
    };

    const saved = await purchaseService.createPurchase(payload);
    createdPurchase.value = saved;

    // Refresh product catalog & supplier store so updated prices/balances reflect immediately
    await Promise.all([
      productStore.fetchProducts(true),
      supplierStore.fetchSuppliers({ limit: 500, activeOnly: true }, true),
    ]);
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || err.message || "Erreur lors de l'enregistrement de l'achat";
  } finally {
    submitting.value = false;
  }
}

function resetForNewPurchase() {
  createdPurchase.value = null;
  supplierInvoiceNumber.value = '';
  notes.value = '';
  purchaseDate.value = getLocalDefaultDateTime();
  lineItems.value = [createLine()];
  downpaymentAmount.value = 0;
  errorMessage.value = '';
}
</script>

<template>
  <div class="create-purchase-view">
    <div class="view-header">
      <div>
        <button class="back-btn" @click="router.push('/purchases')">← Retour aux achats</button>
        <h1 class="view-title">Nouvel Achat / Réception de Stock</h1>
        <p class="view-subtitle">Approvisionnement fournisseur, entrée en stock immédiate et mise à jour sélective des prix d'achat</p>
      </div>
    </div>

    <!-- Post-Save Confirmation Banner with Immediate Print Actions -->
    <div v-if="createdPurchase" class="success-card">
      <div class="success-head">
        <div>
          <span class="success-pill">Achat Enregistré & Stock Incrémenté</span>
          <h2 class="success-title font-mono">{{ createdPurchase.purchaseNumber }}</h2>
          <p class="success-meta">
            Fournisseur : <strong>{{ createdPurchase.supplierName }}</strong> —
            Total : <strong class="font-mono">{{ formatCurrency(createdPurchase.totalAmount) }}</strong> —
            Payé : <strong class="font-mono">{{ formatCurrency(createdPurchase.paidAmount) }}</strong>
          </p>
        </div>
        <div class="success-actions">
          <AppButton variant="secondary" @click="showPurchaseOrderDoc = true">Imprimer Bon d'Achat</AppButton>
          <AppButton variant="secondary" @click="showReceptionSlipDoc = true">Imprimer Bon de Réception</AppButton>
          <AppButton variant="primary" @click="resetForNewPurchase">+ Enregistrer un autre achat</AppButton>
          <AppButton variant="ghost" @click="router.push('/purchases')">Voir l'historique</AppButton>
        </div>
      </div>
    </div>

    <template v-else>
      <div v-if="errorMessage" class="error-banner">{{ errorMessage }}</div>

      <div class="purchase-layout">
        <!-- Left: Supplier & Items -->
        <div class="main-col">
          <!-- Supplier & Metadata Card -->
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">1. Fournisseur & Référence Livraison</h3>
              <AppButton size="sm" variant="ghost" @click="showNewSupplierModal = true">+ Nouveau Fournisseur</AppButton>
            </div>

            <div class="meta-grid">
              <div class="form-group span-2">
                <label class="form-label">Fournisseur *</label>
                <AppSupplierCombobox
                  v-model="selectedSupplierId"
                  :auto-select-default="true"
                  @select="onSupplierSelect"
                />
                <span v-if="isDefaultSupplier" class="info-hint">
                  Fournisseur Divers / Comptant : règlement comptant intégral obligatoire (aucun crédit ni avance).
                </span>
              </div>

              <div class="form-group">
                <label class="form-label">Réf. BL / Facture Fournisseur (Optionnel)</label>
                <input
                  v-model="supplierInvoiceNumber"
                  type="text"
                  class="form-input"
                  placeholder="Ex: BL-2026-412"
                />
              </div>

              <div class="form-group">
                <label class="form-label">Date d'Achat / Réception</label>
                <input v-model="purchaseDate" type="datetime-local" class="form-input" />
              </div>

              <div class="form-group span-2">
                <label class="form-label">Notes / Observations (Optionnel)</label>
                <input v-model="notes" type="text" class="form-input" placeholder="Ex: Livraison complète, colis vérifiés..." />
              </div>
            </div>
          </div>

          <!-- Line Items Card -->
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">2. Articles Achetés & Prix d'Achat</h3>
              <AppButton size="sm" variant="secondary" @click="addLine">+ Ajouter une ligne</AppButton>
            </div>

            <div class="lines-table-wrap">
              <table class="lines-table">
                <thead>
                  <tr>
                    <th style="min-width: 240px;">Produit</th>
                    <th style="width: 90px;">Quantité</th>
                    <th style="width: 165px;">Prix d'Achat Unit. (DA)</th>
                    <th style="width: 175px;">MàJ Prix Catalogue</th>
                    <th class="text-right" style="width: 135px;">Sous-total</th>
                    <th style="width: 40px;"></th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(line, idx) in lineItems" :key="line._uid">
                    <td>
                      <AppProductCombobox
                        v-model="line.productId"
                        :stock-list="storeStock"
                        @select="(p) => onProductSelect(line, p)"
                      />
                    </td>
                    <td>
                      <input
                        v-model.number="line.quantity"
                        type="number"
                        min="1"
                        step="1"
                        class="num-input"
                      />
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
                      <div v-if="hasPriceChanged(line)" class="delta-pill font-mono">
                        {{ formatCurrency(line.catalogPurchasePrice) }} → {{ formatCurrency(line.unitPrice) }}
                      </div>
                      <div
                        v-if="line.productId && line.catalogSalePrice > 0 && line.unitPrice >= line.catalogSalePrice"
                        class="margin-warn"
                      >
                        Attention : coût ≥ prix de vente gros ({{ formatCurrency(line.catalogSalePrice) }})
                      </div>
                    </td>
                    <td>
                      <label
                        class="checkbox-line"
                        :class="{ muted: !hasPriceChanged(line) }"
                        title="Cochez pour mettre à jour le prix d'achat de ce produit dans le catalogue"
                      >
                        <input
                          v-model="line.updateProductPrice"
                          type="checkbox"
                          :disabled="!line.productId"
                          @change="onPriceCheckboxChange(line)"
                        />
                        <span>Mettre à jour ce prix</span>
                      </label>
                    </td>
                    <td class="text-right font-mono font-bold">
                      {{ formatCurrency((line.quantity || 0) * (line.unitPrice || 0)) }}
                    </td>
                    <td>
                      <button
                        type="button"
                        class="remove-btn"
                        :disabled="lineItems.length <= 1"
                        title="Retirer la ligne"
                        @click="removeLine(idx)"
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- Right: Payment & Summary Sidebar -->
        <aside class="summary-col">
          <div class="card sticky-card">
            <h3 class="card-title">3. Règlement & Validation</h3>

            <!-- Available Advance Banner -->
            <div v-if="availableAdvance > 0" class="advance-box">
              <div class="adv-top">
                <span>Avance disponible chez ce fournisseur</span>
                <strong class="font-mono text-success">{{ formatCurrency(availableAdvance) }}</strong>
              </div>
              <label class="checkbox-line">
                <input v-model="useAdvanceCredit" type="checkbox" />
                <span>Déduire automatiquement l'avance sur cet achat</span>
              </label>
            </div>

            <!-- Payment Condition -->
            <div class="form-group">
              <label class="form-label">Condition de Règlement</label>
              <div class="condition-pills">
                <button
                  type="button"
                  :class="['cond-btn', { active: paymentCondition === 'FULL_CASH' }]"
                  @click="paymentCondition = 'FULL_CASH'"
                >
                  Comptant (100%)
                </button>
                <button
                  type="button"
                  :class="['cond-btn', { active: paymentCondition === 'PARTIAL_DOWNPAYMENT' }]"
                  :disabled="isDefaultSupplier"
                  @click="paymentCondition = 'PARTIAL_DOWNPAYMENT'"
                >
                  Acompte (Partiel)
                </button>
                <button
                  type="button"
                  :class="['cond-btn', { active: paymentCondition === 'CREDIT' }]"
                  :disabled="isDefaultSupplier"
                  @click="paymentCondition = 'CREDIT'"
                >
                  À Crédit (0 DA)
                </button>
              </div>
            </div>

            <div v-if="!isDefaultSupplier && paymentCondition === 'PARTIAL_DOWNPAYMENT'" class="form-group">
              <label class="form-label">Montant versé maintenant (DZD)</label>
              <input
                v-model.number="downpaymentAmount"
                type="number"
                min="0"
                :max="netAfterAdvance"
                step="any"
                class="form-input"
              />
            </div>

            <div v-if="computedCashToPay > 0" class="form-group">
              <label class="form-label">Mode de Paiement</label>
              <select v-model="paymentMethod" class="form-input">
                <option value="CASH">Espèces</option>
                <option value="CHECK">Chèque Bancaire</option>
                <option value="BANK_TRANSFER">Virement Bancaire</option>
                <option value="CARD">Carte Bancaire</option>
              </select>
            </div>

            <!-- Totals Breakdown -->
            <div class="totals-card">
              <div class="tot-row">
                <span>Total Achat</span>
                <strong class="font-mono">{{ formatCurrency(grandTotal) }}</strong>
              </div>
              <div v-if="appliedAdvance > 0" class="tot-row text-success">
                <span>Avance imputée</span>
                <strong class="font-mono">- {{ formatCurrency(appliedAdvance) }}</strong>
              </div>
              <div class="tot-row">
                <span>Décaissement immédiat</span>
                <strong class="font-mono">{{ formatCurrency(computedCashToPay) }}</strong>
              </div>
              <div class="tot-divider" />
              <div class="tot-row grand">
                <span>Reste dû au fournisseur</span>
                <strong :class="['font-mono', computedRemainingDebt > 0 ? 'text-danger' : 'text-success']">
                  {{ formatCurrency(computedRemainingDebt) }}
                </strong>
              </div>
            </div>

            <AppButton
              variant="primary"
              class="submit-btn"
              :loading="submitting"
              :disabled="loading"
              @click="submitPurchase"
            >
              Valider l'Achat & Entrer en Stock
            </AppButton>
          </div>
        </aside>
      </div>
    </template>

    <SupplierFormModal v-model="showNewSupplierModal" @saved="onNewSupplierCreated" />
    <PurchaseOrderDocument v-model="showPurchaseOrderDoc" :purchase="createdPurchase" />
    <ReceptionSlipDocument v-model="showReceptionSlipDoc" :purchase="createdPurchase" />
  </div>
</template>

<style scoped>
.create-purchase-view {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.back-btn {
  background: none;
  border: none;
  padding: 0;
  color: #525252;
  font-size: 13px;
  cursor: pointer;
  margin-bottom: 4px;
}

.back-btn:hover {
  color: #171717;
  text-decoration: underline;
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

.error-banner {
  background: #fef2f2;
  color: #b91c1c;
  border: 1px solid #fecaca;
  padding: 12px 14px;
  border-radius: 8px;
  font-size: 13.5px;
}

.success-card {
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 10px;
  padding: 20px;
}

.success-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}

.success-pill {
  display: inline-block;
  background: #15803d;
  color: #ffffff;
  font-size: 11.5px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  margin-bottom: 6px;
}

.success-title {
  margin: 0;
  font-size: 20px;
  color: #14532d;
}

.success-meta {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: #166534;
}

.success-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.purchase-layout {
  display: grid;
  grid-template-columns: 1fr 350px;
  gap: 18px;
  align-items: start;
}

.main-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.card {
  background: #ffffff;
  border: 1px solid #e5e5e5;
  border-radius: 10px;
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.sticky-card {
  position: sticky;
  top: 76px;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.card-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: #171717;
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}

.span-2 {
  grid-column: span 2;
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

.form-input,
.num-input {
  padding: 8px 10px;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  font-size: 13.5px;
  width: 100%;
  background: #ffffff;
}

.info-hint {
  font-size: 11.5px;
  color: #525252;
}

.lines-table-wrap {
  overflow-x: auto;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
}

.lines-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.lines-table th,
.lines-table td {
  padding: 9px 8px;
  border-bottom: 1px solid #f0f0f0;
  text-align: left;
  vertical-align: top;
}

.lines-table th {
  background: #fafafa;
  font-size: 11.5px;
  font-weight: 700;
  color: #525252;
  text-transform: uppercase;
}

.delta-pill {
  margin-top: 4px;
  font-size: 11px;
  color: #b45309;
  background: #fffbeb;
  border: 1px solid #fde68a;
  padding: 2px 6px;
  border-radius: 4px;
  display: inline-block;
}

.margin-warn {
  margin-top: 3px;
  font-size: 11px;
  color: #dc2626;
  font-weight: 600;
}

.checkbox-line {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: #171717;
  cursor: pointer;
  margin-top: 6px;
}

.checkbox-line.muted {
  color: #737373;
}

.text-right {
  text-align: right !important;
}

.remove-btn {
  background: none;
  border: 1px solid #e5e5e5;
  border-radius: 5px;
  width: 28px;
  height: 28px;
  font-size: 16px;
  cursor: pointer;
  color: #737373;
}

.remove-btn:hover:not(:disabled) {
  color: #dc2626;
  border-color: #fecaca;
}

.advance-box {
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
}

.adv-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.condition-pills {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.cond-btn {
  padding: 8px 6px;
  border: 1px solid #d4d4d4;
  background: #ffffff;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  color: #404040;
  cursor: pointer;
}

.cond-btn.active {
  background: #171717;
  color: #ffffff;
  border-color: #171717;
}

.cond-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.totals-card {
  background: #fafafa;
  border: 1px solid #e5e5e5;
  border-radius: 8px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 13px;
}

.tot-row {
  display: flex;
  justify-content: space-between;
}

.tot-divider {
  border-top: 1px solid #d4d4d4;
  margin: 2px 0;
}

.tot-row.grand {
  font-size: 15px;
}

.text-danger {
  color: #b91c1c;
}

.text-success {
  color: #15803d;
}

.submit-btn {
  width: 100%;
  justify-content: center;
}

@media (max-width: 1050px) {
  .purchase-layout {
    grid-template-columns: 1fr;
  }
}
</style>
