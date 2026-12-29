<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, computed, watch, nextTick } from 'vue';
import { useProductStore } from '../../stores/product.store';
import { useClientStore } from '../../stores/client.store';
import { useCompanyStore } from '../../stores/company.store';
import { usePosStore, getLocalDefaultDateTime, type PosLineItem } from '../../stores/pos.store';
import { saleService, inventoryService } from '../../services/operations.service';
import type { Product, Stock, Client, SellingPriceTier } from '../../types';
import { formatCurrency, formatNumber } from '../../utils/formatters';
import { printPosSale } from '../../utils/posPrint';
import AppClientCombobox from '../../components/common/AppClientCombobox.vue';
import ConfirmDialog from '../../components/common/ConfirmDialog.vue';
import ImageLightboxModal from '../../components/common/ImageLightboxModal.vue';
import PosTicketBar from '../../components/sales/PosTicketBar.vue';
import PosQuickEntryBar from '../../components/sales/PosQuickEntryBar.vue';

const productStore = useProductStore();
const clientStore = useClientStore();
const companyStore = useCompanyStore();
const posStore = usePosStore();

const ticketBarRef = ref<InstanceType<typeof PosTicketBar> | null>(null);
const quickEntryRef = ref<InstanceType<typeof PosQuickEntryBar> | null>(null);
const cartScrollRef = ref<HTMLElement | null>(null);

const storeStock = ref<Stock[]>([]);
const initialLoading = ref(true);
const submitting = ref(false);
const errorMessage = ref('');
const toastMessage = ref('');
let toastTimer: number | null = null;

// Recently added/incremented line flash
const flashedLineUid = ref<string | null>(null);
let flashTimer: number | null = null;

// Product photo lightbox zoom modal
const lightboxProduct = ref<Product | null>(null);

// Guarded close dialog for non-empty tickets
const pendingCloseTicketId = ref<string | null>(null);
const showCloseConfirm = computed({
  get: () => pendingCloseTicketId.value !== null,
  set: (val: boolean) => {
    if (!val) pendingCloseTicketId.value = null;
  },
});

const pendingCloseTicket = computed(() => {
  if (!pendingCloseTicketId.value) return null;
  return posStore.tickets.find((t) => t.id === pendingCloseTicketId.value) || null;
});

const defaultClientId = computed<number | null>(() => {
  if (!clientStore.clients.length) return null;
  const def = clientStore.clients.find((c) => c.isDefault) || clientStore.clients[0];
  return def ? def.id : null;
});

const activeTicket = computed(() => posStore.activeTicket);

const stockMap = computed(() => {
  const map = new Map<number, number>();
  for (const s of storeStock.value) {
    map.set(s.productId, Number(s.physicalQuantity));
  }
  return map;
});

const selectedClient = computed<Client | null>(() => {
  const cid = activeTicket.value?.clientId;
  if (!cid) return null;
  return clientStore.clients.find((c) => c.id === cid) || null;
});

const activeTotalAmount = computed(() => {
  if (!activeTicket.value) return 0;
  return posStore.getTicketTotal(activeTicket.value);
});

const activeTotalUnits = computed(() => {
  if (!activeTicket.value) return 0;
  return posStore.getTicketUnits(activeTicket.value);
});

const activeTotalMargin = computed(() => {
  if (!activeTicket.value) return 0;
  return posStore.getTicketMargin(activeTicket.value, getProductById);
});

const clientAvailableAdvance = computed(() => {
  if (!selectedClient.value || selectedClient.value.isDefault) return 0;
  const bal = Number(selectedClient.value.currentBalance || 0);
  return bal < 0 ? Math.abs(bal) : 0;
});

const isAdvanceCreditAvailable = computed(() => clientAvailableAdvance.value > 0);

const effectiveAdvanceDeduction = computed(() => {
  if (!activeTicket.value || !isAdvanceCreditAvailable.value || !activeTicket.value.useAdvanceCredit) {
    return 0;
  }
  return Math.min(activeTotalAmount.value, clientAvailableAdvance.value);
});

const netRemainingAfterAdvance = computed(() => {
  return Math.max(0, activeTotalAmount.value - effectiveAdvanceDeduction.value);
});

const isFullyCoveredByAdvance = computed(() => {
  return effectiveAdvanceDeduction.value > 0 && netRemainingAfterAdvance.value === 0;
});

const calculatedCashPaidAmount = computed(() => {
  if (!activeTicket.value || isFullyCoveredByAdvance.value) return 0;
  if (activeTicket.value.paymentCondition === 'FULL_CASH') {
    return netRemainingAfterAdvance.value;
  }
  if (activeTicket.value.paymentCondition === 'CREDIT') {
    return 0;
  }
  return Math.min(netRemainingAfterAdvance.value, Number(activeTicket.value.downpaymentAmount) || 0);
});

const calculatedPaidAmount = computed(() => {
  return effectiveAdvanceDeduction.value + calculatedCashPaidAmount.value;
});

const calculatedRemainingDebt = computed(() => {
  return Math.max(0, activeTotalAmount.value - calculatedPaidAmount.value);
});

const changeDue = computed<number | null>(() => {
  if (!activeTicket.value || activeTicket.value.paymentMethod !== 'CASH' || calculatedCashPaidAmount.value <= 0) {
    return null;
  }
  return posStore.computeChangeDue(activeTicket.value.amountReceived, calculatedCashPaidAmount.value);
});

const isWalkInClient = computed(() => {
  return !selectedClient.value || Boolean(selectedClient.value.isDefault);
});

function getProductById(id: number): Product | undefined {
  return productStore.getProductById(id);
}

function getRecordedStock(productId: number): number {
  return stockMap.value.get(productId) ?? 0;
}

function getCurrentTabQty(productId: number): number {
  if (!activeTicket.value) return 0;
  const found = activeTicket.value.lineItems.find((i) => i.productId === productId);
  return found ? Number(found.quantity) || 0 : 0;
}

