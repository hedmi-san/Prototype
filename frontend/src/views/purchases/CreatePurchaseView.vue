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
import { formatCurrency, formatDateTime, formatNumber } from '../../utils/formatters';
import AppButton from '../../components/common/AppButton.vue';
import AppDateTimeInput from '../../components/common/AppDateTimeInput.vue';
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
const isDateValid = ref(true);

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
  unitPrice: number | null;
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
    unitPrice: null,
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
      return `Comparer et confirmer ${loadedPurchase.value?.purchaseNumber || "bon d'achat"}`.trim();
    }
    return `Modifier bon d'achat ${loadedPurchase.value?.purchaseNumber || ''}`.trim();
  }
  if (isOrderMode.value) {
    return "Nouveau bon d'achat (commande)";
  }
  if (isReceiveMode.value) {
    return `Réceptionner ${loadedPurchase.value?.purchaseNumber || "bon d'achat"}`.trim();
  }
  return 'Nouvel achat / réception de stock';
});

const pageSubtitle = computed(() => {
  if (isEditOrderMode.value) {
    if (loadedPurchase.value?.status === 'PENDING') {
      return "Comparez les prix proposés par le fournisseur avec votre dernier prix d'achat, ajustez les lignes puis confirmez la commande";
    }
    return 'Ajustez le fournisseur, les quantités et les prix convenus sans impacter le stock ni le compte fournisseur';
  }
  if (isOrderMode.value) {
    return "Demande de prix ou commande fournisseur : aucun impact sur le stock ni le compte fournisseur avant réception";
  }
  if (isReceiveMode.value) {
    return "Confirmez les quantités livrées, les prix d'achat et le règlement pour entrer la marchandise en stock";
  }
  return "Approvisionnement fournisseur, entrée en stock immédiate et mise à jour sélective des prix d'achat";
});

const breadcrumbParentLabel = computed(() => {
  if (isOrderMode.value && !isEditOrderMode.value && seededFromStockSelection.value) {
    return 'Stock';
  }
  return 'Achats';
});

const breadcrumbCurrentLabel = computed(() => {
  if (isEditOrderMode.value) return loadedPurchase.value?.purchaseNumber || 'Modifier commande';
  if (isOrderMode.value) return "Nouveau bon d'achat";
  if (isReceiveMode.value) return `Réception ${loadedPurchase.value?.purchaseNumber || ''}`.trim();
  return 'Nouvel achat';
});

function handleBack() {
  if (isOrderMode.value && !isEditOrderMode.value && seededFromStockSelection.value) {
    router.push('/inventory');
    return;
  }
  router.push('/purchases');
}

const isDefaultSupplier = computed(() => Boolean(selectedSupplierObj.value?.isDefault));
const hasSupplier = computed(() => Boolean(selectedSupplierId.value));
const paymentOptionsDisabled = computed(() => !hasSupplier.value || isDefaultSupplier.value);

const paymentDisabledReason = computed(() => {
  if (!hasSupplier.value) {
    return "Sélectionnez un fournisseur pour activer l'acompte ou le paiement à crédit.";
  }
  if (isDefaultSupplier.value) {
    return "Acompte et crédit indisponibles pour le fournisseur comptant. Choisissez un fournisseur enregistré pour les activer.";
  }
  return '';
});

const availableAdvance = computed(() => {
  if (!selectedSupplierObj.value || isDefaultSupplier.value) return 0;
  const bal = Number(selectedSupplierObj.value.currentBalance || 0);
  return bal < 0 ? Math.abs(bal) : 0;
});

const validLines = computed(() =>
  lineItems.value.filter(
    (l) =>
      Boolean(l.productId) &&
      Number(l.quantity) > 0 &&
      l.unitPrice !== null &&
      l.unitPrice !== undefined &&
      !isNaN(Number(l.unitPrice)) &&
      Number(l.unitPrice) >= 0
  )
);

const canSubmit = computed(() => {
  if (loading.value || submitting.value) return false;
  if (validLines.value.length === 0) return false;
  if (!selectedSupplierId.value) return false;
  if (!isOrderMode.value && !isDateValid.value) return false;
  return true;
});

