<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import type { Client } from '../../types';
import type { PosTicket } from '../../stores/pos.store';
import { formatCurrency } from '../../utils/formatters';

interface Props {
  tickets: PosTicket[];
  activeTicketId: string;
  clients: Client[];
  getTicketTotal: (ticket: PosTicket) => number;
  getTicketLabel: (ticket: PosTicket, clients: Client[]) => string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'create'): void;
  (e: 'select', id: string): void;
  (e: 'close', id: string): void;
  (e: 'prev'): void;
  (e: 'next'): void;
}>();

const stripRef = ref<HTMLElement | null>(null);
const switcherWrapRef = ref<HTMLElement | null>(null);
const switcherSearchRef = ref<HTMLInputElement | null>(null);

const isSwitcherOpen = ref(false);
const switcherQuery = ref('');
const switcherHighlightIdx = ref(0);

const filteredTickets = computed(() => {
  const q = switcherQuery.value.trim().toLowerCase();
  if (!q) return props.tickets;
  return props.tickets.filter((tk) => {
    const numStr = `#${tk.ticketNumber}`;
    const label = props.getTicketLabel(tk, props.clients).toLowerCase();
    const totalStr = String(Math.round(props.getTicketTotal(tk)));
    return (
      numStr.includes(q) ||
      String(tk.ticketNumber).includes(q) ||
      label.includes(q) ||
      totalStr.includes(q)
    );
  });
});

watch(
  () => props.activeTicketId,
  () => {
    nextTick(() => {
      scrollActiveTabIntoView();
    });
  }
);

watch(switcherQuery, () => {
  switcherHighlightIdx.value = 0;
});

function scrollActiveTabIntoView() {
  if (!stripRef.value) return;
  const activeEl = stripRef.value.querySelector('.ticket-tab.is-active') as HTMLElement | null;
  if (activeEl) {
    activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }
}

function handleStripWheel(event: WheelEvent) {
  if (!stripRef.value) return;
  if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
    stripRef.value.scrollLeft += event.deltaY;
  }
}

function scrollStripBy(delta: number) {
  if (!stripRef.value) return;
  stripRef.value.scrollBy({ left: delta, behavior: 'smooth' });
}

function openSwitcher() {
  isSwitcherOpen.value = true;
  switcherQuery.value = '';
  const activeIdx = props.tickets.findIndex((t) => t.id === props.activeTicketId);
  switcherHighlightIdx.value = activeIdx >= 0 ? activeIdx : 0;
  nextTick(() => {
    switcherSearchRef.value?.focus();
    switcherSearchRef.value?.select();
  });
}

function closeSwitcher() {
  isSwitcherOpen.value = false;
  switcherQuery.value = '';
}

function toggleSwitcher() {
  if (isSwitcherOpen.value) {
    closeSwitcher();
  } else {
    openSwitcher();
  }
}

function selectFromSwitcher(id: string) {
  emit('select', id);
  closeSwitcher();
}

function handleSwitcherKeyDown(event: KeyboardEvent) {
  const len = filteredTickets.value.length;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeSwitcher();
    return;
  }
  if (!len) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    switcherHighlightIdx.value = (switcherHighlightIdx.value + 1) % len;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    switcherHighlightIdx.value = (switcherHighlightIdx.value - 1 + len) % len;
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const chosen = filteredTickets.value[switcherHighlightIdx.value];
    if (chosen) selectFromSwitcher(chosen.id);
  }
}

function handleDocClick(event: MouseEvent) {
  if (!isSwitcherOpen.value) return;
  const target = event.target as Node;
  if (switcherWrapRef.value && !switcherWrapRef.value.contains(target)) {
    closeSwitcher();
  }
}

onMounted(() => {
  document.addEventListener('mousedown', handleDocClick);
});

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', handleDocClick);
});

defineExpose({
  openSwitcher,
  closeSwitcher,
  toggleSwitcher,
});
</script>