function getStockWarningInfo(item: PosLineItem): {
  recorded: number;
  otherTabs: number;
  projectedAfterSale: number;
  isDeficit: boolean;
} {
  const recorded = getRecordedStock(item.productId);
  const otherTabs = posStore.getOtherTabsQuantity(item.productId, activeTicket.value?.id);
  const projectedAfterSale = recorded - (Number(item.quantity) || 0) - otherTabs;
  return {
    recorded,
    otherTabs,
    projectedAfterSale,
    isDeficit: projectedAfterSale < 0,
  };
}

function showToast(msg: string) {
  toastMessage.value = msg;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastMessage.value = '';
  }, 3200);
}

function flashLine(lineUid: string) {
  flashedLineUid.value = lineUid;
  if (flashTimer) window.clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => {
    flashedLineUid.value = null;
  }, 650);
}

async function fetchStoreStock(silent = false) {
  if (!silent) initialLoading.value = true;
  try {
    const res = await inventoryService.getStock({ limit: 2000 });
    storeStock.value = res.items;
  } catch (err) {
    console.error('Failed to load stock', err);
  } finally {
    if (!silent) initialLoading.value = false;
  }
}

function refreshDataSilently() {
  void fetchStoreStock(true);
  void clientStore.fetchClients({ limit: 500, activeOnly: true }).catch(() => {});
}

onMounted(async () => {
  posStore.ensureInitialized();

  await Promise.all([
    productStore.products.length ? Promise.resolve() : productStore.fetchProducts(),
    clientStore.fetchClients({ limit: 500, activeOnly: true }),
    companyStore.loadedFull ? Promise.resolve() : companyStore.fetchCompanyProfile(),
    fetchStoreStock(false),
  ]);

  posStore.ensureInitialized(defaultClientId.value);
  window.addEventListener('keydown', handleGlobalKeyDown);

  nextTick(() => {
    quickEntryRef.value?.focusSearch();
  });
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeyDown);
  if (toastTimer) window.clearTimeout(toastTimer);
  if (flashTimer) window.clearTimeout(flashTimer);
});

// Clear error when switching tickets & refocus search input
watch(
  () => posStore.activeTicketId,
  () => {
    errorMessage.value = '';
    nextTick(() => {
      quickEntryRef.value?.focusSearch();
    });
  }
);

function handleCreateTicket() {
  errorMessage.value = '';
  posStore.createTicket(defaultClientId.value);
  nextTick(() => {
    quickEntryRef.value?.resetEntryAndFocusSearch();
  });
}

function handleSelectTicket(id: string) {
  posStore.switchTicket(id);
}

function handleRequestCloseTicket(id: string) {
  const tk = posStore.tickets.find((t) => t.id === id);
  if (!tk) return;
  if (tk.lineItems.length > 0) {
    pendingCloseTicketId.value = id;
    return;
  }
  posStore.closeTicket(id, defaultClientId.value);
}

function confirmClosePendingTicket() {
  if (pendingCloseTicketId.value) {
    posStore.closeTicket(pendingCloseTicketId.value, defaultClientId.value);
    pendingCloseTicketId.value = null;
  }
}

