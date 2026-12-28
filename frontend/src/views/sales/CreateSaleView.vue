<script setup lang="ts">
import { ref, onMounted, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useProductStore } from '../../stores/product.store';
import { useClientStore } from '../../stores/client.store';
import { saleService, inventoryService } from '../../services/operations.service';
import { employeeService } from '../../services/admin-reports.service';
import type { Product, Stock, Employee, Client, SellingPriceTier } from '../../types';
import { formatCurrency, formatNumber } from '../../utils/formatters';
import AppButton from '../../components/common/AppButton.vue';
import AppInput from '../../components/common/AppInput.vue';
import AppProductCombobox from '../../components/common/AppProductCombobox.vue';
import AppClientCombobox from '../../components/common/AppClientCombobox.vue';

const router = useRouter();
const productStore = useProductStore();
const clientStore = useClientStore();

const storeStock = ref<Stock[]>([]);
const employees = ref<Employee[]>([]);
const selectedEmployeeId = ref<number | null>(null);
const loading = ref(true);
const submitting = ref(false);
const errorMessage = ref('');

// Client Selection
const selectedClientId = ref<number | null>(null);
const customerName = ref('');
const customerPhone = ref('');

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
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
};

const saleDate = ref(getLocalDefaultDateTime());

interface LineItem {
  _uid: string;
  productId: number;
  quantity: number;
  unitPrice: number;
  priceTier?: SellingPriceTier;
}

const selectedPriceTier = ref<SellingPriceTier>('gros');

const priceTierOptions: { value: SellingPriceTier; label: string; arabic: string }[] = [
  { value: 'gros', label: 'Gros', arabic: 'بالجملة' },
  { value: 'detail', label: 'Détail', arabic: 'بالتجزئة' },
  { value: 'reparateur', label: 'Réparateur', arabic: 'للمصلحين' },
];

function resolveTierPrice(prod: Product, tier: SellingPriceTier): { price: number; appliedTier: SellingPriceTier } {
  if (tier === 'detail' && prod.retailPrice > 0) {
    return { price: prod.retailPrice, appliedTier: 'detail' };
  }
  if (tier === 'reparateur' && prod.repairerPrice > 0) {
    return { price: prod.repairerPrice, appliedTier: 'reparateur' };
  }
  return { price: prod.salePrice, appliedTier: 'gros' };
}

function applyGlobalPriceTier(tier: SellingPriceTier) {
  selectedPriceTier.value = tier;
  for (const item of lineItems.value) {
    if (!item.productId) continue;
    const prod = getProductById(item.productId);
    if (prod) {
      const resolved = resolveTierPrice(prod, tier);
      item.unitPrice = resolved.price;
      item.priceTier = resolved.appliedTier;
    }
  }
}

function applyLinePriceTier(item: LineItem, tier: SellingPriceTier) {
  const prod = getProductById(item.productId);
  if (!prod) return;
  if (tier === 'detail' && !(prod.retailPrice > 0)) return;
  if (tier === 'reparateur' && !(prod.repairerPrice > 0)) return;
  const resolved = resolveTierPrice(prod, tier);
  item.unitPrice = resolved.price;
  item.priceTier = resolved.appliedTier;
}

let uidCounter = 0;
function createLineItem(initial?: Partial<LineItem>): LineItem {
  return {
    _uid: `sale_line_${++uidCounter}_${Date.now()}`,
    productId: 0,
    quantity: 1,
    unitPrice: 0,
    priceTier: selectedPriceTier.value,
    ...initial,
  };
}

const lineItems = ref<LineItem[]>([
  createLineItem(),
]);

const selectedClient = computed(() => {
  if (!selectedClientId.value) return null;
  return clientStore.clients.find((c) => c.id === selectedClientId.value) || null;
});

onMounted(async () => {
  await Promise.all([
    productStore.fetchProducts(),
    clientStore.fetchClients({ limit: 500, activeOnly: true }),
    fetchStoreStock(),
    fetchEmployees(),
  ]);

  // Set default client if available
  if (clientStore.clients.length > 0) {
    const defaultCl = clientStore.clients.find((c) => c.isDefault) || clientStore.clients[0];
    selectedClientId.value = defaultCl.id;
    customerName.value = defaultCl.isDefault ? '' : defaultCl.name;
    customerPhone.value = (defaultCl.phone && defaultCl.phone !== 'N/A') ? defaultCl.phone : '';
  }

  if (lineItems.value[0].productId === 0 && productStore.products.length > 0) {
    const firstProd = productStore.products[0];
    lineItems.value[0].productId = firstProd.id;
    const resolved = resolveTierPrice(firstProd, selectedPriceTier.value);
    lineItems.value[0].unitPrice = resolved.price;
    lineItems.value[0].priceTier = resolved.appliedTier;
  }
});

function onClientSelect(cl: Client | null) {
  if (cl) {
    customerName.value = cl.isDefault ? '' : cl.name;
    customerPhone.value = (cl.phone && cl.phone !== 'N/A') ? cl.phone : '';
  } else {
    customerName.value = '';
    customerPhone.value = '';
  }
}

