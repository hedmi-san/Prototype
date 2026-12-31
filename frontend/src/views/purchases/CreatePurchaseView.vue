<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useProductStore } from '../../stores/product.store';
import { useSupplierStore } from '../../stores/supplier.store';
import { useStockSelectionStore } from '../../stores/stockSelection.store';
import { inventoryService } from '../../services/operations.service';
import { purchaseService } from '../../services/purchase.service';
import { supplierService } from '../../services/supplier.service';
import type { Product, Stock, Supplier, Purchase } from '../../types';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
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
const stockSelectionStore = useStockSelectionStore();

const mode = computed<'direct' | 'order' | 'receive'>(() => {
  const m = route.meta.mode as string | undefined;
  if (m === 'order' || m === 'receive') return m;
  return 'direct';
});
const purchaseId = computed<number | null>(() => (route.params.id ? Number(route.params.id) : null));
const isOrderMode = computed(() => mode.value === 'order');
const isEditOrderMode = computed(() => mode.value === 'order' && Boolean(purchaseId.value));
const isReceiveMode = computed(() => mode.value === 'receive' && Boolean(purchaseId.value));
const isDirectMode = computed(() => mode.value === 'direct');
const isConfirmIntent = computed(() => isEditOrderMode.value && route.query.intent === 'confirm');
const canConfirmOrder = computed(() => isEditOrderMode.value && loadedPurchase.value?.status === 'PENDING');

const loadedPurchase = ref<Purchase | null>(null);
const seededFromStockSelection = ref(false);
const blockedOrderError = ref('');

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
  fallbackLabel: string;
  quantity: number;
  unitPrice: number;
  lastPurchasePrice: number;
  lastPurchaseDate: string | null;
  lastSupplierName: string | null;
  hasPurchaseHistory: boolean;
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
    fallbackLabel: '',
    quantity: 1,
    unitPrice: 0,
    lastPurchasePrice: 0,
    lastPurchaseDate: null,
    lastSupplierName: null,
    hasPurchaseHistory: false,
    catalogPurchasePrice: 0,
    catalogSalePrice: 0,
    updateProductPrice: false,
    userTouchedCheckbox: false,
    ...initial,
  };
}

const lineItems = ref<PurchaseLine[]>([createLine()]);

const pageTitle = computed(() => {
  if (isEditOrderMode.value) {
    if (isConfirmIntent.value && loadedPurchase.value?.status === 'PENDING') {
      return `Comparer & Confirmer ${loadedPurchase.value?.purchaseNumber || "Bon d'Achat"}`.trim();
    }
    return `Modifier Bon d'Achat ${loadedPurchase.value?.purchaseNumber || ''}`.trim();
  }
  if (isOrderMode.value) {
    return "Nouveau Bon d'Achat (En attente)";
  }
  if (isReceiveMode.value) {
    return `Réceptionner Bon d'Achat ${loadedPurchase.value?.purchaseNumber || ''}`.trim();
  }
  return 'Nouvel Achat / Réception de Stock';
});

const pageSubtitle = computed(() => {
  if (isEditOrderMode.value) {
    if (loadedPurchase.value?.status === 'PENDING') {
      return "Comparez les prix proposés par le fournisseur avec votre dernier prix d'achat, retirez les articles trop chers puis confirmez la commande";
    }
    return 'Ajustez le fournisseur, les quantités et les prix convenus sans impacter le stock ni le compte fournisseur';
  }
  if (isOrderMode.value) {
    return "Demande de prix / commande fournisseur : aucun impact sur le stock ni le compte fournisseur avant réception";
  }
  if (isReceiveMode.value) {
    return "Confirmez les quantités réellement livrées, les prix d'achat et le règlement pour entrer la marchandise en stock";
  }
  return "Approvisionnement fournisseur, entrée en stock immédiate et mise à jour sélective des prix d'achat";
});

const backButtonLabel = computed(() => {
  if (isOrderMode.value && !isEditOrderMode.value && seededFromStockSelection.value) {
    return '← Retour au stock';
  }
  return '← Retour aux achats';
});

function handleBack() {
  if (isOrderMode.value && !isEditOrderMode.value && seededFromStockSelection.value) {
    router.push('/inventory');
    return;
  }
  router.push('/purchases');
}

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