function handleAddProduct(payload: { product: Product; quantity: number }) {
  errorMessage.value = '';
  const result = posStore.addOrIncrementItem(payload.product, payload.quantity);
  if (result) {
    flashLine(result.lineUid);
    nextTick(() => {
      if (cartScrollRef.value) {
        const row = cartScrollRef.value.querySelector(`[data-line-uid="${result.lineUid}"]`) as HTMLElement | null;
        if (row) {
          row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
    });
  }
}

function handleGlobalTierChange(tier: SellingPriceTier) {
  posStore.applyGlobalPriceTier(tier, getProductById);
}

function handleLineTierClick(item: PosLineItem, tier: SellingPriceTier) {
  const prod = getProductById(item.productId);
  if (!prod) return;
  posStore.applyLinePriceTier(item._uid, tier, prod);
}

function handleClientSelect(cl: Client | null) {
  if (!activeTicket.value) return;
  if (cl) {
    activeTicket.value.customerName = cl.isDefault ? '' : cl.name;
    activeTicket.value.customerPhone = cl.phone && cl.phone !== 'N/A' ? cl.phone : '';
    activeTicket.value.useAdvanceCredit = true;
    if (cl.isDefault && activeTicket.value.paymentCondition !== 'FULL_CASH') {
      activeTicket.value.paymentCondition = 'FULL_CASH';
    }
  } else {
    activeTicket.value.customerName = '';
    activeTicket.value.customerPhone = '';
  }
}

function setPaymentCondition(cond: 'FULL_CASH' | 'CREDIT' | 'PARTIAL_DOWNPAYMENT') {
  if (!activeTicket.value) return;
  if (selectedClient.value?.isDefault && cond !== 'FULL_CASH') return;
  activeTicket.value.paymentCondition = cond;
}

function handleSaleDateInput() {
  if (activeTicket.value) {
    activeTicket.value.saleDateTouched = true;
  }
}

function handleAmountReceivedInput(event: Event) {
  if (!activeTicket.value) return;
  const raw = (event.target as HTMLInputElement).value;
  if (raw === '') {
    activeTicket.value.amountReceived = null;
  } else {
    const parsed = Number(raw);
    activeTicket.value.amountReceived = isNaN(parsed) || parsed <= 0 ? null : parsed;
  }
}

async function handleSubmitSale(withPrint: boolean) {
  if (submitting.value || !activeTicket.value) return;
  const tk = activeTicket.value;
  errorMessage.value = '';

  if (tk.lineItems.length === 0) {
    errorMessage.value = 'Ajoutez au moins un produit avant de valider le ticket.';
    quickEntryRef.value?.focusSearch();
    return;
  }

  for (const item of tk.lineItems) {
    if (!item.productId) {
      errorMessage.value = 'Ligne de produit invalide.';
      return;
    }
    if (!item.quantity || Number(item.quantity) <= 0) {
      errorMessage.value = 'La quantité doit être supérieure ou égale à 1.';
      return;
    }
    if (item.unitPrice === undefined || item.unitPrice === null || Number(item.unitPrice) < 0 || isNaN(Number(item.unitPrice))) {
      errorMessage.value = 'Veuillez saisir un prix unitaire valide (≥ 0 DA).';
      return;
    }
  }

  if (tk.paymentCondition === 'PARTIAL_DOWNPAYMENT' && !isFullyCoveredByAdvance.value) {
    const dp = Number(tk.downpaymentAmount);
    const maxAllowed = netRemainingAfterAdvance.value;
    if (isNaN(dp) || dp < 0 || dp > maxAllowed) {
      errorMessage.value = `Le montant de l'acompte doit être compris entre 0 et ${formatCurrency(maxAllowed)}.`;
      return;
    }
  }

  // Snapshot payment/print details before closing ticket
  const ticketIdToClose = tk.id;
  const ticketNum = tk.ticketNumber;
  const snapAmountReceived = tk.paymentMethod === 'CASH' ? tk.amountReceived : null;
  const snapChangeDue = changeDue.value;
  const effectiveSaleDate = tk.saleDateTouched && tk.saleDate
    ? tk.saleDate.replace('T', ' ')
    : getLocalDefaultDateTime().replace('T', ' ');

  submitting.value = true;
  try {
    const createdSale = await saleService.createSale({
      clientId: tk.clientId || defaultClientId.value || undefined,
      customerName: tk.customerName.trim() || undefined,
      customerPhone: tk.customerPhone.trim() || undefined,
      saleDate: effectiveSaleDate,
      paymentCondition: isFullyCoveredByAdvance.value ? 'FULL_CASH' : tk.paymentCondition,
      downpaymentAmount: tk.paymentCondition === 'PARTIAL_DOWNPAYMENT' ? Number(tk.downpaymentAmount) : undefined,
      paymentMethod: tk.paymentMethod,
      useAdvanceCredit: isAdvanceCreditAvailable.value ? tk.useAdvanceCredit : undefined,
      items: tk.lineItems.map((i) => ({
        productId: i.productId,
        quantity: Number(i.quantity),
        unitPrice: Number(i.unitPrice),
      })),
    });

    // Advance immediately to next open ticket (or clean Ticket #1) while staying on POS
    posStore.closeTicket(ticketIdToClose, defaultClientId.value);
    showToast(`Ticket #${ticketNum} validé (${createdSale.invoiceNumber}) — ${formatCurrency(createdSale.totalAmount)}`);

    // Silent background refresh of stock & client balances
    refreshDataSilently();

    if (withPrint) {
      printPosSale(createdSale, {
        companyName: companyStore.legalName || 'Mon Entreprise',
        companyAddress: companyStore.profile.address?.trim() || '',
        companyPhone: companyStore.profile.phone?.trim() || '',
        amountReceived: snapAmountReceived,
        changeDue: snapChangeDue,
        clientBalance: createdSale.clientBalance ?? null,
      });
    }

    nextTick(() => {
      quickEntryRef.value?.resetEntryAndFocusSearch();
    });
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || "Échec de l'enregistrement de la vente";
  } finally {
    submitting.value = false;
  }
}

function handleGlobalKeyDown(event: KeyboardEvent) {
  // Ignore shortcuts while confirm modal or photo lightbox is open
  if (showCloseConfirm.value || lightboxProduct.value) return;

  if (event.key === 'F2') {
    event.preventDefault();
    posStore.toggleAskQtyOnAdd();
    return;
  }

  if (event.key === 'F9' || (event.altKey && event.key.toLowerCase() === 't')) {
    event.preventDefault();
    ticketBarRef.value?.toggleSwitcher();
    return;
  }

  if (event.key === 'F11' || (event.altKey && event.key.toLowerCase() === 'n')) {
    event.preventDefault();
    handleCreateTicket();
    return;
  }

  if (event.key === 'F12' || (event.altKey && event.key.toLowerCase() === 'p')) {
    event.preventDefault();
    void handleSubmitSale(true);
    return;
  }

  if (event.ctrlKey && event.key === 'Enter') {
    event.preventDefault();
    void handleSubmitSale(false);
    return;
  }

  if (event.altKey && event.key === 'ArrowRight') {
    event.preventDefault();
    posStore.nextTicket();
    return;
  }

  if (event.altKey && event.key === 'ArrowLeft') {
    event.preventDefault();
    posStore.prevTicket();
    return;
  }

  if (event.altKey && event.key >= '1' && event.key <= '9') {
    const idx = Number(event.key) - 1;
    if (idx < posStore.tickets.length) {
      event.preventDefault();
      posStore.switchTicketByIndex(idx);
    }
  }
}
</script>

<template>
  <div class="pos-workspace">
    <!-- Top Multi-Ticket Bar (1 to 20+ concurrent orders) -->
    <PosTicketBar
      ref="ticketBarRef"
      :tickets="posStore.tickets"
      :active-ticket-id="posStore.activeTicketId"
      :clients="clientStore.clients"
      :get-ticket-total="posStore.getTicketTotal"
      :get-ticket-label="posStore.getTicketLabel"
      @create="handleCreateTicket"
      @select="handleSelectTicket"
      @close="handleRequestCloseTicket"
      @prev="posStore.prevTicket()"
      @next="posStore.nextTicket()"
    />

    <!-- Non-blocking Error / Toast Strip -->
    <div v-if="errorMessage" class="pos-alert is-error" role="alert">
      <span>{{ errorMessage }}</span>
      <button type="button" class="alert-dismiss" @click="errorMessage = ''">&times;</button>
    </div>
    <div v-else-if="toastMessage" class="pos-alert is-success" role="status">
      <span>&#10003; {{ toastMessage }}</span>
      <button type="button" class="alert-dismiss" @click="toastMessage = ''">&times;</button>
    </div>

    <!-- Main Split Counter Workspace -->
    <div v-if="activeTicket" class="pos-body">
      <!-- LEFT: Fast Entry + Scrollable Cart + Persistent Summary Footer -->
      <section class="pos-left-panel">
        <PosQuickEntryBar
          ref="quickEntryRef"
          :products="productStore.products"
          :stock-list="storeStock"
          :price-tier="activeTicket.priceTier"
          :ask-qty-on-add="posStore.askQtyOnAdd"
          :get-other-tabs-quantity="(pid) => posStore.getOtherTabsQuantity(pid, activeTicket?.id)"
          :get-current-tab-quantity="getCurrentTabQty"
          @add-product="handleAddProduct"
          @change-tier="handleGlobalTierChange"
          @toggle-ask-qty="posStore.toggleAskQtyOnAdd()"
          @zoom-product="(prod) => { lightboxProduct = prod; }"
        />

        <!-- Active Ticket Cart Table -->
        <div ref="cartScrollRef" class="cart-table-container">
          <div v-if="activeTicket.lineItems.length === 0" class="cart-empty-state">
            <div class="empty-icon">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                <circle cx="9" cy="21" r="1" />
                <circle cx="20" cy="21" r="1" />
                <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
              </svg>
            </div>
            <div class="empty-title">Ticket #{{ activeTicket.ticketNumber }} prêt</div>
            <div class="empty-subtitle">
              Tapez le nom ou la référence d'un produit ci-dessus, puis appuyez sur <kbd>Entrée</kbd>.
            </div>
            <div class="empty-shortcuts">
              <span><kbd>F11</kbd> Nouveau ticket</span>
              <span><kbd>F2</kbd> Mode Qté</span>
              <span><kbd>F9</kbd> Tous les tickets</span>
              <span><kbd>Alt+←/→</kbd> Basculer</span>
              <span><kbd>F12</kbd> Valider &amp; Imprimer</span>
            </div>
          </div>

          <table v-else class="cart-table">
            <thead>
              <tr>
                <th class="c-prod">Produit</th>
                <th class="c-stock">Stock</th>
                <th class="c-qty">Qté</th>
                <th class="c-price">Prix Unit.</th>
                <th class="c-sub">Sous-total</th>
                <th v-if="posStore.showMargin" class="c-margin">Marge</th>
                <th class="c-act"></th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in activeTicket.lineItems"
                :key="item._uid"
                :data-line-uid="item._uid"
                :class="[
                  'cart-row',
                  {
                    'is-flashed': flashedLineUid === item._uid,
                    'has-deficit': getStockWarningInfo(item).isDeficit,
                  },
                ]"
              >
                <td class="c-prod">
                  <div class="prod-main-line">
                    <span class="prod-name">{{ getProductById(item.productId)?.name || `Produit #${item.productId}` }}</span>
                  </div>
                  <div class="prod-sub-line">
                    <span class="prod-ref font-mono">{{ getProductById(item.productId)?.reference }}</span>
                    <span v-if="getProductById(item.productId)?.brand" class="prod-brand">
                      {{ getProductById(item.productId)?.brand }}
                    </span>
                  </div>
                </td>

                <td class="c-stock font-mono">
                  <span
                    :class="[
                      'cart-stock-badge',
                      getStockWarningInfo(item).isDeficit ? 'is-warn' : 'is-ok',
                    ]"
                    :title="
                      getStockWarningInfo(item).isDeficit
                        ? `Stock appli: ${getStockWarningInfo(item).recorded} u. (après vente: ${getStockWarningInfo(item).projectedAfterSale} u. — vente autorisée)`
                        : `Stock appli: ${getStockWarningInfo(item).recorded} u.`
                    "
                  >
                    {{ formatNumber(getStockWarningInfo(item).recorded) }} u.
                    <template v-if="getStockWarningInfo(item).isDeficit">
                      &rarr; {{ formatNumber(getStockWarningInfo(item).projectedAfterSale) }}
                    </template>
                  </span>
                  <div v-if="getStockWarningInfo(item).otherTabs > 0" class="cross-tab-note">
                    +{{ getStockWarningInfo(item).otherTabs }} autres
                  </div>
                </td>

                <td class="c-qty">
                  <input
                    v-model.number="item.quantity"
                    type="number"
                    min="1"
                    step="1"
                    class="inline-qty-input font-mono"
                    aria-label="Quantité"
                  />
                </td>

                <td class="c-price">
                  <div class="price-inline-wrap">
                    <input
                      v-model.number="item.unitPrice"
                      type="number"
                      min="0"
                      step="any"
                      class="inline-price-input font-mono"
                      aria-label="Prix unitaire"
                      @input="item.priceTier = undefined"
                    />
                    <div v-if="getProductById(item.productId)" class="mini-tier-group">
                      <button
                        type="button"
                        class="mini-tier-btn"
                        :class="{ active: item.priceTier === 'gros' }"
                        :title="`Gros: ${formatCurrency(getProductById(item.productId)!.salePrice)}`"
                        @click="handleLineTierClick(item, 'gros')"
                      >
                        G
                      </button>
                      <button
                        type="button"
                        class="mini-tier-btn"
                        :class="{ active: item.priceTier === 'detail' }"
                        :disabled="!(getProductById(item.productId)!.retailPrice > 0)"
                        :title="getProductById(item.productId)!.retailPrice > 0 ? `Détail: ${formatCurrency(getProductById(item.productId)!.retailPrice)}` : 'Prix Détail non défini'"
                        @click="handleLineTierClick(item, 'detail')"
                      >
                        D
                      </button>
                      <button
                        type="button"
                        class="mini-tier-btn"
                        :class="{ active: item.priceTier === 'reparateur' }"
                        :disabled="!(getProductById(item.productId)!.repairerPrice > 0)"
                        :title="getProductById(item.productId)!.repairerPrice > 0 ? `Réparateur: ${formatCurrency(getProductById(item.productId)!.repairerPrice)}` : 'Prix Réparateur non défini'"
                        @click="handleLineTierClick(item, 'reparateur')"
                      >
                        R
                      </button>
                    </div>
                  </div>
                </td>

                <td class="c-sub font-mono font-bold">
                  {{ formatCurrency((Number(item.unitPrice) || 0) * (Number(item.quantity) || 0)) }}
                </td>

                <td v-if="posStore.showMargin" class="c-margin font-mono">
                  <span
                    :class="[
                      'margin-val',
                      posStore.getLineMargin(item, getProductById(item.productId)) >= 0 ? 'is-pos' : 'is-neg',
                    ]"
                  >
                    {{ formatCurrency(posStore.getLineMargin(item, getProductById(item.productId))) }}
                  </span>
                </td>

                <td class="c-act">
                  <div class="row-act-group">
                    <button
                      type="button"
                      class="row-photo-btn"
                      :disabled="!getProductById(item.productId)?.hasImage"
                      :title="getProductById(item.productId)?.hasImage ? 'Voir la photo du produit' : 'Aucune photo disponible'"
                      @click="() => { const p = getProductById(item.productId); if (p && p.hasImage) lightboxProduct = p; }"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <polyline points="21 15 16 10 5 21" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      class="row-del-btn"
                      title="Supprimer cette ligne"
                      @click="posStore.removeItem(item._uid)"
                    >
                      &times;
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Persistent Cart Running Summary Footer -->
        <footer class="pos-cart-footer">
          <div class="footer-left-stats">
            <span class="stat-pill">
              {{ activeTicket.lineItems.length }} {{ activeTicket.lineItems.length > 1 ? 'lignes' : 'ligne' }}
            </span>
            <span class="stat-units">
              ({{ formatNumber(activeTotalUnits) }} {{ activeTotalUnits > 1 ? 'unités' : 'unité' }})
            </span>

            <button
              type="button"
              class="margin-eye-btn"
              :class="{ 'is-hidden': !posStore.showMargin }"
              :title="posStore.showMargin ? 'Masquer la marge (écran client)' : 'Afficher la marge'"
              @click="posStore.toggleShowMargin()"
            >
              <svg v-if="posStore.showMargin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </svg>
              <span v-if="posStore.showMargin" class="margin-footer-text font-mono">
                Marge :
                <strong :class="activeTotalMargin >= 0 ? 'text-success' : 'text-danger'">
                  {{ formatCurrency(activeTotalMargin) }}
                </strong>
              </span>
              <span v-else class="margin-footer-text">Marge masquée</span>
            </button>
          </div>

          <div class="footer-right-total">
            <span class="cumul-label">Cumul panier :</span>
            <strong class="cumul-amount font-mono">{{ formatCurrency(activeTotalAmount) }}</strong>
          </div>
        </footer>
      </section>

      <!-- RIGHT: Compact No-Scroll Settlement Dock -->
      <aside class="pos-right-dock">
        <!-- High-Contrast Live Total Display -->
        <div class="total-display-card">
          <div class="total-display-meta">
            <span class="tk-badge">TICKET #{{ activeTicket.ticketNumber }}</span>
            <span class="tk-client-tag">{{ posStore.getTicketLabel(activeTicket, clientStore.clients) }}</span>
          </div>
          <div class="total-display-value font-mono">
            {{ formatCurrency(activeTotalAmount) }}
          </div>
        </div>

        <!-- Scrollable inner section ONLY if screen is ultra-short -->
        <div class="dock-fields-scroll">
          <!-- Client Selection + Inline Solde -->
          <div class="dock-section">
            <div class="dock-label-row">
              <label class="dock-label">Client</label>
              <span
                v-if="selectedClient"
                :class="[
                  'inline-solde-pill font-mono',
                  selectedClient.currentBalance > 0 ? 'is-debt' : selectedClient.currentBalance < 0 ? 'is-credit' : 'is-zero',
                ]"
                title="Solde actuel du compte client"
              >
                Solde: {{ formatCurrency(selectedClient.currentBalance) }}
              </span>
            </div>
            <AppClientCombobox
              v-model="activeTicket.clientId"
              placeholder="Client (nom, code, tél)..."
              @select="handleClientSelect"
            />
          </div>

          <!-- Advance Credit Toggle (only when client has available advance) -->
          <div v-if="isAdvanceCreditAvailable" class="advance-compact-box">
            <label class="advance-check-row">
              <input v-model="activeTicket.useAdvanceCredit" type="checkbox" />
              <span>
                Imputer avoir (<strong class="font-mono text-success">{{ formatCurrency(clientAvailableAdvance) }}</strong>)
              </span>
            </label>
            <div v-if="activeTicket.useAdvanceCredit" class="advance-compact-math font-mono">
              <span>Déduit: -{{ formatCurrency(effectiveAdvanceDeduction) }}</span>
              <strong>Net: {{ formatCurrency(netRemainingAfterAdvance) }}</strong>
            </div>
          </div>

          <!-- Walk-in (Passager) Client Info: directly fillable without cramped dropdown -->
          <div v-if="isWalkInClient" class="dock-section walkin-info-box">
            <div class="compact-two-col">
              <div class="compact-field">
                <label class="mini-field-label" for="pos-walkin-name">Nom (optionnel)</label>
                <input
                  id="pos-walkin-name"
                  v-model="activeTicket.customerName"
                  type="text"
                  class="compact-input"
                  placeholder="Nom du client..."
                />
              </div>
              <div class="compact-field">
                <label class="mini-field-label" for="pos-walkin-phone">Téléphone</label>
                <input
                  id="pos-walkin-phone"
                  v-model="activeTicket.customerPhone"
                  type="text"
                  class="compact-input"
                  placeholder="0555..."
                />
              </div>
            </div>
          </div>

          <!-- Compact Sale Date Row -->
          <div class="dock-section date-inline-section">
            <label class="mini-field-label" for="pos-sale-date">Date</label>
            <input
              id="pos-sale-date"
              v-model="activeTicket.saleDate"
              type="datetime-local"
              step="1"
              class="compact-input date-compact-input"
              @input="handleSaleDateInput"
            />
          </div>

          <!-- Payment Conditions -->
          <div class="dock-section">
            <div class="dock-label-row">
              <label class="dock-label">Règlement</label>
              <span v-if="selectedClient?.isDefault" class="walkin-hint">Comptant seul (Passager)</span>
            </div>

            <div v-if="isFullyCoveredByAdvance" class="covered-badge">
              &#10003; Couvert à 100% par l'avoir client
            </div>

            <div v-else class="payment-pills">
              <button
                type="button"
                class="pay-pill-btn"
                :class="{ active: activeTicket.paymentCondition === 'FULL_CASH' }"
                @click="setPaymentCondition('FULL_CASH')"
              >
                Comptant
              </button>
              <button
                type="button"
                class="pay-pill-btn"
                :class="{ active: activeTicket.paymentCondition === 'CREDIT' }"
                :disabled="selectedClient?.isDefault"
                title="Réservé aux clients enregistrés"
                @click="setPaymentCondition('CREDIT')"
              >
                Crédit
              </button>
              <button
                type="button"
                class="pay-pill-btn"
                :class="{ active: activeTicket.paymentCondition === 'PARTIAL_DOWNPAYMENT' }"
                :disabled="selectedClient?.isDefault"
                title="Réservé aux clients enregistrés"
                @click="setPaymentCondition('PARTIAL_DOWNPAYMENT')"
              >
                Acompte
              </button>
            </div>

            <!-- Downpayment input -->
            <div
              v-if="activeTicket.paymentCondition === 'PARTIAL_DOWNPAYMENT' && !isFullyCoveredByAdvance"
              class="inline-pay-row"
            >
              <label class="mini-field-label">Acompte (DA)</label>
              <input
                v-model.number="activeTicket.downpaymentAmount"
                type="number"
                min="0"
                :max="netRemainingAfterAdvance"
                step="any"
                class="compact-input font-mono text-right"
                placeholder="0"
              />
            </div>

            <!-- Payment Method + Cash Rendu Monnaie -->
            <div v-if="calculatedCashPaidAmount > 0" class="cash-settlement-grid">
              <div class="inline-pay-row">
                <label class="mini-field-label">Mode</label>
                <select v-model="activeTicket.paymentMethod" class="compact-select">
                  <option value="CASH">Espèces</option>
                  <option value="CHECK">Chèque</option>
                  <option value="BANK_TRANSFER">Virement</option>
                  <option value="CARD">Carte (CIB/Edahabia)</option>
                </select>
              </div>

              <div v-if="activeTicket.paymentMethod === 'CASH'" class="rendu-box">
                <div class="rendu-input-row">
                  <label class="rendu-label" for="pos-cash-received">Reçu (DA)</label>
                  <input
                    id="pos-cash-received"
                    :value="activeTicket.amountReceived && activeTicket.amountReceived > 0 ? activeTicket.amountReceived : ''"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Montant reçu..."
                    class="rendu-input font-mono"
                    @input="handleAmountReceivedInput"
                  />
                </div>
                <div v-if="changeDue !== null" class="rendu-result-row">
                  <span>{{ changeDue >= 0 ? 'Rendu monnaie :' : 'Manque espèces :' }}</span>
                  <strong :class="['font-mono', changeDue >= 0 ? 'rendu-ok' : 'rendu-short']">
                    {{ formatCurrency(Math.abs(changeDue)) }}
                  </strong>
                </div>
              </div>
            </div>

            <!-- Compact Remaining Debt / Paid Summary (only when relevant) -->
            <div v-if="calculatedRemainingDebt > 0 || effectiveAdvanceDeduction > 0" class="mini-balance-summary">
              <div class="mini-bal-row">
                <span>Réglé immédiat :</span>
                <strong class="font-mono text-success">{{ formatCurrency(calculatedPaidAmount) }}</strong>
              </div>
              <div v-if="calculatedRemainingDebt > 0" class="mini-bal-row">
                <span>Reste dû (Dette) :</span>
                <strong class="font-mono text-danger">{{ formatCurrency(calculatedRemainingDebt) }}</strong>
              </div>
            </div>
          </div>
        </div>

        <!-- Pinned Bottom: Primary Confirm Actions (paper size chosen in print dialog) -->
        <div class="dock-footer-actions">
          <div class="confirm-buttons-stack">
            <button
              type="button"
              class="btn-validate-print"
              :disabled="submitting || activeTicket.lineItems.length === 0"
              title="Enregistrer la vente et imprimer immédiatement (F12 ou Alt+P)"
              @click="handleSubmitSale(true)"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1">
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
              <span>{{ submitting ? 'Validation...' : 'Valider & Imprimer' }}</span>
              <kbd class="btn-kbd">F12</kbd>
            </button>

            <button
              type="button"
              class="btn-validate-only"
              :disabled="submitting || activeTicket.lineItems.length === 0"
              title="Enregistrer la vente sans imprimer et passer au ticket suivant (Ctrl+Entrée)"
              @click="handleSubmitSale(false)"
            >
              <span>&#10003; Valider sans imprimer</span>
              <kbd class="btn-kbd dark">Ctrl+↵</kbd>
            </button>
          </div>
        </div>
      </aside>
    </div>

    <!-- Guarded Non-Empty Ticket Close Confirmation -->
    <ConfirmDialog
      v-model="showCloseConfirm"
      title="Fermer ce ticket en cours ?"
      :message="
        pendingCloseTicket
          ? `Le Ticket #${pendingCloseTicket.ticketNumber} (${posStore.getTicketLabel(pendingCloseTicket, clientStore.clients)}) contient ${pendingCloseTicket.lineItems.length} article(s) pour un total de ${formatCurrency(posStore.getTicketTotal(pendingCloseTicket))}. Voulez-vous vraiment l'abandonner ?`
          : ''
      "
      confirm-text="Abandonner le ticket"
      cancel-text="Garder ouvert"
      variant="danger"
      @confirm="confirmClosePendingTicket"
    />

    <!-- Uncropped Product Photo Lightbox -->
    <ImageLightboxModal
      :product="lightboxProduct"
      @close="lightboxProduct = null"
    />
  </div>
