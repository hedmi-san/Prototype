import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import type { Client, Product, SellingPriceTier } from '../types';

export type PosPrintFormat = '80mm' | 'A5' | 'A4' | 'auto';
export type PosPaymentCondition = 'FULL_CASH' | 'CREDIT' | 'PARTIAL_DOWNPAYMENT';

export interface PosLineItem {
  _uid: string;
  productId: number;
  quantity: number;
  unitPrice: number;
  priceTier?: SellingPriceTier;
}

export interface PosTicket {
  id: string;
  ticketNumber: number;
  createdAt: string;
  priceTier: SellingPriceTier;
  lineItems: PosLineItem[];
  employeeId: number | null;
  clientId: number | null;
  customerName: string;
  customerPhone: string;
  saleDate: string;
  saleDateTouched: boolean;
  paymentCondition: PosPaymentCondition;
  downpaymentAmount: number;
  paymentMethod: string;
  useAdvanceCredit: boolean;
  amountReceived: number | null;
}

interface PersistedPosState {
  version: 1;
  tickets: PosTicket[];
  activeTicketId: string;
  nextTicketNumber: number;
  askQtyOnAdd: boolean;
  showMargin: boolean;
  printFormat: PosPrintFormat;
  defaultPriceTier: SellingPriceTier;
}

const STORAGE_KEY = 'pos_tickets_v1';

let lineUidCounter = 0;

export function getLocalDefaultDateTime(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
}

export function resolveTierPrice(
  prod: Product,
  tier: SellingPriceTier
): { price: number; appliedTier: SellingPriceTier } {
  if (tier === 'detail' && prod.retailPrice > 0) {
    return { price: prod.retailPrice, appliedTier: 'detail' };
  }
  if (tier === 'reparateur' && prod.repairerPrice > 0) {
    return { price: prod.repairerPrice, appliedTier: 'reparateur' };
  }
  return { price: prod.salePrice, appliedTier: 'gros' };
}