const submitDisabledHint = computed(() => {
  if (loading.value || submitting.value) return '';
  if (!selectedSupplierId.value) return 'Sélectionnez un fournisseur pour valider.';
  if (validLines.value.length === 0) return 'Ajoutez au moins un article pour valider.';
  if (!isOrderMode.value && !isDateValid.value) return 'Corrigez la date avant de valider.';
  return '';
});

const grandTotal = computed(() => {
  return (
    Math.round(
      lineItems.value.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0) * 100
    ) / 100
  );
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
  isDateValid.value = true;
  paymentCondition.value = 'FULL_CASH';
  downpaymentAmount.value = 0;
  paymentMethod.value = 'CASH';
  useAdvanceCredit.value = true;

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
              const lastPurchasePrice = Number(item.lastPurchasePrice ?? catalogPurchasePrice);
              const catalogSalePrice = Number(catProd?.salePrice ?? 0);
              const unitPrice = Number(item.unitPrice ?? lastPurchasePrice);
              const priceChanged = Math.abs(unitPrice - lastPurchasePrice) > 0.001;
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

watch([isDefaultSupplier, hasSupplier], ([isDef, hasSup]) => {
  if (isDef || !hasSup) {
    paymentCondition.value = 'FULL_CASH';
    downpaymentAmount.value = 0;
    useAdvanceCredit.value = false;
  } else {
    useAdvanceCredit.value = true;
  }
});

function onSupplierSelect(sup: Supplier | null) {
  selectedSupplierObj.value = sup;
  if (!sup || sup.isDefault) {
    paymentCondition.value = 'FULL_CASH';
    downpaymentAmount.value = 0;
    useAdvanceCredit.value = false;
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
    const refPrice = Number(product.purchasePrice || 0);
    line.productId = product.id;
    line.fallbackLabel = `[${product.reference}] ${product.name}${product.brand ? ` (${product.brand})` : ''}`;
    line.catalogPurchasePrice = refPrice;
    line.lastPurchasePrice = refPrice;
    line.lastPurchaseDate = null;
    line.lastSupplierName = null;
    line.hasPurchaseHistory = false;
    line.catalogSalePrice = Number(product.salePrice || 0);
    line.unitPrice = refPrice;
    line.updateProductPrice = false;
    line.userTouchedCheckbox = false;
  } else {
    line.productId = null;
    line.fallbackLabel = '';
    line.unitPrice = null;
    line.lastPurchasePrice = 0;
    line.lastPurchaseDate = null;
    line.lastSupplierName = null;
    line.hasPurchaseHistory = false;
    line.catalogPurchasePrice = 0;
    line.catalogSalePrice = 0;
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
  return "Dernier prix d'achat enregistré au catalogue";
}

function getPriceComparison(line: PurchaseLine): {
  status: 'higher' | 'lower' | 'same';
  diff: number;
  pct: number | null;
} {
  const refPrice = Number(line.lastPurchasePrice || 0);
  const offered = Number(line.unitPrice ?? 0);
  const diff = Math.round((offered - refPrice) * 100) / 100;
  const pct = refPrice > 0 ? Math.round((diff / refPrice) * 1000) / 10 : null;
  if (diff > 0.001) return { status: 'higher', diff, pct };
  if (diff < -0.001) return { status: 'lower', diff, pct };
  return { status: 'same', diff: 0, pct: 0 };
}

function hasPriceChanged(line: PurchaseLine): boolean {
  if (!line.productId || line.unitPrice === null || line.unitPrice === undefined) return false;
  const refPrice = Number(line.lastPurchasePrice ?? line.catalogPurchasePrice ?? 0);
  return Math.abs(Number(line.unitPrice) - refPrice) > 0.001;
}

function onUnitPriceInput(line: PurchaseLine) {
  const changed = hasPriceChanged(line);
  if (!changed) {
    line.updateProductPrice = false;
    line.userTouchedCheckbox = false;
    return;
  }
  if (!line.userTouchedCheckbox) {
    line.updateProductPrice = true;
  }
}

function onPriceCheckboxChange(line: PurchaseLine) {
  line.userTouchedCheckbox = true;
}

function addLine() {
  lineItems.value.push(createLine());
}

function removeLine(idx: number) {
  lineItems.value.splice(idx, 1);
}

function formatLinePriceHint(price: number): string {
  const isWhole = Math.abs(price - Math.round(price)) < 0.001;
  return `${formatNumber(price, isWhole ? 0 : 2)} DA`;
}

async function submitPurchase(confirmNow = false) {
  errorMessage.value = '';
  if (!selectedSupplierId.value) {
    errorMessage.value = 'Veuillez sélectionner un fournisseur.';
    return;
  }
  if (validLines.value.length === 0) {
    errorMessage.value = 'Veuillez ajouter au moins un article avec une quantité positive.';
    return;
  }
  if (!isOrderMode.value && !isDateValid.value) {
    errorMessage.value = "Veuillez saisir une date valide au format jj/mm/aaaa hh:mm.";
    return;
  }

  if (isOrderMode.value) {
    submitting.value = true;
    try {
      const orderPayload = {
        supplierId: Number(selectedSupplierId.value),
        notes: notes.value.trim() || undefined,
        items: validLines.value.map((l) => ({
          productId: Number(l.productId),
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice ?? 0),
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
      items: validLines.value.map((l) => ({
        productId: Number(l.productId),
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice ?? 0),
        updateProductPrice: Boolean(hasPriceChanged(l) && l.updateProductPrice),
      })),
    };

    const saved =
      isReceiveMode.value && purchaseId.value
        ? await purchaseService.receivePurchase(purchaseId.value, payload)
        : await purchaseService.createPurchase(payload);
    createdPurchase.value = saved;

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
  isDateValid.value = true;
  lineItems.value = [createLine()];
  downpaymentAmount.value = 0;
  errorMessage.value = '';
}
</script>

<template>
  <div class="create-purchase-view">
    <div class="view-header">
      <nav class="breadcrumb-nav" aria-label="Fil d'Ariane">
        <button type="button" class="breadcrumb-back-btn" @click="handleBack">
          {{ breadcrumbParentLabel }}
        </button>
        <span class="breadcrumb-sep">/</span>
        <span class="breadcrumb-current">{{ breadcrumbCurrentLabel }}</span>
      </nav>
      <h1 class="view-title">{{ pageTitle }}</h1>
      <p class="view-subtitle">{{ pageSubtitle }}</p>
    </div>

    <!-- Blocked state -->
    <div v-if="blockedOrderError" class="error-banner">
      {{ blockedOrderError }}
      <div style="margin-top: 10px;">
        <AppButton size="sm" variant="secondary" @click="router.push('/purchases')">Retour aux achats</AppButton>
      </div>
    </div>

    <!-- Post-Save Confirmation Banner -->
    <div v-else-if="createdPurchase" class="success-card">
      <div class="success-head">
        <div>
          <span class="success-pill">
            {{ isReceiveMode ? 'Bon réceptionné et stock incrémenté' : 'Achat enregistré et stock incrémenté' }}
          </span>
          <h2 class="success-title tabular-nums">{{ createdPurchase.purchaseNumber }}</h2>
          <p class="success-meta tabular-nums">
            Fournisseur : <strong>{{ createdPurchase.supplierName }}</strong> —
            Total : <strong>{{ formatCurrency(createdPurchase.totalAmount) }}</strong> —
            Payé : <strong>{{ formatCurrency(createdPurchase.paidAmount) }}</strong>
          </p>
        </div>
        <div class="success-actions">
          <AppButton variant="secondary" @click="showPurchaseOrderDoc = true">Imprimer bon d'achat</AppButton>
          <AppButton variant="secondary" @click="showReceptionSlipDoc = true">Imprimer bon de réception</AppButton>
          <AppButton v-if="isDirectMode" variant="primary" @click="resetForNewPurchase">+ Enregistrer un autre achat</AppButton>
          <AppButton :variant="isDirectMode ? 'ghost' : 'primary'" @click="router.push('/purchases')">Voir l'historique</AppButton>
        </div>
      </div>
    </div>

    <template v-else>
      <div v-if="errorMessage" class="error-banner">{{ errorMessage }}</div>

      <div :class="['purchase-layout', { 'order-layout': isOrderMode }]">
        <!-- Main Column: Supplier & Line Items -->
        <div class="main-col">
          <!-- Card: Supplier & Delivery -->
          <section class="form-card">
            <h2 class="section-title">
              {{ isOrderMode ? 'Fournisseur et observations' : 'Fournisseur et livraison' }}
            </h2>

            <div class="supplier-block">
              <div class="supplier-label-row">
                <label class="field-label">Fournisseur *</label>
                <button
                  type="button"
                  class="outline-action-btn"
                  @click="showNewSupplierModal = true"
                >
                  + Nouveau fournisseur
                </button>
              </div>

              <AppSupplierCombobox
                v-model="selectedSupplierId"
                :auto-select-default="isDirectMode"
                :required="true"
                @select="onSupplierSelect"
              />

              <div v-if="!isOrderMode && isDefaultSupplier" class="info-callout">
                <svg class="callout-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="16" x2="12" y2="12" />
                  <line x1="12" y1="8" x2="12.01" y2="8" />
                </svg>
                <span>Règlement comptant intégral obligatoire pour ce fournisseur (aucun crédit ni avance).</span>
              </div>

              <div v-else-if="!hasSupplier" class="warn-callout">
                <span>Aucun fournisseur sélectionné — choisissez un fournisseur pour continuer.</span>
              </div>
            </div>

            <div v-if="!isOrderMode" class="meta-grid">
              <div class="form-group">
                <label class="field-label">Réf. BL / facture fournisseur (facultatif)</label>
                <input
                  v-model="supplierInvoiceNumber"
                  type="text"
                  class="field-input"
                  placeholder="Ex : BL-2026-412"
                />
              </div>

              <div class="form-group">
                <label class="field-label">Date d'achat / réception</label>
                <AppDateTimeInput
                  v-model="purchaseDate"
                  helper-text="jj/mm/aaaa hh:mm"
                  @validity="(valid) => (isDateValid = valid)"
                />
              </div>
            </div>

            <div class="form-group">
              <label class="field-label">Notes (facultatif)</label>
              <textarea
                v-model="notes"
                rows="2"
                class="field-textarea"
                :placeholder="isOrderMode ? 'Ex : demande de prix, délai souhaité...' : 'Ex : livraison complète, colis vérifiés...'"
              />
            </div>
          </section>

          <!-- Card: Line Items -->
          <section class="form-card">
            <div class="section-header">
              <h2 class="section-title">
                {{ isOrderMode ? 'Articles à commander' : 'Articles achetés' }}
                <span v-if="validLines.length > 0" class="section-count">({{ validLines.length }})</span>
              </h2>
              <button type="button" class="outline-action-btn" @click="addLine">
                + Ajouter une ligne
              </button>
            </div>

            <div v-if="lineItems.length === 0" class="empty-lines-state">
              <p>Aucun article dans cet achat.</p>
              <button type="button" class="outline-action-btn" @click="addLine">
                + Ajouter une ligne
              </button>
            </div>

            <div v-else class="lines-table-wrap">
              <table class="lines-table">
                <thead>
                  <tr>
                    <th class="col-product">Produit</th>
                    <th class="col-qty text-right">Quantité</th>
                    <th class="col-price text-right">
                      {{ isOrderMode ? 'Prix offert' : 'Prix unitaire' }}
                    </th>
                    <th class="col-subtotal text-right">Sous-total</th>
                    <th class="col-remove"><span class="sr-only">Supprimer</span></th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(line, idx) in lineItems" :key="line._uid">
                    <td class="col-product">
                      <AppProductCombobox
                        v-model="line.productId"
                        :stock-list="storeStock"
                        :fallback-label="line.fallbackLabel"
                        placeholder="Rechercher un produit..."
                        show-search-icon
                        @select="(p) => onProductSelect(line, p)"
                      />
                    </td>
                    <td class="col-qty">
                      <input
                        v-model.number="line.quantity"
                        type="number"
                        min="1"
                        step="1"
                        class="qty-input tabular-nums"
                        aria-label="Quantité"
                      />
                    </td>
                    <td class="col-price">
                      <div class="price-input-wrap">
                        <input
                          v-model.number="line.unitPrice"
                          type="number"
                          min="0"
                          step="any"
                          placeholder="0"
                          class="price-input tabular-nums"
                          aria-label="Prix unitaire en DA"
                          @input="onUnitPriceInput(line)"
                        />
                        <span class="price-currency-suffix">DA</span>
                      </div>

                      <!-- Reference last purchase price + conditional catalogue update option -->
                      <div v-if="line.productId" class="price-meta-stack">
                        <span class="last-price-hint tabular-nums" :title="getLastPriceTooltip(line)">
                          Dernier achat : {{ formatLinePriceHint(line.lastPurchasePrice) }}
                        </span>

                        <template v-if="hasPriceChanged(line)">
                          <span
                            v-if="getPriceComparison(line).status === 'higher'"
                            class="cmp-pill cmp-higher tabular-nums"
                          >
                            +{{ formatLinePriceHint(getPriceComparison(line).diff) }}
                            <template v-if="getPriceComparison(line).pct !== null">
                              (+{{ getPriceComparison(line).pct }}%)
                            </template>
                            ↑
                          </span>
                          <span
                            v-else-if="getPriceComparison(line).status === 'lower'"
                            class="cmp-pill cmp-lower tabular-nums"
                          >
                            {{ formatLinePriceHint(getPriceComparison(line).diff) }}
                            <template v-if="getPriceComparison(line).pct !== null">
                              ({{ getPriceComparison(line).pct }}%)
                            </template>
                            ↓
                          </span>

                          <label v-if="!isOrderMode" class="catalog-update-check">
                            <input
                              v-model="line.updateProductPrice"
                              type="checkbox"
                              @change="onPriceCheckboxChange(line)"
                            />
                            <span>Mettre à jour le prix catalogue</span>
                          </label>
                        </template>

                        <div
                          v-if="!isOrderMode && line.catalogSalePrice > 0 && (line.unitPrice ?? 0) >= line.catalogSalePrice"
                          class="margin-warn"
                        >
                          Coût ≥ prix gros ({{ formatLinePriceHint(line.catalogSalePrice) }})
                        </div>
                      </div>
                    </td>
                    <td class="col-subtotal text-right tabular-nums">
                      <span class="subtotal-value">
                        {{ formatCurrency((line.quantity || 0) * (Number(line.unitPrice) || 0)) }}
                      </span>
                    </td>
                    <td class="col-remove">
                      <button
                        type="button"
                        class="remove-line-btn"
                        title="Supprimer cette ligne"
                        aria-label="Supprimer cette ligne"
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
            <div v-if="isOrderMode" class="bottom-action-bar in-card">
              <div class="bottom-total tabular-nums">
                <span class="bottom-total-label">Total indicatif</span>
                <strong class="bottom-total-value">{{ formatCurrency(grandTotal) }}</strong>
              </div>
              <div class="bottom-actions">
                <button type="button" class="outline-action-btn large" @click="handleBack">
                  Annuler
                </button>
                <template v-if="canConfirmOrder">
                  <button
                    type="button"
                    class="outline-action-btn large"
                    :disabled="!canSubmit"
                    @click="submitPurchase(false)"
                  >
                    Enregistrer (en attente)
                  </button>
                  <button
                    type="button"
                    class="primary-action-btn large"
                    :disabled="!canSubmit"
                    @click="submitPurchase(true)"
                  >
                    Enregistrer et confirmer
                  </button>
                </template>
                <button
                  v-else
                  type="button"
                  class="primary-action-btn large"
                  :disabled="!canSubmit"
                  @click="submitPurchase(false)"
                >
                  {{ isEditOrderMode ? 'Enregistrer les modifications' : "Enregistrer le bon d'achat" }}
                </button>
              </div>
            </div>
          </section>
        </div>

        <!-- Right Column: Payment & Validation (Direct & Receive modes) -->
        <aside v-if="!isOrderMode" class="summary-col">
          <div class="form-card sticky-summary-card">
            <h2 class="section-title">Règlement</h2>

            <!-- Available Advance Banner -->
            <div v-if="availableAdvance > 0" class="advance-box">
              <div class="adv-top tabular-nums">
                <span>Avance disponible</span>
                <strong class="text-success">{{ formatCurrency(availableAdvance) }}</strong>
              </div>
              <label class="catalog-update-check">
                <input v-model="useAdvanceCredit" type="checkbox" />
                <span>Déduire l'avance sur cet achat</span>
              </label>
            </div>

            <!-- Payment Condition -->
            <div class="form-group">
              <label class="field-label">Condition de règlement</label>
              <div class="condition-pills" role="radiogroup" aria-label="Condition de règlement">
                <button
                  type="button"
                  role="radio"
                  :aria-checked="paymentCondition === 'FULL_CASH'"
                  :class="['cond-btn', { active: paymentCondition === 'FULL_CASH' }]"
                  @click="paymentCondition = 'FULL_CASH'"
                >
                  Comptant
                </button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="paymentCondition === 'PARTIAL_DOWNPAYMENT'"
                  :class="['cond-btn', { active: paymentCondition === 'PARTIAL_DOWNPAYMENT' }]"
                  :disabled="paymentOptionsDisabled"
                  :title="paymentDisabledReason || undefined"
                  @click="paymentCondition = 'PARTIAL_DOWNPAYMENT'"
                >
                  Acompte
                </button>
                <button
                  type="button"
                  role="radio"
                  :aria-checked="paymentCondition === 'CREDIT'"
                  :class="['cond-btn', { active: paymentCondition === 'CREDIT' }]"
                  :disabled="paymentOptionsDisabled"
                  :title="paymentDisabledReason || undefined"
                  @click="paymentCondition = 'CREDIT'"
                >
                  À crédit
                </button>
              </div>
              <p v-if="paymentDisabledReason" class="payment-disabled-note">
                {{ paymentDisabledReason }}
              </p>
            </div>

            <div v-if="!paymentOptionsDisabled && paymentCondition === 'PARTIAL_DOWNPAYMENT'" class="form-group">
              <label class="field-label">Montant versé maintenant</label>
              <div class="price-input-wrap">
                <input
                  v-model.number="downpaymentAmount"
                  type="number"
                  min="0"
                  :max="netAfterAdvance"
                  step="any"
                  class="price-input tabular-nums"
                />
                <span class="price-currency-suffix">DA</span>
              </div>
            </div>

            <div v-if="computedCashToPay > 0" class="form-group">
              <label class="field-label">Mode de paiement</label>
              <select v-model="paymentMethod" class="field-input">
                <option value="CASH">Espèces</option>
                <option value="CHECK">Chèque bancaire</option>
                <option value="BANK_TRANSFER">Virement bancaire</option>
                <option value="CARD">Carte bancaire</option>
              </select>
            </div>

            <!-- Totals Breakdown -->
            <div class="totals-card tabular-nums">
              <div class="tot-row">
                <span class="tot-label">Total achat</span>
                <strong class="tot-value">{{ formatCurrency(grandTotal) }}</strong>
              </div>
              <div v-if="appliedAdvance > 0" class="tot-row text-success">
                <span>Avance imputée</span>
                <strong>− {{ formatCurrency(appliedAdvance) }}</strong>
              </div>
              <div class="tot-row">
                <span class="tot-label">Décaissement immédiat</span>
                <strong class="tot-value">{{ formatCurrency(computedCashToPay) }}</strong>
              </div>
              <div class="tot-divider" />
              <div class="tot-row grand">
                <span>Reste dû</span>
                <strong :class="computedRemainingDebt > 0 ? 'text-danger' : 'text-success'">
                  {{ formatCurrency(computedRemainingDebt) }}
                </strong>
              </div>
            </div>

            <div class="summary-actions">
              <button
                type="button"
                class="primary-action-btn full-width"
                :disabled="!canSubmit"
                @click="submitPurchase(false)"
              >
                <span v-if="submitting">Enregistrement...</span>
                <span v-else>
                  {{ isReceiveMode ? 'Valider la réception et entrer en stock' : "Valider l'achat et entrer en stock" }}
                </span>
              </button>
              <p v-if="submitDisabledHint" class="submit-hint">{{ submitDisabledHint }}</p>
              <button type="button" class="outline-action-btn full-width" @click="handleBack">
                Annuler
              </button>
            </div>
          </div>
        </aside>
      </div>

      <!-- Sticky bottom action bar on narrow screens (< 1080px) -->
      <div v-if="!isOrderMode" class="mobile-sticky-footer">
        <div class="bottom-total tabular-nums">
          <span class="bottom-total-label">Total achat</span>
          <strong class="bottom-total-value">{{ formatCurrency(grandTotal) }}</strong>
        </div>
        <div class="bottom-actions">
          <button type="button" class="outline-action-btn large" @click="handleBack">
            Annuler
          </button>
          <button
            type="button"
            class="primary-action-btn large"
            :disabled="!canSubmit"
            @click="submitPurchase(false)"
          >
            {{ isReceiveMode ? 'Valider la réception' : "Valider l'achat et entrer en stock" }}
          </button>
        </div>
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
  gap: 20px;
}

.view-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.breadcrumb-nav {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.breadcrumb-back-btn {
  display: inline-flex;
  align-items: center;
  height: 32px;
  padding: 0 12px;
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  color: #111827;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.breadcrumb-back-btn:hover {
  background: #f9fafb;
  border-color: #a3a3a3;
}

.breadcrumb-sep {
  color: #9ca3af;
  font-size: 13px;
}

.breadcrumb-current {
  font-size: 13px;
  color: #6b7280;
}

.view-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #111827;
}

.view-subtitle {
  margin: 0;
  font-size: 13.5px;
  color: #6b7280;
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
  font-size: 12px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: 999px;
  margin-bottom: 6px;
}

.success-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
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
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 20px;
  align-items: start;
}

.purchase-layout.order-layout {
  grid-template-columns: minmax(0, 1fr);
}

.main-col {
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
}

.form-card {
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Sticky card sits 24px below the 60px top header — never touches or clips */
.sticky-summary-card {
  position: sticky;
  top: 84px;
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: #111827;
  letter-spacing: -0.01em;
}

.section-count {
  font-weight: 400;
  color: #6b7280;
  margin-left: 4px;
}

.supplier-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.supplier-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.field-label {
  font-size: 12.5px;
  font-weight: 500;
  color: #4b5563;
}

.info-callout {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: #eff6ff;
  border: 1px solid #dbeafe;
  border-radius: 8px;
  font-size: 12.5px;
  color: #1d4ed8;
  line-height: 1.4;
}

.callout-icon {
  flex-shrink: 0;
}

.warn-callout {
  padding: 9px 12px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  border-radius: 8px;
  font-size: 12.5px;
  color: #92400e;
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-input,
.field-textarea {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 13.5px;
  color: #111827;
  background: #ffffff;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.field-input {
  height: 38px;
}

.field-textarea {
  resize: vertical;
  min-height: 68px;
  line-height: 1.45;
}

.field-input:focus,
.field-textarea:focus {
  border-color: #171717;
  box-shadow: 0 0 0 1px #171717;
}

.field-input::placeholder,
.field-textarea::placeholder {
  color: #9ca3af;
}

.outline-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 13px;
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  color: #111827;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.outline-action-btn:hover:not(:disabled) {
  background: #f9fafb;
  border-color: #a3a3a3;
}

.outline-action-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.outline-action-btn.large,
.primary-action-btn.large {
  height: 38px;
  padding: 0 16px;
  font-size: 13.5px;
}

.primary-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 38px;
  padding: 0 16px;
  background: #171717;
  border: 1px solid #171717;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 13.5px;
  font-weight: 600;
  color: #ffffff;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.primary-action-btn:hover:not(:disabled) {
  background: #262626;
}

.primary-action-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.full-width {
  width: 100%;
}

/* Line Items Table */
.empty-lines-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 28px 16px;
  border: 1px dashed #d4d4d4;
  border-radius: 10px;
  color: #6b7280;
  font-size: 13.5px;
}

.empty-lines-state p {
  margin: 0;
  color: #6b7280;
}

.lines-table-wrap {
  overflow-x: auto;
}

.lines-table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--font-sans);
  font-size: 13.5px;
}