</template>

<style scoped>
/* Full-viewport zero-page-scroll POS counter workspace */
.pos-workspace {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: calc(100vh - 84px);
  margin: -12px;
  min-height: 520px;
  overflow: hidden;
}

.pos-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  font-size: 12.5px;
  font-weight: 600;
  flex-shrink: 0;
}

.pos-alert.is-error {
  background-color: var(--color-danger-bg);
  color: var(--color-danger);
  border: 1px solid var(--color-danger-border);
}

.pos-alert.is-success {
  background-color: var(--color-success-bg);
  color: var(--color-success);
  border: 1px solid var(--color-success-border);
}

.alert-dismiss {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 16px;
  cursor: pointer;
  line-height: 1;
}

.pos-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 335px;
  gap: 10px;
}

/* LEFT WORKSPACE */
.pos-left-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  background-color: var(--color-bg);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 10px;
  box-shadow: var(--shadow-sm);
}

.cart-table-container {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg);
}

.cart-empty-state {
  height: 100%;
  min-height: 200px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 24px;
  color: var(--color-text-secondary);
  gap: 8px;
}

.empty-icon {
  color: var(--color-text-tertiary);
}

.empty-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.empty-subtitle {
  font-size: 13px;
}

.empty-subtitle kbd,
.empty-shortcuts kbd {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--color-border-dark);
  background-color: var(--color-bg-subtle);
  color: var(--color-text-primary);
}