async function hydrateSupplierById(supId: number | null) {
  if (!supId) {
    selectedSupplierId.value = null;
    selectedSupplierObj.value = null;
    return;
  }
  selectedSupplierId.value = supId;
  const cached = supplierStore.getSupplierById(supId);
  if (cached) {
    selectedSupplierObj.value = cached;
    return;
  }
  try {
    selectedSupplierObj.value = await supplierService.getSupplierById(supId);
  } catch {
    selectedSupplierObj.value = null;
  }
}

async function initForm() {
  loading.value = true;
  errorMessage.value = '';
  blockedOrderError.value = '';
  createdPurchase.value = null;
  loadedPurchase.value = null;
  seededFromStockSelection.value = false;
  supplierInvoiceNumber.value = '';
  notes.value = '';
  purchaseDate.value = getLocalDefaultDateTime();
  paymentCondition.value = 'FULL_CASH';
  downpaymentAmount.value = 0;
  paymentMethod.value = 'CASH';
  useAdvanceCredit.value = true;

  // For order creation from stock selection, seed lines immediately from snapshots (handles 100+ items without refetching stock)
  if (isOrderMode.value && !isEditOrderMode.value) {
    selectedSupplierId.value = null;
    selectedSupplierObj.value = null;
    if (stockSelectionStore.products.length > 0) {
      seededFromStockSelection.value = true;
      lineItems.value = stockSelectionStore.products.map((snap) =>
        createLine({
          productId: snap.productId,
          fallbackLabel: `[${snap.reference}] ${snap.name}${snap.brand ? ` (${snap.brand})` : ''}`,
          quantity: 1,
          unitPrice: Number(snap.purchasePrice || 0),
          lastPurchasePrice: Number(snap.purchasePrice || 0),
          catalogPurchasePrice: Number(snap.purchasePrice || 0),
          catalogSalePrice: Number(snap.salePrice || 0),
        })
      );
    } else {
      lineItems.value = [createLine()];
    }
  } else {
    lineItems.value = [createLine()];
  }

  try {
    const loaders: Promise<any>[] = [
      productStore.fetchProducts(),
      supplierStore.fetchSuppliers({ limit: 500, activeOnly: true }),
    ];
    if (!isOrderMode.value) {
      loaders.push(
        inventoryService.getStock({ limit: 500 }).then((stockRes) => {
          storeStock.value = stockRes.items;
        })
      );
    }

    if (isEditOrderMode.value || isReceiveMode.value) {
      const targetId = purchaseId.value!;
      const [fetchedPurchase] = await Promise.all([
        purchaseService.getPurchaseById(targetId),
        ...loaders,
      ]);
      loadedPurchase.value = fetchedPurchase;

      if (fetchedPurchase.status !== 'PENDING' && fetchedPurchase.status !== 'CONFIRMED') {
        blockedOrderError.value =
          fetchedPurchase.status === 'COMPLETED'
            ? `Le bon d'achat ${fetchedPurchase.purchaseNumber} a déjà été réceptionné.`
            : `Le bon d'achat ${fetchedPurchase.purchaseNumber} est annulé.`;
        return;
      }

      await hydrateSupplierById(fetchedPurchase.supplierId ?? null);
      notes.value = fetchedPurchase.notes || '';
      lineItems.value =
        fetchedPurchase.items && fetchedPurchase.items.length > 0
          ? fetchedPurchase.items.map((item) => {
              const catProd = productStore.getProductById(item.productId);
              const catalogPurchasePrice = Number(
                item.currentProductPurchasePrice ?? catProd?.purchasePrice ?? item.unitPrice ?? 0
              );
              const lastPurchasePrice = Number(
                item.lastPurchasePrice ?? catalogPurchasePrice
              );
              const catalogSalePrice = Number(catProd?.salePrice ?? 0);
              const unitPrice = Number(item.unitPrice ?? 0);
              const priceChanged = Math.abs(unitPrice - catalogPurchasePrice) > 0.001;
              return createLine({
                productId: item.productId,
                fallbackLabel: `[${item.productReference}] ${item.productName}${item.productBrand ? ` (${item.productBrand})` : ''}`,
                quantity: Number(item.quantity || 1),
                unitPrice,
                lastPurchasePrice,
                lastPurchaseDate: item.lastPurchaseDate ?? null,
                lastSupplierName: item.lastSupplierName ?? null,
                hasPurchaseHistory: Boolean(item.hasPurchaseHistory),
                catalogPurchasePrice,
                catalogSalePrice,
                updateProductPrice: isReceiveMode.value ? priceChanged : false,
              });
            })
          : [createLine()];
      return;
    }

    await Promise.all(loaders);

    if (isDirectMode.value) {
      const querySupId = route.query.supplierId ? Number(route.query.supplierId) : null;
      if (querySupId) {
        await hydrateSupplierById(querySupId);
      } else if (supplierStore.suppliers.length > 0) {
        const defSup = supplierStore.suppliers.find((s) => s.isDefault) || supplierStore.suppliers[0];
        selectedSupplierId.value = defSup.id;
        selectedSupplierObj.value = defSup;
      }
    }
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || err.message || "Erreur lors du chargement du bon d'achat";
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  initForm();
});