watch(selectedClientId, (newId) => {
  if (newId) {
    const cl = clientStore.clients.find((c) => c.id === newId);
    if (cl) {
      if (cl.isDefault) {
        if (!customerName.value || customerName.value === cl.name) {
          customerName.value = '';
        }
        if (customerPhone.value === 'N/A') {
          customerPhone.value = '';
        }
      } else {
        customerName.value = cl.name;
        customerPhone.value = (cl.phone && cl.phone !== 'N/A') ? cl.phone : '';
      }
      useAdvanceCredit.value = true;
      if (cl.isDefault && paymentCondition.value !== 'FULL_CASH') {
        paymentCondition.value = 'FULL_CASH';
      }
    }
  }
});

async function fetchStoreStock() {
  loading.value = true;
  try {
    const res = await inventoryService.getStock({
      limit: 1000,
    });
    storeStock.value = res.items;
  } catch (err) {
    console.error('Failed to load stock', err);
  } finally {
    loading.value = false;
  }
}

async function fetchEmployees() {
  try {
    employees.value = await employeeService.getEmployees({
      status: 'ACTIVE',
    });
  } catch (err) {
    console.error('Failed to load employees', err);
  }
}

function onProductSelect(item: LineItem) {
  const prod = getProductById(item.productId);
  if (prod) {
    const resolved = resolveTierPrice(prod, selectedPriceTier.value);
    item.unitPrice = resolved.price;
    item.priceTier = resolved.appliedTier;
  }
}

function addLineItem() {
  lineItems.value.push(createLineItem());
}

function removeLineItem(index: number) {
  if (lineItems.value.length > 1) {
    lineItems.value.splice(index, 1);
  }
}

function getProductById(id: number): Product | undefined {
  return productStore.getProductById(id);
}

function getAvailableStock(productId: number): number {
  if (!productId) return 0;
  const stock = storeStock.value.find((s) => s.productId === productId);
  return stock ? stock.physicalQuantity : 0;
}

const totalAmount = computed(() => {
  return lineItems.value.reduce((sum, item) => {
    const price = item.unitPrice !== undefined && item.unitPrice !== null ? Number(item.unitPrice) : (getProductById(item.productId)?.salePrice || 0);
    return sum + price * (item.quantity || 0);
  }, 0);
});

const totalQuantity = computed(() => {
  return lineItems.value.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
});

const clientAvailableAdvance = computed(() => {
  if (!selectedClient.value || selectedClient.value.isDefault) return 0;
  const bal = Number(selectedClient.value.currentBalance || 0);
  return bal < 0 ? Math.abs(bal) : 0;
});

const isAdvanceCreditAvailable = computed(() => {
  return clientAvailableAdvance.value > 0;
});

const effectiveAdvanceDeduction = computed(() => {
  if (!isAdvanceCreditAvailable.value || !useAdvanceCredit.value) {
    return 0;
  }
  return Math.min(totalAmount.value, clientAvailableAdvance.value);
});

const netRemainingAfterAdvance = computed(() => {
  return Math.max(0, totalAmount.value - effectiveAdvanceDeduction.value);
});

const isFullyCoveredByAdvance = computed(() => {
  return effectiveAdvanceDeduction.value > 0 && netRemainingAfterAdvance.value === 0;
});

const calculatedCashPaidAmount = computed(() => {
  if (isFullyCoveredByAdvance.value) {
    return 0;
  }
  if (paymentCondition.value === 'FULL_CASH') {
    return netRemainingAfterAdvance.value;
  }
  if (paymentCondition.value === 'CREDIT') {
    return 0;
  }
  return Math.min(netRemainingAfterAdvance.value, Number(downpaymentAmount.value) || 0);
});

const calculatedPaidAmount = computed(() => {
  return effectiveAdvanceDeduction.value + calculatedCashPaidAmount.value;
});

const calculatedRemainingDebt = computed(() => {
  return Math.max(0, totalAmount.value - calculatedPaidAmount.value);
});