<template>
  <div class="pos-ticket-bar">
    <!-- Left Pinned: New Ticket + Back link -->
    <div class="bar-left-controls">
      <router-link to="/sales" class="back-sales-btn" title="Retour à l'historique des ventes">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
          <polyline points="15 18 9 12 15 6" />
        </svg>
        <span class="back-label">Ventes</span>
      </router-link>

      <button
        type="button"
        class="new-ticket-btn"
        title="Nouveau ticket client (F11 ou Alt+N)"
        @click="emit('create')"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
        <span>Nouveau</span>
        <kbd class="kbd-hint">F11</kbd>
      </button>
    </div>

    <!-- Center: Prev arrow + Scrollable Tab Strip + Next arrow -->
    <div class="bar-tabs-zone">
      <button
        type="button"
        class="strip-nav-btn"
        title="Ticket précédent (Alt+←)"
        :disabled="tickets.length <= 1"
        @click="emit('prev'); scrollStripBy(-180)"
      >
        &#9664;
      </button>

      <div ref="stripRef" class="tabs-scroll-strip" @wheel.prevent="handleStripWheel">
        <div
          v-for="(tk, idx) in tickets"
          :key="tk.id"
          role="tab"
          :aria-selected="tk.id === activeTicketId"
          :class="[
            'ticket-tab',
            {
              'is-active': tk.id === activeTicketId,
              'has-items': tk.lineItems.length > 0,
            },
          ]"
          :title="`#${tk.ticketNumber} ${getTicketLabel(tk, clients)} — ${tk.lineItems.length} article(s) — ${formatCurrency(getTicketTotal(tk))}${idx < 9 ? ` (Alt+${idx + 1})` : ''}`"
          @click="emit('select', tk.id)"
        >
          <span class="tab-num">#{{ tk.ticketNumber }}</span>
          <span class="tab-label">{{ getTicketLabel(tk, clients) }}</span>
          <span v-if="tk.lineItems.length > 0" class="tab-count">{{ tk.lineItems.length }}</span>
          <span class="tab-total font-mono">{{ formatCurrency(getTicketTotal(tk)) }}</span>
          <button
            type="button"
            class="tab-close-btn"
            title="Fermer ce ticket"
            @click.stop="emit('close', tk.id)"
          >
            &times;
          </button>
        </div>
      </div>

      <button
        type="button"
        class="strip-nav-btn"
        title="Ticket suivant (Alt+→)"
        :disabled="tickets.length <= 1"
        @click="emit('next'); scrollStripBy(180)"
      >
        &#9654;
      </button>
    </div>

    <!-- Right Pinned: Open Tickets Switcher (F9) -->
    <div ref="switcherWrapRef" class="bar-right-controls">
      <button
        type="button"
        class="switcher-trigger-btn"
        :class="{ 'is-open': isSwitcherOpen }"
        title="Afficher / rechercher tous les tickets ouverts (F9 ou Alt+T)"
        @click="toggleSwitcher"
      >
        <span class="switcher-dot" />
        <span class="switcher-count">{{ tickets.length }} {{ tickets.length > 1 ? 'ouverts' : 'ouvert' }}</span>
        <kbd class="kbd-hint">F9</kbd>
      </button>

      <div v-if="isSwitcherOpen" class="switcher-popover">
        <div class="switcher-header">
          <input
            ref="switcherSearchRef"
            v-model="switcherQuery"
            type="text"
            class="switcher-search-input"
            placeholder="Filtrer par #, client ou montant..."
            autocomplete="off"
            @keydown="handleSwitcherKeyDown"
          />
        </div>

        <div class="switcher-list">
          <div v-if="filteredTickets.length === 0" class="switcher-empty">
            Aucun ticket correspondant
          </div>
          <div
            v-for="(tk, idx) in filteredTickets"
            :key="tk.id"
            :class="[
              'switcher-row',
              {
                'is-active': tk.id === activeTicketId,
                'is-highlighted': idx === switcherHighlightIdx,
              },
            ]"
            @mouseenter="switcherHighlightIdx = idx"
            @click="selectFromSwitcher(tk.id)"
          >
            <div class="switcher-row-left">
              <span class="switcher-num">#{{ tk.ticketNumber }}</span>
              <span class="switcher-client">{{ getTicketLabel(tk, clients) }}</span>
              <span class="switcher-items">{{ tk.lineItems.length }} art.</span>
            </div>
            <div class="switcher-row-right">
              <span class="switcher-total font-mono">{{ formatCurrency(getTicketTotal(tk)) }}</span>
              <button
                type="button"
                class="switcher-close"
                title="Fermer ce ticket"
                @click.stop="emit('close', tk.id)"
              >
                &times;
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pos-ticket-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 44px;
  padding: 4px 8px;
  background-color: var(--color-bg);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
  flex-shrink: 0;
  position: relative;
  z-index: 30;
}

.bar-left-controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.back-sales-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border);
  background-color: var(--color-bg-subtle);
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
  transition: background-color var(--transition-fast);
}

.back-sales-btn:hover {
  background-color: var(--color-surface);
}

.new-ticket-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 11px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-primary);
  background-color: var(--color-primary);
  color: var(--color-text-inverse);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--transition-fast);
}

.new-ticket-btn:hover {
  background-color: var(--color-primary-hover);
}

.new-ticket-btn .kbd-hint {
  background: rgba(255, 255, 255, 0.18);
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.25);
}

.kbd-hint {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  padding: 1px 4px;
  border-radius: 4px;
  border: 1px solid var(--color-border-dark);
  background: var(--color-bg-subtle);
  color: var(--color-text-secondary);
  line-height: 1.1;
}