watch(
  () => route.fullPath,
  () => {
    initForm();
  }
);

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
    line.fallbackLabel = `[${product.reference}] ${product.name}${product.brand ? ` (${product.brand})` : ''}`;
    line.catalogPurchasePrice = Number(product.purchasePrice || 0);
    line.lastPurchasePrice = Number(product.purchasePrice || 0);
    line.lastPurchaseDate = null;
    line.lastSupplierName = null;
    line.hasPurchaseHistory = false;
    line.catalogSalePrice = Number(product.salePrice || 0);
    line.unitPrice = Number(product.purchasePrice || 0);
    line.updateProductPrice = false;
    line.userTouchedCheckbox = false;
  }
}

function getLastPriceTooltip(line: PurchaseLine): string {
  if (!line.productId) return '';
  if (line.hasPurchaseHistory) {
    const supPart = line.lastSupplierName ? ` chez ${line.lastSupplierName}` : '';
    const datePart = line.lastPurchaseDate ? ` le ${formatDateTime(line.lastPurchaseDate, false)}` : '';
    return `Dernier achat réceptionné${supPart}${datePart}`;
  }
  return "Prix d'achat actuel du catalogue (aucun achat réceptionné précédent)";
}

function getPriceComparison(line: PurchaseLine): {
  status: 'higher' | 'lower' | 'same';
  diff: number;
  pct: number | null;
} {
  const refPrice = Number(line.lastPurchasePrice || 0);
  const offered = Number(line.unitPrice || 0);
  const diff = Math.round((offered - refPrice) * 100) / 100;
  const pct = refPrice > 0 ? Math.round((diff / refPrice) * 1000) / 10 : null;
  if (diff > 0.001) return { status: 'higher', diff, pct };
  if (diff < -0.001) return { status: 'lower', diff, pct };
  return { status: 'same', diff: 0, pct: 0 };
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

async function submitPurchase(confirmNow = false) {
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

  if (isOrderMode.value) {
    if (!selectedSupplierId.value) {
      errorMessage.value = "Veuillez sélectionner un fournisseur pour créer le bon d'achat.";
      return;
    }

    submitting.value = true;
    try {
      const orderPayload = {
        supplierId: Number(selectedSupplierId.value),
        notes: notes.value.trim() || undefined,
        items: validLines.map((l) => ({
          productId: Number(l.productId),
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
        })),
      };

      if (isEditOrderMode.value && purchaseId.value) {
        if (confirmNow === true && loadedPurchase.value?.status === 'PENDING') {
          await purchaseService.confirmOrder(purchaseId.value, orderPayload);
          router.push({ path: '/purchases', query: { status: 'CONFIRMED' } });
        } else {
          const updated = await purchaseService.updateOrder(purchaseId.value, orderPayload);
          router.push({ path: '/purchases', query: { status: updated.status || 'PENDING' } });
        }
      } else {
        await purchaseService.createOrder(orderPayload);
        if (seededFromStockSelection.value) {
          stockSelectionStore.clear();
        }
        router.push({ path: '/purchases', query: { status: 'PENDING' } });
      }
    } catch (err: any) {
      errorMessage.value = err.response?.data?.message || err.message || "Erreur lors de l'enregistrement du bon d'achat";
    } finally {
      submitting.value = false;
    }
    return;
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

    const saved =
      isReceiveMode.value && purchaseId.value
        ? await purchaseService.receivePurchase(purchaseId.value, payload)
        : await purchaseService.createPurchase(payload);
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
        <button class="back-btn" @click="handleBack">{{ backButtonLabel }}</button>
        <h1 class="view-title">{{ pageTitle }}</h1>
        <p class="view-subtitle">{{ pageSubtitle }}</p>
      </div>
    </div>

    <!-- Blocked state (trying to edit/receive an already completed/cancelled bon) -->
    <div v-if="blockedOrderError" class="error-banner">
      {{ blockedOrderError }}
      <div style="margin-top: 10px;">
        <AppButton size="sm" variant="secondary" @click="router.push('/purchases')">Retour aux achats</AppButton>
      </div>
    </div>

    <!-- Post-Save Confirmation Banner with Immediate Print Actions -->
    <div v-else-if="createdPurchase" class="success-card">
      <div class="success-head">
        <div>
          <span class="success-pill">
            {{ isReceiveMode ? 'Bon Réceptionné & Stock Incrémenté' : 'Achat Enregistré & Stock Incrémenté' }}
          </span>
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
          <AppButton v-if="isDirectMode" variant="primary" @click="resetForNewPurchase">+ Enregistrer un autre achat</AppButton>
          <AppButton :variant="isDirectMode ? 'ghost' : 'primary'" @click="router.push('/purchases')">Voir l'historique</AppButton>
        </div>
      </div>
    </div>

    <template v-else>
      <div v-if="errorMessage" class="error-banner">{{ errorMessage }}</div>

      <div v-if="canConfirmOrder" class="confirm-guide-banner">
        <strong>Comparaison des prix fournisseur :</strong> comparez chaque prix offert avec votre dernier prix d'achat.
        Retirez (<strong>×</strong>) les articles trop chers pour les commander chez un autre fournisseur, renseignez les prix retenus, puis confirmez la commande.
        Le prix d'achat catalogue sera mis à jour à la réception afin de préserver la valorisation du stock existant.
      </div>

      <div :class="['purchase-layout', { 'order-layout': isOrderMode }]">
        <!-- Left: Supplier & Items -->
        <div class="main-col">
          <!-- Supplier & Metadata Card -->
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">
                {{ isOrderMode ? '1. Fournisseur & Observations' : '1. Fournisseur & Référence Livraison' }}
              </h3>
              <AppButton size="sm" variant="ghost" @click="showNewSupplierModal = true">+ Nouveau Fournisseur</AppButton>
            </div>

            <div class="meta-grid">
              <div class="form-group span-2">
                <label class="form-label">Fournisseur *</label>
                <AppSupplierCombobox
                  v-model="selectedSupplierId"
                  :auto-select-default="isDirectMode"
                  :required="true"
                  @select="onSupplierSelect"
                />
                <span v-if="!isOrderMode && isDefaultSupplier" class="info-hint">
                  Fournisseur Divers / Comptant : règlement comptant intégral obligatoire (aucun crédit ni avance).
                </span>
              </div>

              <template v-if="!isOrderMode">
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
              </template>

              <div class="form-group span-2">
                <label class="form-label">Notes / Observations (Optionnel)</label>
                <input
                  v-model="notes"
                  type="text"
                  class="form-input"
                  :placeholder="isOrderMode ? 'Ex: Demande de prix, délai souhaité...' : 'Ex: Livraison complète, colis vérifiés...'"
                />
              </div>
            </div>
          </div>

          <!-- Line Items Card -->
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">
                {{ isOrderMode ? `2. Articles à Commander (${lineItems.length})` : "2. Articles Achetés & Prix d'Achat" }}
              </h3>
              <AppButton size="sm" variant="secondary" @click="addLine">+ Ajouter une ligne</AppButton>
            </div>

            <div class="lines-table-wrap">
              <table class="lines-table">
                <thead>
                  <tr>
                    <th style="min-width: 240px;">Produit</th>
                    <th style="width: 90px;">Quantité</th>
                    <th style="width: 145px;">Dernier Prix d'Achat</th>
                    <th style="width: 185px;">
                      {{ isOrderMode ? 'Prix Offert / Fourn. (DA)' : "Prix d'Achat Unit. (DA)" }}
                    </th>
                    <th v-if="!isOrderMode" style="width: 175px;">MàJ Prix Catalogue</th>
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
                        :fallback-label="line.fallbackLabel"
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
                      <div v-if="line.productId" class="last-price-cell" :title="getLastPriceTooltip(line)">
                        <span class="font-mono font-bold">{{ formatCurrency(line.lastPurchasePrice) }}</span>
                        <span class="last-price-source">
                          {{ line.hasPurchaseHistory ? (line.lastSupplierName || 'Dernier achat') : 'Prix catalogue' }}
                        </span>
                      </div>
                      <span v-else class="text-muted">—</span>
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
                      <div v-if="line.productId" class="price-cmp-wrap">
                        <span
                          v-if="getPriceComparison(line).status === 'higher'"
                          class="cmp-pill cmp-higher font-mono"
                          title="Plus cher que le dernier prix d'achat — vous pouvez retirer cet article (×)"
                        >
                          +{{ formatCurrency(getPriceComparison(line).diff) }}
                          <template v-if="getPriceComparison(line).pct !== null">
                            (+{{ getPriceComparison(line).pct }}%)
                          </template>
                          ↑
                        </span>
                        <span
                          v-else-if="getPriceComparison(line).status === 'lower'"
                          class="cmp-pill cmp-lower font-mono"
                          title="Moins cher que le dernier prix d'achat"
                        >
                          {{ formatCurrency(getPriceComparison(line).diff) }}
                          <template v-if="getPriceComparison(line).pct !== null">
                            ({{ getPriceComparison(line).pct }}%)
                          </template>
                          ↓
                        </span>
                        <span v-else class="cmp-pill cmp-same">
                          = Identique
                        </span>
                      </div>
                      <div
                        v-if="!isOrderMode && line.productId && line.catalogSalePrice > 0 && line.unitPrice >= line.catalogSalePrice"
                        class="margin-warn"
                      >
                        Attention : coût ≥ prix de vente gros ({{ formatCurrency(line.catalogSalePrice) }})
                      </div>
                    </td>
                    <td v-if="!isOrderMode">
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
                        :title="lineItems.length <= 1 ? 'Pour retirer le dernier article, annulez le bon' : 'Retirer cet article du bon'"
                        @click="removeLine(idx)"
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Order Mode Footer Summary & Submit -->
            <div v-if="isOrderMode" class="order-footer-bar">
              <div class="order-footer-total">
                <span class="text-muted">Total indicatif (hors réception) :</span>
                <strong class="font-mono order-total-value">{{ formatCurrency(grandTotal) }}</strong>
              </div>
              <div class="order-footer-actions">
                <AppButton variant="secondary" @click="handleBack">Annuler</AppButton>
                <template v-if="canConfirmOrder">
                  <AppButton
                    variant="secondary"
                    :loading="submitting"
                    :disabled="loading"
                    @click="submitPurchase(false)"
                  >
                    Enregistrer (Rester en attente)
                  </AppButton>
                  <AppButton
                    variant="primary"
                    :loading="submitting"
                    :disabled="loading"
                    @click="submitPurchase(true)"
                  >
                    Enregistrer &amp; Confirmer la commande
                  </AppButton>
                </template>
                <AppButton
                  v-else
                  variant="primary"
                  :loading="submitting"
                  :disabled="loading"
                  @click="submitPurchase(false)"
                >
                  {{ isEditOrderMode ? 'Enregistrer les modifications' : "Enregistrer le Bon d'Achat (En attente)" }}
                </AppButton>
              </div>
            </div>
          </div>
        </div>

        <!-- Right: Payment & Summary Sidebar (Direct & Receive modes only) -->
        <aside v-if="!isOrderMode" class="summary-col">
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
              @click="submitPurchase(false)"
            >
              {{ isReceiveMode ? 'Valider la Réception & Entrer en Stock' : "Valider l'Achat & Entrer en Stock" }}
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

.confirm-guide-banner {
  background: #eff6ff;
  color: #1e40af;
  border: 1px solid #bfdbfe;
  padding: 11px 14px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.5;
}

.last-price-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 6px;
  cursor: help;
}

.last-price-source {
  font-size: 11px;
  color: #737373;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.price-cmp-wrap {
  margin-top: 4px;
}

.cmp-pill {
  display: inline-block;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
}

.cmp-higher {
  color: #b91c1c;
  background: #fef2f2;
  border: 1px solid #fecaca;
}

.cmp-lower {
  color: #15803d;
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
}

.cmp-same {
  color: #737373;
  background: #f5f5f5;
  border: 1px solid #e5e5e5;
  font-weight: 500;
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

.purchase-layout.order-layout {
  grid-template-columns: 1fr;
}

.order-footer-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  padding-top: 12px;
  border-top: 1px solid #e5e5e5;
}

.order-footer-total {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 13.5px;
}

.order-total-value {
  font-size: 18px;
  color: #171717;
}

.order-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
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