.lines-table th {
  padding: 0 8px 10px;
  border-bottom: 1px solid #e5e7eb;
  font-size: 12px;
  font-weight: 500;
  color: #6b7280;
  text-align: left;
  white-space: nowrap;
}

.lines-table th:first-child,
.lines-table td:first-child {
  padding-left: 0;
}

.lines-table th:last-child,
.lines-table td:last-child {
  padding-right: 0;
}

.lines-table td {
  padding: 12px 8px;
  border-bottom: 1px solid #f3f4f6;
  vertical-align: top;
}

.lines-table tbody tr:last-child td {
  border-bottom: none;
}

.col-product {
  min-width: 240px;
}

.col-qty {
  width: 94px;
}

.col-price {
  width: 195px;
}

.col-subtotal {
  width: 135px;
  white-space: nowrap;
  padding-top: 20px !important;
}

.col-remove {
  width: 42px;
  text-align: right;
  padding-top: 14px !important;
}

.qty-input {
  width: 100%;
  height: 38px;
  padding: 0 10px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  text-align: right;
  font-family: var(--font-sans);
  font-size: 13.5px;
  color: #111827;
  background: #ffffff;
  outline: none;
}

.qty-input:focus {
  border-color: #171717;
  box-shadow: 0 0 0 1px #171717;
}