async function handleSubmitSale() {
  errorMessage.value = '';

  // Validate items selection, prices, and stock
  for (const item of lineItems.value) {
    if (!item.productId) {
      errorMessage.value = 'Veuillez sélectionner un produit pour chaque ligne de vente.';
      return;
    }
    if (item.unitPrice === undefined || item.unitPrice === null || Number(item.unitPrice) < 0 || isNaN(Number(item.unitPrice))) {
      errorMessage.value = 'Veuillez saisir un prix unitaire valide (≥ 0 DA) pour chaque ligne.';
      return;
    }
    const avail = getAvailableStock(item.productId);
    const prod = getProductById(item.productId);

    if (item.quantity > avail) {
      errorMessage.value = `Stock insuffisant pour ${prod?.name || 'le produit'}. Disponible : ${avail}, Demandé : ${item.quantity}.`;
      return;
    }
  }

  if (paymentCondition.value === 'PARTIAL_DOWNPAYMENT' && !isFullyCoveredByAdvance.value) {
    const dp = Number(downpaymentAmount.value);
    const maxAllowed = netRemainingAfterAdvance.value;
    if (isNaN(dp) || dp < 0 || dp > maxAllowed) {
      errorMessage.value = `Le montant de l'acompte doit être compris entre 0 et ${formatCurrency(maxAllowed)}.`;
      return;
    }
  }

  submitting.value = true;
  try {
    await saleService.createSale({
      employeeId: selectedEmployeeId.value || undefined,
      clientId: selectedClientId.value || undefined,
      customerName: customerName.value.trim() || undefined,
      customerPhone: customerPhone.value.trim() || undefined,
      saleDate: saleDate.value ? saleDate.value.replace('T', ' ') : undefined,
      paymentCondition: isFullyCoveredByAdvance.value ? 'FULL_CASH' : paymentCondition.value,
      downpaymentAmount: paymentCondition.value === 'PARTIAL_DOWNPAYMENT' ? Number(downpaymentAmount.value) : undefined,
      paymentMethod: paymentMethod.value,
      useAdvanceCredit: isAdvanceCreditAvailable.value ? useAdvanceCredit.value : undefined,
      items: lineItems.value.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
      })),
    });

    router.push('/sales');
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || "Échec de l'enregistrement de la vente";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="pos-view">
    <div class="page-header">
      <div>
        <h1 class="page-title">Point de Vente & Facturation</h1>
        <p class="text-muted">Émission de nouvelles factures clients avec déduction atomique des stocks et gestion des créances</p>
      </div>
      <div class="header-actions">
        <router-link to="/sales">
          <AppButton variant="secondary">&larr; Retour aux Ventes</AppButton>
        </router-link>
      </div>
    </div>

    <div v-if="errorMessage" class="error-alert">
      {{ errorMessage }}
    </div>

    <form class="pos-layout" @submit.prevent="handleSubmitSale">
      <!-- Left Column: Items Builder -->
      <div class="pos-main card">
        <div class="card-header">
          <div class="card-header-left">
            <h3>Lignes de Produits</h3>
            <div class="price-tier-switcher" role="group" aria-label="Tarif de vente">
              <span class="tier-switcher-label">Tarif :</span>
              <button
                v-for="opt in priceTierOptions"
                :key="opt.value"
                type="button"
                class="tier-switch-btn"
                :class="{ active: selectedPriceTier === opt.value }"
                :title="`${opt.label} (${opt.arabic})`"
                @click="applyGlobalPriceTier(opt.value)"
              >
                {{ opt.label }}
              </button>
            </div>
          </div>
          <button type="button" class="add-row-btn" @click="addLineItem">
            + Ajouter une Ligne de Produit
          </button>
        </div>

        <div class="items-table-wrapper">
          <table class="items-table">
            <thead>
              <tr>
                <th class="col-product">Produit</th>
                <th class="col-avail">Disponible</th>
                <th class="col-price">Prix Unitaire</th>
                <th class="col-qty">Quantité</th>
                <th class="col-subtotal">Sous-total</th>
                <th class="col-action"></th>
              </tr>
            </thead>
            <tbody>
              <template v-for="(item, idx) in lineItems" :key="item._uid">
                <tr
                  class="item-main-row"
                  :class="{
                    'has-shortfall': item.productId && item.quantity > getAvailableStock(item.productId)
                  }"
                >
                  <td class="col-product">
                    <AppProductCombobox
                      v-model="item.productId"
                      :stock-list="storeStock"
                      :price-tier="selectedPriceTier"
                      placeholder="Taper nom ou réf (ex: DCD796)..."
                      required
                      @update:model-value="() => onProductSelect(item)"
                    />
                  </td>
                  <td class="col-avail font-mono">
                    <span :class="getAvailableStock(item.productId) < item.quantity ? 'text-danger font-bold' : 'text-success'">
                      {{ formatNumber(getAvailableStock(item.productId)) }} u.
                    </span>
                  </td>
                  <td class="col-price">
                    <div class="price-cell-stack">
                      <input
                        v-model.number="item.unitPrice"
                        type="number"
                        min="0"
                        step="any"
                        class="app-input price-input font-mono"
                        placeholder="0.00"
                        required
                        @input="item.priceTier = undefined"
                      />
                      <div v-if="item.productId && getProductById(item.productId)" class="line-tier-pills">
                        <button
                          type="button"
                          class="mini-tier-btn"
                          :class="{ active: item.priceTier === 'gros' }"
                          :title="`Prix Gros (بالجملة) : ${formatCurrency(getProductById(item.productId)!.salePrice)}`"
                          @click="applyLinePriceTier(item, 'gros')"
                        >
                          G
                        </button>
                        <button
                          type="button"
                          class="mini-tier-btn"
                          :class="{ active: item.priceTier === 'detail' }"
                          :disabled="!(getProductById(item.productId)!.retailPrice > 0)"
                          :title="getProductById(item.productId)!.retailPrice > 0
                            ? `Prix Détail (بالتجزئة) : ${formatCurrency(getProductById(item.productId)!.retailPrice)}`
                            : 'Prix Détail non défini'"
                          @click="applyLinePriceTier(item, 'detail')"
                        >
                          D
                        </button>
                        <button
                          type="button"
                          class="mini-tier-btn"
                          :class="{ active: item.priceTier === 'reparateur' }"
                          :disabled="!(getProductById(item.productId)!.repairerPrice > 0)"
                          :title="getProductById(item.productId)!.repairerPrice > 0
                            ? `Prix Réparateur (للمصلحين) : ${formatCurrency(getProductById(item.productId)!.repairerPrice)}`
                            : 'Prix Réparateur non défini'"
                          @click="applyLinePriceTier(item, 'reparateur')"
                        >
                          R
                        </button>
                      </div>
                    </div>
                  </td>
                  <td class="col-qty">
                    <input
                      v-model.number="item.quantity"
                      type="number"
                      min="1"
                      class="app-input qty-input"
                      required
                    />
                  </td>
                  <td class="col-subtotal font-mono font-bold">
                    {{ formatCurrency((item.unitPrice || 0) * (item.quantity || 0)) }}
                  </td>
                  <td class="col-action">
                    <div class="row-actions">
                      <button
                        type="button"
                        class="action-icon-btn remove-btn"
                        :disabled="lineItems.length <= 1"
                        title="Supprimer cette ligne"
                        @click="removeLineItem(idx)"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
        <!-- Persistent Cart Running Summary Footer -->
        <div class="pos-cart-footer">
          <div class="cart-summary-info">
            <span class="cart-summary-badge">{{ lineItems.length }} {{ lineItems.length > 1 ? 'lignes' : 'ligne' }}</span>
            <span class="cart-summary-units">({{ formatNumber(totalQuantity) }} {{ totalQuantity > 1 ? 'unités' : 'unité' }})</span>
          </div>
          <div class="cart-summary-total">
            <span class="cart-summary-label">Cumul panier :</span>
            <strong class="cart-summary-amount font-mono">{{ formatCurrency(totalAmount) }}</strong>
          </div>
        </div>
      </div>

      <!-- Right Column: Summary & Payment -->
      <div class="pos-sidebar card">
        <h3>Détails & Règlement</h3>

        <div class="sidebar-form">
          <!-- Employee -->
          <div class="app-input-group">
            <label class="input-label">Agent Commercial / Vendeur</label>
            <select
              v-model.number="selectedEmployeeId"
              class="app-select"
            >
              <option :value="null">-- Non spécifié --</option>
              <option v-for="emp in employees" :key="emp.id" :value="emp.id">
                {{ emp.fullName }} ({{ emp.position }})
              </option>
            </select>
          </div>

          <!-- Date -->
          <div class="app-input-group">
            <label class="input-label">Date de la Vente</label>
            <input
              v-model="saleDate"
              type="datetime-local"
              step="1"
              class="app-input"
              required
            />
          </div>

          <!-- Client Selection -->
          <div class="app-input-group">
            <label class="input-label">Compte Client *</label>
            <AppClientCombobox
              v-model="selectedClientId"
              placeholder="Taper nom, code ou téléphone..."
              @select="onClientSelect"
            />

            <!-- Client Real-time Balance Badge -->
            <div v-if="selectedClient" class="client-balance-box">
              <span class="balance-title">Solde Actuel :</span>
              <strong :class="['balance-amount', selectedClient.currentBalance > 0 ? 'debt' : (selectedClient.currentBalance < 0 ? 'credit' : 'settled')]">
                {{ formatCurrency(selectedClient.currentBalance) }}
              </strong>
              <span v-if="selectedClient.currentBalance < 0" class="advance-notice">
                💡 Avance disponible de {{ formatCurrency(Math.abs(selectedClient.currentBalance)) }}
              </span>
            </div>
          </div>

          <!-- Customer details text -->
          <AppInput
            v-model="customerName"
            label="Nom sur Facture"
            :placeholder="selectedClient?.isDefault ? 'Nom du Client' : 'Nom du Client'"
          />

          <AppInput
            v-model="customerPhone"
            label="Téléphone"
            :placeholder="selectedClient?.isDefault ? 'Numéro du Client' : 'Numéro du Client'"
          />

          <!-- Payment Condition Section -->
          <div class="payment-condition-box">
            <label class="input-label font-bold">Conditions de Règlement *</label>

            <!-- Walk-in Cash Only Notice -->
            <div v-if="selectedClient?.isDefault" class="walkin-cash-notice">
              <span>💡 Le <strong>Client Passager</strong> règle obligatoirement au <strong>comptant (100%)</strong>. Les options de crédit/acompte sont réservées aux comptes clients réguliers.</span>
            </div>

            <!-- Advance Credit Banner & Toggle -->
            <div v-else-if="isAdvanceCreditAvailable" class="advance-credit-banner">
              <div class="advance-credit-header">
                <div class="advance-credit-info">
                  <span class="advance-badge">💡 Avoir disponible</span>
                  <strong class="text-success font-mono">{{ formatCurrency(clientAvailableAdvance) }}</strong>
                </div>
                <label class="advance-toggle-label">
                  <input v-model="useAdvanceCredit" type="checkbox" class="advance-checkbox" />
                  <span class="font-bold">Imputer l'avoir disponible sur cette facture</span>
                </label>
              </div>

              <div v-if="useAdvanceCredit" class="advance-deduction-summary">
                <div class="advance-math-row">
                  <span>Total de la facture :</span>
                  <span class="font-mono">{{ formatCurrency(totalAmount) }}</span>
                </div>
                <div class="advance-math-row text-success">
                  <span>Avoir client déduit :</span>
                  <span class="font-mono font-bold">- {{ formatCurrency(effectiveAdvanceDeduction) }}</span>
                </div>
                <div class="advance-math-row highlight-net">
                  <span class="font-bold">Net restant à régler :</span>
                  <span class="font-mono font-bold">{{ formatCurrency(netRemainingAfterAdvance) }}</span>
                </div>
                <div v-if="isFullyCoveredByAdvance" class="advance-covered-pill">
                  ✔ Facture entièrement couverte par l'avoir client. Règlement comptant automatique (Payée à 100%).
                </div>
              </div>

              <div v-else class="advance-optout-warning">
                ⚠️ <strong>Avoir non appliqué :</strong> Le montant total sera traité sans toucher à l'avoir du client. Cette décision sera consignée dans le journal d'audit.
              </div>
            </div>

            <!-- Condition Radios (if not 100% covered by advance credit) -->
            <div v-if="!isFullyCoveredByAdvance" class="condition-radios">
              <label class="condition-radio">
                <input v-model="paymentCondition" type="radio" value="FULL_CASH" />
                <div class="radio-content">
                  <strong>{{ effectiveAdvanceDeduction > 0 ? 'Comptant sur le reste' : 'Comptant (Payé à 100%)' }}</strong>
                  <span>{{ effectiveAdvanceDeduction > 0 ? `Règlement immédiat de ${formatCurrency(netRemainingAfterAdvance)}` : 'Règlement immédiat' }}</span>
                </div>
              </label>

              <label :class="['condition-radio', { 'is-disabled': selectedClient?.isDefault }]">
                <input
                  v-model="paymentCondition"
                  type="radio"
                  value="CREDIT"
                  :disabled="selectedClient?.isDefault"
                />
                <div class="radio-content">
                  <strong>{{ effectiveAdvanceDeduction > 0 ? 'Reste à crédit (Dette)' : 'À Crédit (Non payé)' }}</strong>
                  <span>{{ effectiveAdvanceDeduction > 0 ? `Ajoute ${formatCurrency(netRemainingAfterAdvance)} à la dette client` : 'Ajoute la dette au compte client' }}</span>
                </div>
              </label>

              <label :class="['condition-radio', { 'is-disabled': selectedClient?.isDefault }]">
                <input
                  v-model="paymentCondition"
                  type="radio"
                  value="PARTIAL_DOWNPAYMENT"
                  :disabled="selectedClient?.isDefault"
                />
                <div class="radio-content">
                  <strong>{{ effectiveAdvanceDeduction > 0 ? 'Acompte sur le reste' : 'Acompte (Versement partiel)' }}</strong>
                  <span>Paiement partiel à la caisse</span>
                </div>
              </label>
            </div>

            <!-- Downpayment amount input -->
            <div v-if="paymentCondition === 'PARTIAL_DOWNPAYMENT' && !isFullyCoveredByAdvance" class="downpayment-input-group">
              <label class="input-label">Montant de l'Acompte (DZD) * (Max: {{ formatCurrency(netRemainingAfterAdvance) }})</label>
              <input
                v-model.number="downpaymentAmount"
                type="number"
                min="1"
                :max="netRemainingAfterAdvance"
                step="any"
                placeholder="0.00"
                class="app-input"
                required
              />
            </div>

            <!-- Payment Method (if cash paid > 0) -->
            <div v-if="calculatedCashPaidAmount > 0" class="payment-method-group">
              <label class="input-label">Mode d'Encaissement (pour le versement physique)</label>
              <select v-model="paymentMethod" class="app-select">
                <option value="CASH">Espèces</option>
                <option value="CHECK">Chèque Bancaire</option>
                <option value="BANK_TRANSFER">Virement Bancaire</option>
                <option value="CARD">Carte Bancaire (CIB/Edahabia)</option>
              </select>
            </div>
          </div>
        </div>

        <div class="summary-divider" />

        <div class="summary-totals">
          <div class="summary-row">
            <span>Nombre d'articles :</span>
            <strong>{{ lineItems.length }} {{ lineItems.length > 1 ? 'lignes' : 'ligne' }}</strong>
          </div>
          <div class="summary-row total-highlight">
            <span>Total Facture :</span>
            <span class="font-mono text-h2 font-bold">{{ formatCurrency(totalAmount) }}</span>
          </div>

          <div v-if="effectiveAdvanceDeduction > 0" class="summary-row text-success">
            <span>Imputation Avoir Client :</span>
            <strong class="font-mono font-bold">- {{ formatCurrency(effectiveAdvanceDeduction) }}</strong>
          </div>

          <div v-if="calculatedCashPaidAmount > 0" class="summary-row">
            <span>Versement Immédiat ({{ paymentMethod }}) :</span>
            <strong class="font-mono text-success">{{ formatCurrency(calculatedCashPaidAmount) }}</strong>
          </div>

          <div class="summary-row">
            <span>Total Règlement Immédiat :</span>
            <strong class="font-mono text-success font-bold">{{ formatCurrency(calculatedPaidAmount) }}</strong>
          </div>

          <div v-if="calculatedRemainingDebt > 0" class="summary-row">
            <span>Reste à percevoir (Dette) :</span>
            <strong class="text-danger font-bold font-mono">{{ formatCurrency(calculatedRemainingDebt) }}</strong>
          </div>
          <div v-else class="summary-row">
            <span>Reste Dû :</span>
            <strong class="text-success font-bold font-mono">0,00 DZD (Soldée)</strong>
          </div>
        </div>

        <AppButton
          type="submit"
          variant="primary"
          size="lg"
          :loading="submitting"
        >
          Confirmer la Facture ({{ formatCurrency(totalAmount) }})
        </AppButton>
      </div>
    </form>
  </div>