.empty-shortcuts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 8px;
  font-size: 11.5px;
}

.cart-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.cart-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background-color: var(--color-bg-subtle);
  border-bottom: 1px solid var(--color-border);
  padding: 7px 8px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--color-text-secondary);
  text-align: left;
}

.cart-table tbody td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--color-border-subtle);
  vertical-align: middle;
}

.cart-row {
  transition: background-color 220ms ease;
}

.cart-row:hover {
  background-color: var(--color-bg-subtle);
}

.cart-row.has-deficit {
  background-color: rgba(255, 252, 239, 0.7);
}

.cart-row.is-flashed {
  background-color: #e0f2fe !important;
}

.c-prod {
  min-width: 180px;
}

.prod-name {
  font-weight: 600;
  color: var(--color-text-primary);
  font-size: 12.5px;
}

.prod-sub-line {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 1px;
}

.prod-ref {
  font-size: 11px;
  color: var(--color-text-secondary);
}

.prod-brand {
  font-size: 10.5px;
  color: var(--color-text-secondary);
  background: var(--color-surface);
  padding: 0 5px;
  border-radius: 4px;
}

.c-stock {
  width: 108px;
  white-space: nowrap;
}

.cart-stock-badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 5px;
}

.cart-stock-badge.is-ok {
  background-color: var(--color-success-bg);
  color: var(--color-success);
}