function makeLineUid(): string {
  return `pos_line_${++lineUidCounter}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function makeTicketId(): string {
  return `pos_tk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildBlankTicket(
  ticketNumber: number,
  priceTier: SellingPriceTier,
  defaultClientId: number | null = null
): PosTicket {
  return {
    id: makeTicketId(),
    ticketNumber,
    createdAt: new Date().toISOString(),
    priceTier,
    lineItems: [],
    employeeId: null,
    clientId: defaultClientId,
    customerName: '',
    customerPhone: '',
    saleDate: getLocalDefaultDateTime(),
    saleDateTouched: false,
    paymentCondition: 'FULL_CASH',
    downpaymentAmount: 0,
    paymentMethod: 'CASH',
    useAdvanceCredit: true,
    amountReceived: null,
  };
}

export const usePosStore = defineStore('pos', () => {
  const tickets = ref<PosTicket[]>([]);
  const activeTicketId = ref<string>('');
  const nextTicketNumber = ref<number>(1);
  const askQtyOnAdd = ref<boolean>(true);
  const showMargin = ref<boolean>(true);
  const printFormat = ref<PosPrintFormat>('A4');
  const defaultPriceTier = ref<SellingPriceTier>('gros');
  const initialized = ref<boolean>(false);

  const activeTicket = computed<PosTicket | null>(() => {
    if (!tickets.value.length) return null;
    return tickets.value.find((t) => t.id === activeTicketId.value) || tickets.value[0];
  });

  const activeTicketIndex = computed<number>(() => {
    if (!activeTicket.value) return -1;
    return tickets.value.findIndex((t) => t.id === activeTicket.value!.id);
  });

  function persistState() {
    if (!initialized.value) return;
    try {
      const payload: PersistedPosState = {
        version: 1,
        tickets: tickets.value,
        activeTicketId: activeTicketId.value,
        nextTicketNumber: nextTicketNumber.value,
        askQtyOnAdd: askQtyOnAdd.value,
        showMargin: showMargin.value,
        printFormat: printFormat.value,
        defaultPriceTier: defaultPriceTier.value,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn('Unable to persist POS tickets to localStorage:', err);
    }
  }

  function loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as Partial<PersistedPosState>;
      if (parsed.version !== 1 || !Array.isArray(parsed.tickets)) return false;

      const validFormats: PosPrintFormat[] = ['80mm', 'A5', 'A4', 'auto'];
      const validTiers: SellingPriceTier[] = ['gros', 'detail', 'reparateur'];

      if (typeof parsed.askQtyOnAdd === 'boolean') askQtyOnAdd.value = parsed.askQtyOnAdd;
      if (typeof parsed.showMargin === 'boolean') showMargin.value = parsed.showMargin;
      if (parsed.printFormat && validFormats.includes(parsed.printFormat)) {
        printFormat.value = parsed.printFormat;
      }
      if (parsed.defaultPriceTier && validTiers.includes(parsed.defaultPriceTier)) {
        defaultPriceTier.value = parsed.defaultPriceTier;
      }

      const restoredTickets: PosTicket[] = parsed.tickets
        .filter((t) => t && typeof t.id === 'string')
        .map((t, idx) => ({
          id: t.id,
          ticketNumber: Number(t.ticketNumber) || idx + 1,
          createdAt: t.createdAt || new Date().toISOString(),
          priceTier: validTiers.includes(t.priceTier) ? t.priceTier : defaultPriceTier.value,
          lineItems: Array.isArray(t.lineItems)
            ? t.lineItems
                .filter((l) => l && Number(l.productId) > 0)
                .map((l) => ({
                  _uid: l._uid || makeLineUid(),
                  productId: Number(l.productId),
                  quantity: Math.max(1, Number(l.quantity) || 1),
                  unitPrice: Number(l.unitPrice) >= 0 ? Number(l.unitPrice) : 0,
                  priceTier: l.priceTier,
                }))
            : [],
          employeeId: t.employeeId !== undefined && t.employeeId !== null ? Number(t.employeeId) : null,
          clientId: t.clientId !== undefined && t.clientId !== null ? Number(t.clientId) : null,
          customerName: typeof t.customerName === 'string' ? t.customerName : '',
          customerPhone: typeof t.customerPhone === 'string' ? t.customerPhone : '',
          saleDate: typeof t.saleDate === 'string' && t.saleDate ? t.saleDate : getLocalDefaultDateTime(),
          saleDateTouched: Boolean(t.saleDateTouched),
          paymentCondition:
            t.paymentCondition === 'CREDIT' || t.paymentCondition === 'PARTIAL_DOWNPAYMENT'
              ? t.paymentCondition
              : 'FULL_CASH',
          downpaymentAmount: Number(t.downpaymentAmount) || 0,
          paymentMethod: typeof t.paymentMethod === 'string' && t.paymentMethod ? t.paymentMethod : 'CASH',
          useAdvanceCredit: t.useAdvanceCredit !== undefined ? Boolean(t.useAdvanceCredit) : true,
          amountReceived:
            t.amountReceived !== undefined && t.amountReceived !== null && !isNaN(Number(t.amountReceived))
              ? Number(t.amountReceived)
              : null,
        }));

      if (restoredTickets.length === 0) return false;

      tickets.value = restoredTickets;
      const maxNum = restoredTickets.reduce((m, t) => Math.max(m, t.ticketNumber), 0);
      nextTicketNumber.value = Math.max(Number(parsed.nextTicketNumber) || 1, maxNum + 1);
      activeTicketId.value = restoredTickets.some((t) => t.id === parsed.activeTicketId)
        ? parsed.activeTicketId!
        : restoredTickets[0].id;
      return true;
    } catch (err) {
      console.warn('Failed to parse persisted POS state:', err);
      return false;
    }
  }

  function ensureInitialized(defaultClientId: number | null = null) {
    if (!initialized.value) {
      const restored = loadFromStorage();
      if (!restored || tickets.value.length === 0) {
        const first = buildBlankTicket(1, defaultPriceTier.value, defaultClientId);
        tickets.value = [first];
        activeTicketId.value = first.id;
        nextTicketNumber.value = 2;
      }
      initialized.value = true;
      persistState();
    }

    if (defaultClientId) {
      let changed = false;
      for (const tk of tickets.value) {
        if (tk.clientId === null) {
          tk.clientId = defaultClientId;
          changed = true;
        }
      }
      if (changed) persistState();
    }
  }

  function createTicket(defaultClientId: number | null = null): PosTicket {
    const tk = buildBlankTicket(nextTicketNumber.value, defaultPriceTier.value, defaultClientId);
    nextTicketNumber.value += 1;
    tickets.value.push(tk);
    activeTicketId.value = tk.id;
    persistState();
    return tk;
  }

  function switchTicket(id: string) {
    if (tickets.value.some((t) => t.id === id)) {
      activeTicketId.value = id;
      persistState();
    }
  }

  function switchTicketByIndex(index: number) {
    if (index >= 0 && index < tickets.value.length) {
      activeTicketId.value = tickets.value[index].id;
      persistState();
    }
  }

  function nextTicket() {
    if (tickets.value.length <= 1) return;
    const idx = activeTicketIndex.value;
    const nextIdx = (idx + 1) % tickets.value.length;
    activeTicketId.value = tickets.value[nextIdx].id;
    persistState();
  }

  function prevTicket() {
    if (tickets.value.length <= 1) return;
    const idx = activeTicketIndex.value;
    const prevIdx = (idx - 1 + tickets.value.length) % tickets.value.length;
    activeTicketId.value = tickets.value[prevIdx].id;
    persistState();
  }

  function closeTicket(id: string, defaultClientId: number | null = null) {
    const idx = tickets.value.findIndex((t) => t.id === id);
    if (idx === -1) return;

    tickets.value.splice(idx, 1);

    if (tickets.value.length === 0) {
      nextTicketNumber.value = 2;
      const fresh = buildBlankTicket(1, defaultPriceTier.value, defaultClientId);
      tickets.value = [fresh];
      activeTicketId.value = fresh.id;
    } else if (activeTicketId.value === id) {
      const nextActiveIdx = Math.min(idx, tickets.value.length - 1);
      activeTicketId.value = tickets.value[nextActiveIdx].id;
    }
    persistState();
  }

  function addOrIncrementItem(
    product: Product,
    quantity = 1,
    customUnitPrice?: number
  ): { lineUid: string; incremented: boolean } | null {
    const tk = activeTicket.value;
    if (!tk) return null;

    const safeQty = Math.max(1, Math.floor(Number(quantity) || 1));
    const existing = tk.lineItems.find((item) => item.productId === product.id);

    if (existing) {
      existing.quantity += safeQty;
      if (customUnitPrice !== undefined && !isNaN(customUnitPrice) && customUnitPrice >= 0) {
        existing.unitPrice = customUnitPrice;
        existing.priceTier = undefined;
      }
      persistState();
      return { lineUid: existing._uid, incremented: true };
    }

    const resolved = resolveTierPrice(product, tk.priceTier);
    const hasCustom = customUnitPrice !== undefined && !isNaN(customUnitPrice) && customUnitPrice >= 0;
    const newLine: PosLineItem = {
      _uid: makeLineUid(),
      productId: product.id,
      quantity: safeQty,
      unitPrice: hasCustom ? customUnitPrice! : resolved.price,
      priceTier: hasCustom ? undefined : resolved.appliedTier,
    };
    tk.lineItems.push(newLine);
    persistState();
    return { lineUid: newLine._uid, incremented: false };
  }

  function updateItem(lineUid: string, patch: Partial<PosLineItem>) {
    const tk = activeTicket.value;
    if (!tk) return;
    const line = tk.lineItems.find((l) => l._uid === lineUid);
    if (!line) return;
    Object.assign(line, patch);
    persistState();
  }

  function removeItem(lineUid: string) {
    const tk = activeTicket.value;
    if (!tk) return;
    const idx = tk.lineItems.findIndex((l) => l._uid === lineUid);
    if (idx !== -1) {
      tk.lineItems.splice(idx, 1);
      persistState();
    }
  }

  function applyGlobalPriceTier(
    tier: SellingPriceTier,
    getProductById: (id: number) => Product | undefined
  ) {
    const tk = activeTicket.value;
    if (!tk) return;
    tk.priceTier = tier;
    defaultPriceTier.value = tier;
    for (const item of tk.lineItems) {
      const prod = getProductById(item.productId);
      if (prod) {
        const resolved = resolveTierPrice(prod, tier);
        item.unitPrice = resolved.price;
        item.priceTier = resolved.appliedTier;
      }
    }
    persistState();
  }

  function applyLinePriceTier(lineUid: string, tier: SellingPriceTier, product: Product) {
    const tk = activeTicket.value;
    if (!tk) return;
    if (tier === 'detail' && !(product.retailPrice > 0)) return;
    if (tier === 'reparateur' && !(product.repairerPrice > 0)) return;
    const line = tk.lineItems.find((l) => l._uid === lineUid);
    if (!line) return;
    const resolved = resolveTierPrice(product, tier);
    line.unitPrice = resolved.price;
    line.priceTier = resolved.appliedTier;
    persistState();
  }

  function toggleAskQtyOnAdd() {
    askQtyOnAdd.value = !askQtyOnAdd.value;
    persistState();
  }

  function toggleShowMargin() {
    showMargin.value = !showMargin.value;
    persistState();
  }

  function setPrintFormat(format: PosPrintFormat) {
    printFormat.value = format;
    persistState();
  }

  // Selectors & helpers
  function getTicketTotal(ticket: PosTicket): number {
    return ticket.lineItems.reduce(
      (sum, item) => sum + (Number(item.unitPrice) || 0) * (Number(item.quantity) || 0),
      0
    );
  }

  function getTicketUnits(ticket: PosTicket): number {
    return ticket.lineItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  }

  function getTicketLabel(ticket: PosTicket, clients: Client[]): string {
    if (ticket.clientId) {
      const cl = clients.find((c) => c.id === ticket.clientId);
      if (cl && !cl.isDefault) {
        return cl.name;
      }
    }
    if (ticket.customerName && ticket.customerName.trim().length > 0) {
      return ticket.customerName.trim();
    }
    return 'Passager';
  }

  function getLineMargin(item: PosLineItem, product?: Product): number {
    const cost = Number(product?.purchasePrice || 0);
    const price = Number(item.unitPrice || 0);
    const qty = Number(item.quantity || 0);
    return (price - cost) * qty;
  }

  function getTicketMargin(
    ticket: PosTicket,
    getProductById: (id: number) => Product | undefined
  ): number {
    return ticket.lineItems.reduce(
      (sum, item) => sum + getLineMargin(item, getProductById(item.productId)),
      0
    );
  }

  function getOtherTabsQuantity(productId: number, excludeTicketId?: string): number {
    const skipId = excludeTicketId ?? activeTicketId.value;
    let total = 0;
    for (const tk of tickets.value) {
      if (tk.id === skipId) continue;
      for (const item of tk.lineItems) {
        if (item.productId === productId) {
          total += Number(item.quantity) || 0;
        }
      }
    }
    return total;
  }

  function computeChangeDue(amountReceived: number | null, cashDue: number): number | null {
    if (amountReceived === null || amountReceived === undefined || String(amountReceived) === '') {
      return null;
    }
    const num = Number(amountReceived);
    if (isNaN(num)) return null;
    return num - cashDue;
  }

  // Deep watch for any direct v-model mutations on activeTicket fields
  watch(
    [tickets, activeTicketId, nextTicketNumber, askQtyOnAdd, showMargin, printFormat, defaultPriceTier],
    () => {
      persistState();
    },
    { deep: true }
  );

  return {
    tickets,
    activeTicketId,
    activeTicket,
    activeTicketIndex,
    nextTicketNumber,
    askQtyOnAdd,
    showMargin,
    printFormat,
    defaultPriceTier,
    initialized,
    ensureInitialized,
    createTicket,
    switchTicket,
    switchTicketByIndex,
    nextTicket,
    prevTicket,
    closeTicket,
    addOrIncrementItem,
    updateItem,
    removeItem,
    applyGlobalPriceTier,
    applyLinePriceTier,
    toggleAskQtyOnAdd,
    toggleShowMargin,
    setPrintFormat,
    getTicketTotal,
    getTicketUnits,
    getTicketLabel,
    getLineMargin,
    getTicketMargin,
    getOtherTabsQuantity,
    computeChangeDue,
  };
});