.price-input-wrap {
  display: flex;
  align-items: center;
  height: 38px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  background: #ffffff;
  padding: 0 10px 0 8px;
  gap: 6px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.price-input-wrap:focus-within {
  border-color: #171717;
  box-shadow: 0 0 0 1px #171717;
}

.price-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  text-align: right;
  font-family: var(--font-sans);
  font-size: 13.5px;
  color: #111827;
  outline: none;
}

.price-currency-suffix {
  font-size: 12px;
  font-weight: 500;
  color: #6b7280;
  user-select: none;
  flex-shrink: 0;
}

.price-meta-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  margin-top: 5px;
}

.last-price-hint {
  font-size: 11.5px;
  color: #6b7280;
  line-height: 1.3;
  cursor: help;
}

.cmp-pill {
  display: inline-block;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 5px;
  line-height: 1.25;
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

.catalog-update-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: #1f2937;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
}

.catalog-update-check input {
  accent-color: #171717;
  cursor: pointer;
}

.margin-warn {
  font-size: 11px;
  color: #dc2626;
  font-weight: 500;
}

.subtotal-value {
  font-size: 13.5px;
  font-weight: 600;
  color: #111827;
}

.remove-line-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  font-size: 17px;
  line-height: 1;
  color: #6b7280;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.remove-line-btn:hover {
  background: #fef2f2;
  border-color: #fecaca;
  color: #dc2626;
}