.cart-stock-badge.is-warn {
  background-color: var(--color-warning-bg);
  color: var(--color-warning);
  border: 1px solid var(--color-warning-border);
}

.cross-tab-note {
  font-size: 10px;
  color: var(--color-warning);
  margin-top: 2px;
}

.c-qty {
  width: 72px;
}

.inline-qty-input {
  width: 60px;
  height: 30px;
  padding: 0 6px;
  border: 1px solid var(--color-border-dark);
  border-radius: 6px;
  text-align: center;
  font-size: 13px;
  font-weight: 700;
  color: var(--color-text-primary);
  background-color: var(--color-bg);
  outline: none;
}

.inline-qty-input:focus {
  border-color: var(--color-primary);
}

.c-price {
  width: 170px;
}

.price-inline-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
}

.inline-price-input {
  width: 92px;
  height: 30px;
  padding: 0 6px;
  border: 1px solid var(--color-border-dark);
  border-radius: 6px;
  text-align: right;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-text-primary);
  background-color: var(--color-bg);
  outline: none;
}

.inline-price-input:focus {
  border-color: var(--color-primary);
}

.mini-tier-group {
  display: inline-flex;
  gap: 2px;
}

.mini-tier-btn {
  width: 20px;
  height: 22px;
  padding: 0;
  border-radius: 4px;
  border: 1px solid var(--color-border-dark);
  background: var(--color-bg-subtle);
  color: var(--color-text-secondary);
  font-size: 10px;
  font-weight: 700;
  cursor: pointer;
}