</template>

<style scoped>
.pos-view {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.error-alert {
  background-color: var(--color-danger-bg, rgba(239, 68, 68, 0.1));
  color: var(--color-danger, #ef4444);
  border: 1px solid var(--color-danger-border, rgba(239, 68, 68, 0.3));
  padding: 12px 16px;
  border-radius: var(--radius-sm);
  font-size: 13px;
}

.pos-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 16px;
  align-items: start;
}

.pos-main {
  position: sticky;
  top: 76px;
  max-height: calc(100vh - 92px);
  display: flex;
  flex-direction: column;
  align-self: start;
  min-width: 0;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 12px;
  flex-shrink: 0;
}

.card-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.card-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--color-text-primary);
}

.price-tier-switcher {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 6px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.tier-switcher-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-secondary);
  margin-right: 2px;
}

.tier-switch-btn {
  padding: 3px 8px;
  font-size: 11.5px;
  font-weight: 600;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.tier-switch-btn:hover {
  color: var(--color-primary);
  background: rgba(59, 130, 246, 0.08);
}

.tier-switch-btn.active {
  background: var(--color-primary);
  color: #ffffff;
}

.add-row-btn {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  color: var(--color-primary);
  font-weight: 600;
  font-size: 13px;
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.add-row-btn:hover {
  background-color: var(--color-primary-subtle, rgba(59, 130, 246, 0.1));
}

.items-table-wrapper {
  flex: 1;
  overflow-y: auto;
  overflow-x: auto;
  min-height: 0;
}

.items-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.items-table th {
  position: sticky;
  top: 0;
  background: var(--color-bg);
  z-index: 2;
  box-shadow: 0 1px 0 var(--color-border);
  text-align: left;
  padding: 8px 6px;
  color: var(--color-text-secondary);
  font-weight: 600;
  font-size: 12px;
  border-bottom: 1px solid var(--color-border);
}

.pos-cart-footer {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  margin-top: 10px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.cart-summary-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cart-summary-badge {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary);
  background: var(--color-primary-subtle, rgba(59, 130, 246, 0.1));
  padding: 2px 8px;
  border-radius: var(--radius-full, 9999px);
}

.cart-summary-units {
  font-size: 12px;
  color: var(--color-text-secondary);
}

.cart-summary-total {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.cart-summary-label {
  font-size: 13px;
  color: var(--color-text-secondary);
  font-weight: 500;
}

.cart-summary-amount {
  font-size: 15px;
  color: var(--color-primary);
  font-weight: 700;
}

.items-table td {
  padding: 6px 4px;
  border-bottom: 1px solid var(--color-border-subtle, rgba(0, 0, 0, 0.04));
  vertical-align: middle;
}

.col-product {
  width: 44%;
  min-width: 180px;
}

.col-avail {
  width: 70px;
  min-width: 65px;
  text-align: center;
  white-space: nowrap;
}

.col-price {
  width: 118px;
  min-width: 104px;
}

.price-cell-stack {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.line-tier-pills {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 3px;
}

.mini-tier-btn {
  height: 18px;
  min-width: 22px;
  padding: 0 5px;
  font-size: 10px;
  font-weight: 700;
  border: 1px solid var(--color-border);
  border-radius: 3px;
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.mini-tier-btn:hover:not(:disabled) {
  border-color: var(--color-primary);
  color: var(--color-primary);
}

.mini-tier-btn.active {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: #ffffff;
}

.mini-tier-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.col-qty {
  width: 65px;
  min-width: 55px;
}

.col-subtotal {
  width: 110px;
  min-width: 95px;
  text-align: right;
  white-space: nowrap;
}

.col-action {
  width: 72px;
  min-width: 72px;
  text-align: center;
}

.price-input {
  width: 100%;
  height: 38px;
  text-align: right;
  padding: 6px 8px;
}

.qty-input {
  width: 100%;
  height: 38px;
  text-align: center;
  padding: 6px 4px;
}

.remove-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid rgba(239, 68, 68, 0.25);
  background: rgba(239, 68, 68, 0.06);
  color: var(--color-danger, #ef4444);
  border-radius: var(--radius-sm, 6px);
  cursor: pointer;
  transition: all var(--transition-fast);
  padding: 0;
}

.remove-btn:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.16);
  border-color: #ef4444;
}

.remove-btn:disabled {
  opacity: 0.2;
  cursor: not-allowed;
  border-color: transparent;
  background: transparent;
}

.pos-sidebar {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pos-sidebar h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--color-text-primary);
}

.sidebar-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.app-input-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.input-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-secondary);
}