/* Payment Sidebar */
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
  height: 36px;
  padding: 0 8px;
  border: 1px solid #d4d4d4;
  background: #ffffff;
  border-radius: 8px;
  font-family: var(--font-sans);
  font-size: 12.5px;
  font-weight: 500;
  color: #374151;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.cond-btn:hover:not(:disabled):not(.active) {
  background: #f9fafb;
  border-color: #a3a3a3;
}

.cond-btn.active {
  background: #171717;
  color: #ffffff;
  border-color: #171717;
  font-weight: 600;
}

.cond-btn:disabled {
  background: #f9fafb;
  color: #9ca3af;
  border-color: #e5e7eb;
  cursor: not-allowed;
}

.payment-disabled-note {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: #6b7280;
  line-height: 1.4;
}

.totals-card {
  background: #f9fafb;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
}

.tot-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
}

.tot-label {
  color: #4b5563;
}

.tot-value {
  color: #111827;
  font-weight: 600;
}

.tot-divider {
  border-top: 1px solid #e5e7eb;
  margin: 2px 0;
}

.tot-row.grand {
  font-size: 14.5px;
  font-weight: 600;
  color: #111827;
}

.summary-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.submit-hint {
  margin: 0;
  text-align: center;
  font-size: 12px;
  color: #6b7280;
}