.mini-tier-btn.active {
  background: var(--color-primary);
  border-color: var(--color-primary);
  color: #ffffff;
}

.mini-tier-btn:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}

.c-sub {
  width: 116px;
  text-align: right;
  white-space: nowrap;
}

.cart-table thead th.c-sub,
.cart-table thead th.c-margin {
  text-align: right;
}

.c-margin {
  width: 102px;
  text-align: right;
  white-space: nowrap;
}

.margin-val {
  font-size: 12px;
  font-weight: 600;
}

.margin-val.is-pos {
  color: var(--color-success);
}

.margin-val.is-neg {
  color: var(--color-danger);
}

.c-act {
  width: 62px;
  text-align: right;
  white-space: nowrap;
}

.row-act-group {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

.row-photo-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--color-text-primary);
  cursor: pointer;
  padding: 0;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}

.row-photo-btn:hover:not(:disabled) {
  background-color: var(--color-surface);
  color: var(--color-info);
}

.row-photo-btn:disabled {
  color: var(--color-text-tertiary);
  opacity: 0.45;
  cursor: default;
}

.row-del-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  padding: 0;
}

.row-del-btn:hover {
  background-color: var(--color-danger-bg);
  color: var(--color-danger);
}

/* Persistent Cart Running Summary Footer */
.pos-cart-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  background-color: var(--color-bg-subtle);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  flex-shrink: 0;
  flex-wrap: wrap;
}

.footer-left-stats {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.stat-pill {
  background-color: var(--color-surface-hover);
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 6px;
}

.stat-units {
  font-size: 12px;
  color: var(--color-text-secondary);
}

.margin-eye-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--color-border-dark);
  background-color: var(--color-bg);
  color: var(--color-text-primary);
  font-size: 12px;
  cursor: pointer;
  transition: background-color var(--transition-fast);
}

.margin-eye-btn:hover {
  background-color: var(--color-surface);
}

.margin-eye-btn.is-hidden {
  color: var(--color-text-secondary);
}

.margin-footer-text {
  font-size: 11.5px;
}

.footer-right-total {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.cumul-label {
  font-size: 12.5px;
  color: var(--color-text-secondary);
  font-weight: 500;
}

.cumul-amount {
  font-size: 16px;
  font-weight: 800;
  color: var(--color-text-primary);
}

/* RIGHT SETTLEMENT DOCK */
.pos-right-dock {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  background-color: var(--color-bg);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 10px;
  box-shadow: var(--shadow-sm);
}

.total-display-card {
  background-color: var(--color-primary);
  color: #ffffff;
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  flex-shrink: 0;
}

.total-display-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  opacity: 0.85;
  margin-bottom: 3px;
}