.bar-tabs-zone {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
}

.strip-nav-btn {
  width: 24px;
  height: 30px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  border: 1px solid var(--color-border);
  background: var(--color-bg-subtle);
  color: var(--color-text-secondary);
  font-size: 10px;
  cursor: pointer;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}

.strip-nav-btn:hover:not(:disabled) {
  background: var(--color-surface);
  color: var(--color-text-primary);
}

.strip-nav-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.tabs-scroll-strip {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  overflow-x: auto;
  scrollbar-width: none;
  padding: 1px 0;
}

.tabs-scroll-strip::-webkit-scrollbar {
  display: none;
}

.ticket-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 7px 0 9px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border);
  background-color: var(--color-bg-subtle);
  color: var(--color-text-primary);
  font-size: 12px;
  cursor: pointer;
  flex-shrink: 0;
  max-width: 225px;
  user-select: none;
  transition: background-color var(--transition-fast), border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.ticket-tab:hover {
  background-color: var(--color-surface);
  border-color: var(--color-border-dark);
}

.ticket-tab.is-active {
  background-color: var(--color-primary);
  border-color: var(--color-primary);
  color: var(--color-text-inverse);
  box-shadow: var(--shadow-sm);
}

.tab-num {
  font-family: var(--font-mono);
  font-weight: 700;
  font-size: 11.5px;
  flex-shrink: 0;
}

.tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 82px;
  font-weight: 500;
}

.tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 700;
  background-color: var(--color-surface-hover);
  color: var(--color-text-primary);
  flex-shrink: 0;
}

.ticket-tab.is-active .tab-count {
  background-color: rgba(255, 255, 255, 0.22);
  color: #ffffff;
}

.tab-total {
  font-size: 11.5px;
  font-weight: 700;
  white-space: nowrap;
  color: var(--color-success);
  flex-shrink: 0;
}

.ticket-tab.is-active .tab-total {
  color: #86efac;
}

.tab-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 4px;
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
}

.tab-close-btn:hover {
  background-color: rgba(204, 41, 41, 0.14);
  color: var(--color-danger);
}

.ticket-tab.is-active .tab-close-btn {
  color: rgba(255, 255, 255, 0.72);
}

.ticket-tab.is-active .tab-close-btn:hover {
  background-color: rgba(255, 255, 255, 0.2);
  color: #ffffff;
}

.bar-right-controls {
  position: relative;
  flex-shrink: 0;
}

.switcher-trigger-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border-dark);
  background-color: var(--color-bg-subtle);
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--transition-fast);
}

.switcher-trigger-btn:hover,
.switcher-trigger-btn.is-open {
  background-color: var(--color-surface);
}

.switcher-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: var(--color-success);
}

.switcher-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  width: 370px;
  max-width: 90vw;
  background-color: var(--color-bg);
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-xl);
  overflow: hidden;
  z-index: 60;
}

.switcher-header {
  padding: 8px;
  border-bottom: 1px solid var(--color-border);
  background-color: var(--color-bg-subtle);
}

.switcher-search-input {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--color-border-dark);
  border-radius: 6px;
  font-size: 12.5px;
  background-color: var(--color-bg);
  color: var(--color-text-primary);
  outline: none;
}

.switcher-search-input:focus {
  border-color: var(--color-primary);
}

.switcher-list {
  max-height: 360px;
  overflow-y: auto;
  padding: 4px;
}

.switcher-empty {
  padding: 16px;
  text-align: center;
  font-size: 12.5px;
  color: var(--color-text-secondary);
}

.switcher-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 12.5px;
}

.switcher-row.is-highlighted {
  background-color: var(--color-surface);
}

.switcher-row.is-active {
  background-color: var(--color-primary);
  color: var(--color-text-inverse);
}

.switcher-row-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.switcher-num {
  font-family: var(--font-mono);
  font-weight: 700;
  flex-shrink: 0;
}

.switcher-client {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.switcher-items {
  font-size: 11px;
  color: var(--color-text-secondary);
  flex-shrink: 0;
}

.switcher-row.is-active .switcher-items {
  color: rgba(255, 255, 255, 0.78);
}

.switcher-row-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.switcher-total {
  font-weight: 700;
  font-size: 12px;
}

.switcher-close {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.65;
  font-size: 15px;
  cursor: pointer;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.switcher-close:hover {
  opacity: 1;
  background-color: rgba(204, 41, 41, 0.16);
  color: var(--color-danger);
}

.switcher-row.is-active .switcher-close:hover {
  background-color: rgba(255, 255, 255, 0.22);
  color: #ffffff;
}

.font-mono {
  font-family: var(--font-mono);
}

@media (max-width: 900px) {
  .back-label {
    display: none;
  }
}
</style>