/* Bottom Action Bar */
.bottom-action-bar.in-card {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  padding-top: 14px;
  border-top: 1px solid #e5e7eb;
}

.bottom-total {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.bottom-total-label {
  font-size: 13px;
  color: #6b7280;
}

.bottom-total-value {
  font-size: 17px;
  font-weight: 700;
  color: #111827;
}

.bottom-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.mobile-sticky-footer {
  display: none;
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}

.text-right {
  text-align: right !important;
}

.text-danger {
  color: #b91c1c;
}

.text-success {
  color: #15803d;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 1080px) {
  .purchase-layout {
    grid-template-columns: minmax(0, 1fr);
    padding-bottom: 76px;
  }

  .sticky-summary-card {
    position: static;
  }

  .summary-actions {
    display: none;
  }

  .mobile-sticky-footer {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 90;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 24px;
    background: #ffffff;
    border-top: 1px solid #e5e7eb;
    box-shadow: 0 -4px 16px rgba(0, 0, 0, 0.06);
  }
}

@media (max-width: 680px) {
  .meta-grid {
    grid-template-columns: 1fr;
  }

  .mobile-sticky-footer {
    flex-direction: column;
    align-items: stretch;
    padding: 12px 16px;
  }

  .bottom-actions {
    justify-content: flex-end;
  }
}
</style>