.tk-badge {
  font-family: var(--font-mono);
  font-weight: 700;
  letter-spacing: 0.04em;
}

.tk-client-tag {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 190px;
  font-weight: 600;
}

.total-display-value {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.15;
  text-align: right;
  color: #86efac;
}

.dock-fields-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-right: 2px;
}

.dock-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex-shrink: 0;
}

.walkin-info-box {
  background-color: var(--color-bg-subtle);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  padding: 7px 8px;
}

.date-inline-section {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.date-compact-input {
  max-width: 215px;
}

.dock-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.dock-label {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.inline-solde-pill {
  font-size: 11px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 5px;
}

.inline-solde-pill.is-debt {
  background-color: var(--color-danger-bg);
  color: var(--color-danger);
}

.inline-solde-pill.is-credit {
  background-color: var(--color-success-bg);
  color: var(--color-success);
}

.inline-solde-pill.is-zero {
  background-color: var(--color-surface);
  color: var(--color-text-secondary);
}

.walkin-hint {
  font-size: 10.5px;
  color: var(--color-text-secondary);
}

.advance-compact-box {
  background-color: var(--color-success-bg);
  border: 1px solid var(--color-success-border);
  border-radius: var(--radius-sm);
  padding: 6px 8px;
  font-size: 11.5px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.advance-check-row {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  font-weight: 600;
}

.advance-compact-math {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  padding-top: 3px;
  border-top: 1px dashed var(--color-success-border);
}

.extra-details-accordion {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-subtle);
  overflow: hidden;
}

.accordion-trigger {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 6px 9px;
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}

.accordion-trigger:hover {
  color: var(--color-text-primary);
  background-color: var(--color-surface);
}

.acc-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acc-chevron {
  font-size: 9px;
  flex-shrink: 0;
}

.accordion-body {
  padding: 7px 9px 9px;
  border-top: 1px solid var(--color-border);
  display: flex;
  flex-direction: column;
  gap: 6px;
  background-color: var(--color-bg);
}

.compact-two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.compact-field {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mini-field-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-secondary);
}

.compact-input,
.compact-select {
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--color-border-dark);
  border-radius: 6px;
  font-size: 12px;
  background-color: var(--color-bg);
  color: var(--color-text-primary);
  outline: none;
  width: 100%;
}

.compact-input:focus,
.compact-select:focus {
  border-color: var(--color-primary);
}

.covered-badge {
  background-color: var(--color-success-bg);
  color: var(--color-success);
  border: 1px solid var(--color-success-border);
  border-radius: 6px;
  padding: 6px 8px;
  font-size: 12px;
  font-weight: 700;
  text-align: center;
}

.payment-pills {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
}

.pay-pill-btn {
  height: 32px;
  border-radius: 6px;
  border: 1px solid var(--color-border-dark);
  background-color: var(--color-bg-subtle);
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--transition-fast);
}

.pay-pill-btn.active {
  background-color: var(--color-primary);
  border-color: var(--color-primary);
  color: #ffffff;
}

.pay-pill-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.inline-pay-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.inline-pay-row .mini-field-label {
  white-space: nowrap;
}

.inline-pay-row .compact-select,
.inline-pay-row .compact-input {
  max-width: 195px;
}

.cash-settlement-grid {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 2px;
}

.rendu-box {
  background-color: var(--color-bg-subtle);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  padding: 7px 9px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.rendu-input-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rendu-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--color-text-primary);
  white-space: nowrap;
}

.rendu-input {
  width: 140px;
  height: 30px;
  padding: 0 8px;
  border: 1.5px solid var(--color-border-dark);
  border-radius: 6px;
  font-size: 13px;
  font-weight: 700;
  text-align: right;
  background-color: var(--color-bg);
  color: var(--color-text-primary);
  outline: none;
}

.rendu-input:focus {
  border-color: var(--color-primary);
}

.rendu-result-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  padding-top: 4px;
  border-top: 1px dashed var(--color-border-dark);
}

.rendu-ok {
  color: var(--color-success);
  font-size: 14px;
  font-weight: 800;
}

.rendu-short {
  color: var(--color-danger);
  font-size: 13.5px;
  font-weight: 800;
}

.mini-balance-summary {
  background-color: var(--color-bg-subtle);
  border: 1px solid var(--color-border);
  border-radius: 6px;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11.5px;
}

.mini-bal-row {
  display: flex;
  justify-content: space-between;
}

/* Bottom Pinned Actions */
.dock-footer-actions {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border);
  flex-shrink: 0;
}

.print-format-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.format-label {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--color-text-secondary);
}

.format-pills {
  display: inline-flex;
  background-color: var(--color-surface);
  padding: 2px;
  border-radius: 6px;
  gap: 2px;
}

.format-pill-btn {
  height: 24px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.format-pill-btn.active {
  background-color: var(--color-primary);
  color: #ffffff;
}

.confirm-buttons-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.btn-validate-print {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 40px;
  border-radius: var(--radius-sm);
  border: none;
  background-color: var(--color-primary);
  color: #ffffff;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  transition: background-color var(--transition-fast);
}

.btn-validate-print:hover:not(:disabled) {
  background-color: var(--color-primary-hover);
}

.btn-validate-print:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-validate-only {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 34px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border-dark);
  background-color: var(--color-bg-subtle);
  color: var(--color-text-primary);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color var(--transition-fast);
}

.btn-validate-only:hover:not(:disabled) {
  background-color: var(--color-surface);
}

.btn-validate-only:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-kbd {
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.18);
  color: #ffffff;
}

.btn-kbd.dark {
  background: var(--color-surface-hover);
  color: var(--color-text-secondary);
}

.font-mono {
  font-family: var(--font-mono);
}

.font-bold {
  font-weight: 700;
}

.text-right {
  text-align: right;
}

.text-success {
  color: var(--color-success);
}

.text-danger {
  color: var(--color-danger);
}

@media (max-width: 1050px) {
  .pos-workspace {
    height: auto;
    overflow: visible;
  }
  .pos-body {
    grid-template-columns: 1fr;
  }
  .cart-table-container {
    max-height: 420px;
  }
}
</style>