.app-input,
.app-select {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  font-size: 13px;
  background: var(--color-bg);
  color: var(--color-text-primary);
  outline: none;
}

.client-balance-box {
  display: flex;
  flex-direction: column;
  background: var(--color-bg-subtle, rgba(0, 0, 0, 0.02));
  border: 1px solid var(--color-border-subtle, rgba(0, 0, 0, 0.05));
  border-radius: var(--radius-sm);
  padding: 8px 10px;
  margin-top: 4px;
  font-size: 12px;
}

.balance-title {
  color: var(--color-text-secondary);
  font-size: 11px;
}

.balance-amount {
  font-size: 14px;
  margin: 2px 0;
}

.balance-amount.debt {
  color: #ef4444;
}

.balance-amount.credit {
  color: #10b981;
}

.balance-amount.settled {
  color: #64748b;
}

.advance-notice {
  font-size: 11px;
  color: #10b981;
  font-weight: 500;
}

.payment-condition-box {
  background: var(--color-bg-subtle, rgba(0, 0, 0, 0.02));
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.walkin-cash-notice {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  background-color: #eff6ff;
  border: 1px solid #bfdbfe;
  border-radius: var(--radius-sm, 6px);
  font-size: 11px;
  color: #1e40af;
  line-height: 1.35;
}

.condition-radios {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.condition-radio {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  cursor: pointer;
  font-size: 12px;
  padding: 4px;
  border-radius: 4px;
  transition: all var(--transition-fast);
}

.condition-radio.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
  background-color: transparent;
}

.condition-radio input {
  margin-top: 3px;
}

.radio-content {
  display: flex;
  flex-direction: column;
}

.radio-content strong {
  color: var(--color-text-primary);
}

.radio-content span {
  font-size: 11px;
  color: var(--color-text-secondary);
}

.downpayment-input-group,
.payment-method-group {
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.summary-divider {
  height: 1px;
  background: var(--color-border);
  margin: 4px 0;
}

.summary-totals {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.summary-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
}

.total-highlight {
  padding: 8px 0;
  border-top: 1px dashed var(--color-border);
  border-bottom: 1px dashed var(--color-border);
}

.debt-breakdown {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  padding: 6px 8px;
  background: var(--color-bg-subtle);
  border-radius: var(--radius-sm);
}

.font-mono {
  font-family: monospace;
}

.font-bold {
  font-weight: 700;
}

.text-danger {
  color: #ef4444;
}

.text-success {
  color: #10b981;
}

.text-h2 {
  font-size: 18px;
}

.advance-credit-banner {
  background: var(--color-bg-subtle, #f8fafc);
  border: 1px solid #10b981;
  border-radius: var(--radius-md, 8px);
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.advance-credit-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.advance-credit-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.advance-badge {
  background: rgba(16, 185, 129, 0.15);
  color: #059669;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 9999px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.advance-toggle-label {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  font-size: 12px;
  user-select: none;
}

.advance-checkbox {
  width: 16px;
  height: 16px;
  cursor: pointer;
  accent-color: #10b981;
}

.advance-deduction-summary {
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: var(--color-bg-surface, #ffffff);
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 12px;
}

.advance-math-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.highlight-net {
  border-top: 1px dashed var(--color-border, #e2e8f0);
  padding-top: 4px;
  margin-top: 2px;
  color: var(--color-text-primary);
}

.advance-covered-pill {
  background: rgba(16, 185, 129, 0.12);
  color: #065f46;
  border: 1px solid rgba(16, 185, 129, 0.3);
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 11px;
  margin-top: 4px;
}

.advance-optout-warning {
  background: rgba(245, 158, 11, 0.12);
  color: #92400e;
  border: 1px solid rgba(245, 158, 11, 0.3);
  padding: 8px 10px;
  border-radius: 6px;
  font-size: 11px;
  line-height: 1.4;
}

/* Inter-Warehouse Shortfall & Split Indicators */
.item-main-row.has-shortfall td {
  border-bottom: none;
  background: rgba(254, 242, 242, 0.35);
}

.item-main-row.has-allocations td {
  border-bottom: none;
  background: rgba(240, 253, 244, 0.35);
}

.item-shortfall-subrow td {
  padding-top: 0;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--color-border);
}

.item-shortfall-subrow.is-warning td {
  background: rgba(254, 242, 242, 0.35);
}

.item-shortfall-subrow.is-success td {
  background: rgba(240, 253, 244, 0.35);
}

.col-subrow-status {
  padding-left: 8px;
  vertical-align: middle;
}

.shortfall-status-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.shortfall-chip {
  background: #fee2e2;
  color: #dc2626;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid #fca5a5;
  letter-spacing: 0.2px;
}

.allocated-chip {
  background: #dcfce7;
  color: #15803d;
  font-size: 11px;
  font-weight: 700;
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid #86efac;
}

.shortfall-hint {
  font-size: 11px;
  color: #64748b;
  font-weight: 500;
}

.col-subrow-action {
  padding: 2px 4px 6px 4px;
  vertical-align: middle;
}

.col-subrow-spacer {
  width: 72px;
  min-width: 72px;
}

.btn-split-modal-trigger {
  width: 100%;
  height: 34px;
  background: #eff6ff;
  color: #1d4ed8;
  border: 1.5px solid #93c5fd;
  font-size: 12px;
  font-weight: 600;
  padding: 0 12px;
  border-radius: 6px;
  cursor: pointer;
  transition: all 0.2s ease;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  box-shadow: 0 1px 2px rgba(37, 99, 235, 0.08);
}

.btn-split-modal-trigger:hover {
  background: #2563eb;
  color: #ffffff;
  border-color: #2563eb;
  box-shadow: 0 2px 6px rgba(37, 99, 235, 0.25);
  transform: translateY(-1px);
}

.btn-split-modal-trigger:active {
  transform: translateY(0);
}

.btn-split-modal-trigger.is-allocated {
  background: #f0fdf4;
  color: #15803d;
  border-color: #86efac;
  box-shadow: 0 1px 2px rgba(22, 163, 74, 0.08);
}

.btn-split-modal-trigger.is-allocated:hover {
  background: #16a34a;
  color: #ffffff;
  border-color: #16a34a;
  box-shadow: 0 2px 6px rgba(22, 163, 74, 0.25);
}

.trigger-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.action-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid transparent;
  cursor: pointer;
  transition: all 0.15s ease;
  background: transparent;
  padding: 0;
}

.transfer-icon-btn {
  color: #64748b;
  border: 1px solid #cbd5e1;
  background: #f8fafc;
}

.transfer-icon-btn:hover:not(:disabled) {
  background: #eff6ff;
  color: #2563eb;
  border-color: #93c5fd;
}

.transfer-icon-btn:disabled {
  opacity: 0.28;
  cursor: not-allowed;
  background: #f8fafc;
  border-color: #e2e8f0;
  color: #94a3b8;
  pointer-events: auto;
}

.transfer-icon-btn:disabled:hover {
  background: #f8fafc;
  border-color: #e2e8f0;
  color: #94a3b8;
  transform: none;
  box-shadow: none;
}

.transfer-icon-btn.is-shortfall {
  color: #dc2626;
  background: #fee2e2;
  border-color: #fca5a5;
  cursor: pointer;
}

.transfer-icon-btn.is-shortfall:hover:not(:disabled) {
  background: #fecaca;
  border-color: #f87171;
  color: #b91c1c;
}

.transfer-icon-btn.is-active {
  color: #15803d;
  background: #dcfce7;
  border-color: #86efac;
  cursor: pointer;
}

.transfer-icon-btn.is-active:hover:not(:disabled) {
  background: #bbf7d0;
  border-color: #4ade80;
  color: #166534;
}

.shortfall-chip.clickable,
.allocated-chip.clickable {
  cursor: pointer;
  user-select: none;
  transition: all 0.15s ease;
}

.shortfall-chip.clickable:hover {
  background: #fecaca;
  border-color: #f87171;
  color: #b91c1c;
}

.allocated-chip.clickable:hover {
  background: #bbf7d0;
  border-color: #4ade80;
}

/* Pickup Slips Modal */
.vouchers-modal-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.vouchers-alert-success {
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #065f46;
  padding: 10px 14px;
  border-radius: 6px;
  font-size: 13px;
  line-height: 1.4;
}

.voucher-tabs {
  display: flex;
  gap: 8px;
  border-bottom: 1px solid #e2e8f0;
  padding-bottom: 8px;
  overflow-x: auto;
}

.voucher-tab-btn {
  background: #f1f5f9;
  border: 1px solid #cbd5e1;
  color: #475569;
  font-size: 12px;
  font-weight: 600;
  padding: 6px 12px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s;
}

.voucher-tab-btn.active {
  background: #1e3a8a;
  color: white;
  border-color: #1e3a8a;
}

.voucher-preview-area {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 16px;
  max-height: 520px;
  overflow-y: auto;
}

.voucher-modal-footer {
  display: flex;
  justify-content: flex-end;
  width: 100%;
}

@media (max-width: 1024px) {
  .pos-layout {
    grid-template-columns: 1fr;
  }

  .pos-main {
    position: static;
    max-height: none;
  }

  .items-table-wrapper {
    max-height: 480px;
  }
}
</style>
