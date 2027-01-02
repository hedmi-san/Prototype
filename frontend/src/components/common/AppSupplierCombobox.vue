<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useSupplierStore } from '../../stores/supplier.store';
import { supplierService } from '../../services/supplier.service';
import type { Supplier } from '../../types';
import { formatCurrency } from '../../utils/formatters';

interface Props {
  modelValue?: number | null;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  maxResults?: number;
  autoSelectDefault?: boolean;
  excludeDefault?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: null,
  placeholder: 'Rechercher un fournisseur (nom, code, téléphone)...',
  disabled: false,
  required: false,
  maxResults: 15,
  autoSelectDefault: false,
  excludeDefault: false,
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: number | null): void;
  (e: 'select', supplier: Supplier | null): void;
}>();

const supplierStore = useSupplierStore();

const comboboxRef = ref<HTMLElement | null>(null);
const dropdownRef = ref<HTMLElement | null>(null);
const inputRef = ref<HTMLInputElement | null>(null);
const searchQuery = ref('');
const isOpen = ref(false);
const highlightedIndex = ref(-1);
const isFocused = ref(false);
const searchResults = ref<Supplier[]>([]);
const isSearchingRemote = ref(false);

const dropdownStyle = ref<{
  position: 'fixed';
  top: string;
  left: string;
  width: string;
  zIndex: number;
}>({
  position: 'fixed',
  top: '0px',
  left: '0px',
  width: '360px',
  zIndex: 99999,
});

let debounceTimer: any = null;
const defaultSupplier = ref<Supplier | null>(null);
const resolvedSupplier = ref<Supplier | null>(null);

onMounted(async () => {
  await loadInitialSuppliers();

  if (props.autoSelectDefault && !props.modelValue && defaultSupplier.value && !props.excludeDefault) {
    emit('update:modelValue', defaultSupplier.value.id);
    emit('select', defaultSupplier.value);
  }

  await syncSearchQueryFromModel();
  document.addEventListener('click', handleClickOutside);
  window.addEventListener('resize', handleWindowEvents);
  window.addEventListener('scroll', handleWindowEvents, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', handleClickOutside);
  window.removeEventListener('resize', handleWindowEvents);
  window.removeEventListener('scroll', handleWindowEvents, true);
});

async function loadInitialSuppliers() {
  try {
    const res = await supplierService.getSuppliers({
      limit: props.maxResults || 15,
      activeOnly: true,
      skipKpis: true,
    });
    searchResults.value = res.items;
    const foundDefault = res.items.find((s) => s.isDefault);
    if (foundDefault) {
      defaultSupplier.value = foundDefault;
    } else {
      try {
        const defRes = await supplierService.getSuppliers({ search: 'FRN-DIVERS', limit: 5, activeOnly: true, skipKpis: true });
        const match = defRes.items.find((s) => s.isDefault);
        if (match) defaultSupplier.value = match;
      } catch {
        // ignore
      }
    }
  } catch (err) {
    console.error('Failed to load initial suppliers', err);
  }
}

function formatSupplierDisplay(s: Supplier): string {
  if (s.isDefault) {
    return `${s.code} — ${s.name}`;
  }
  return `[${s.code}] ${s.name}`;
}

async function syncSearchQueryFromModel() {
  if (props.modelValue) {
    const found =
      (defaultSupplier.value?.id === props.modelValue ? defaultSupplier.value : null) ||
      searchResults.value.find((s) => s.id === props.modelValue) ||
      supplierStore.getSupplierById(props.modelValue) ||
      (resolvedSupplier.value?.id === props.modelValue ? resolvedSupplier.value : null);

    if (found) {
      resolvedSupplier.value = found;
      searchQuery.value = formatSupplierDisplay(found);
      return;
    }

    try {
      const detail = await supplierService.getSupplierById(props.modelValue);
      resolvedSupplier.value = detail;
      searchQuery.value = formatSupplierDisplay(detail);
    } catch (err) {
      console.error(`Failed to hydrate supplier #${props.modelValue}`, err);
      searchQuery.value = `Fournisseur #${props.modelValue}`;
    }
    return;
  }
  resolvedSupplier.value = null;
  searchQuery.value = '';
}

watch(
  () => props.modelValue,
  () => {
    if (!isFocused.value) {
      syncSearchQueryFromModel();
    }
  }
);

watch(isOpen, (open) => {
  if (open) {
    updateDropdownPosition();
  }
});

function updateDropdownPosition() {
  if (!comboboxRef.value) return;
  const rect = comboboxRef.value.getBoundingClientRect();
  const dropdownHeight = 320;
  const spaceBelow = window.innerHeight - rect.bottom;
  const showAbove = spaceBelow < 200 && rect.top > dropdownHeight;

  const top = showAbove ? Math.max(8, rect.top - dropdownHeight - 4) : rect.bottom + 4;
  const dropdownWidth = Math.max(rect.width, 360);
  const maxLeft = window.innerWidth - dropdownWidth - 12;
  const left = Math.max(8, Math.min(rect.left, maxLeft));

  dropdownStyle.value = {
    position: 'fixed',
    top: `${top}px`,
    left: `${left}px`,
    width: `${dropdownWidth}px`,
    zIndex: 99999,
  };
}

function handleWindowEvents() {
  if (isOpen.value) {
    updateDropdownPosition();
  }
}

const selectedSupplier = computed<Supplier | undefined>(() => {
  if (!props.modelValue) return undefined;
  return (
    (defaultSupplier.value?.id === props.modelValue ? defaultSupplier.value : undefined) ||
    searchResults.value.find((s) => s.id === props.modelValue) ||
    resolvedSupplier.value ||
    supplierStore.getSupplierById(props.modelValue)
  );
});

const displayedSuppliers = computed<Supplier[]>(() => {
  const list: Supplier[] = [];
  if (!props.excludeDefault && defaultSupplier.value) {
    list.push(defaultSupplier.value);
  }
  for (const s of searchResults.value) {
    if (s.isDefault && props.excludeDefault) continue;
    if (s.isDefault && !props.excludeDefault) continue;
    if (!list.some((existing) => existing.id === s.id)) {
      list.push(s);
    }
  }
  return list;
});

function handleInputFocus() {
  if (props.disabled) return;
  isFocused.value = true;
  isOpen.value = true;
  highlightedIndex.value = -1;
  updateDropdownPosition();
  if (inputRef.value && selectedSupplier.value) {
    inputRef.value.select();
  }
}

function handleInputChange() {
  isOpen.value = true;
  highlightedIndex.value = 0;
  updateDropdownPosition();

  const q = searchQuery.value.trim();
  if (!q && props.modelValue) {
    emit('update:modelValue', null);
    emit('select', null);
  }

  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(async () => {
    isSearchingRemote.value = true;
    try {
      const res = await supplierService.getSuppliers({
        search: q || undefined,
        limit: props.maxResults || 15,
        activeOnly: true,
        skipKpis: true,
      });
      searchResults.value = res.items;
      if (!defaultSupplier.value) {
        const found = res.items.find((s) => s.isDefault);
        if (found) defaultSupplier.value = found;
      }
    } catch (err) {
      console.error('Failed remote supplier search', err);
    } finally {
      isSearchingRemote.value = false;
    }
  }, 200);
}

function selectSupplier(s: Supplier) {
  resolvedSupplier.value = s;
  searchQuery.value = formatSupplierDisplay(s);
  isOpen.value = false;
  highlightedIndex.value = -1;
  emit('update:modelValue', s.id);
  emit('select', s);
}

function clearSelection(event?: Event) {
  if (event) event.stopPropagation();
  resolvedSupplier.value = null;
  searchQuery.value = '';
  isOpen.value = false;
  highlightedIndex.value = -1;
  emit('update:modelValue', null);
  emit('select', null);
  nextTick(() => inputRef.value?.focus());
}

function handleKeyDown(event: KeyboardEvent) {
  if (props.disabled) return;

  if (!isOpen.value) {
    if (['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
      isOpen.value = true;
      updateDropdownPosition();
      event.preventDefault();
    }
    return;
  }

  const listLength = displayedSuppliers.value.length;
  if (!listLength) {
    if (event.key === 'Escape') isOpen.value = false;
    return;
  }

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      highlightedIndex.value = (highlightedIndex.value + 1) % listLength;
      scrollToHighlighted();
      break;
    case 'ArrowUp':
      event.preventDefault();
      highlightedIndex.value = (highlightedIndex.value - 1 + listLength) % listLength;
      scrollToHighlighted();
      break;
    case 'Enter':
      event.preventDefault();
      if (highlightedIndex.value >= 0 && highlightedIndex.value < listLength) {
        selectSupplier(displayedSuppliers.value[highlightedIndex.value]);
      } else if (listLength > 0) {
        selectSupplier(displayedSuppliers.value[0]);
      }
      break;
    case 'Escape':
      event.preventDefault();
      isOpen.value = false;
      syncSearchQueryFromModel();
      break;
  }
}

function scrollToHighlighted() {
  nextTick(() => {
    const activeEl = dropdownRef.value?.querySelector('.combo-item.highlighted') as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  });
}

function handleClickOutside(event: MouseEvent) {
  const target = event.target as Node;
  if (
    comboboxRef.value &&
    !comboboxRef.value.contains(target) &&
    (!dropdownRef.value || !dropdownRef.value.contains(target))
  ) {
    isOpen.value = false;
    isFocused.value = false;
    syncSearchQueryFromModel();
  }
}
</script>

<template>
  <div ref="comboboxRef" class="supplier-combobox" :class="{ disabled }">
    <div class="input-wrapper">
      <svg class="search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
      </svg>
      <input
        ref="inputRef"
        v-model="searchQuery"
        type="text"
        :placeholder="placeholder"
        :disabled="disabled"
        :required="required"
        class="combo-input"
        autocomplete="off"
        @focus="handleInputFocus"
        @input="handleInputChange"
        @keydown="handleKeyDown"
      />
      <button
        v-if="modelValue && !disabled"
        type="button"
        class="clear-btn"
        title="Effacer la sélection"
        @click="clearSelection"
      >
        ×
      </button>
    </div>

    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="dropdownRef"
        class="combo-dropdown"
        :style="dropdownStyle"
      >
        <div v-if="isSearchingRemote" class="combo-status">
          Recherche en cours...
        </div>
        <div v-else-if="displayedSuppliers.length === 0" class="combo-status">
          Aucun fournisseur trouvé
        </div>
        <ul v-else class="combo-list">
          <li
            v-for="(sup, idx) in displayedSuppliers"
            :key="sup.id"
            :class="[
              'combo-item',
              {
                highlighted: idx === highlightedIndex,
                selected: sup.id === modelValue,
                'is-default-item': sup.isDefault,
              },
            ]"
            @mousedown.prevent="selectSupplier(sup)"
            @mouseenter="highlightedIndex = idx"
          >
            <div class="item-main">
              <span class="item-code font-mono">{{ sup.code }}</span>
              <span class="item-name">{{ sup.name }}</span>
              <span v-if="sup.isDefault" class="pinned-badge">Comptant uniquement</span>
            </div>
            <div class="item-meta">
              <span v-if="sup.phone" class="item-phone">{{ sup.phone }}</span>
              <span
                v-if="!sup.isDefault"
                :class="[
                  'item-balance font-mono',
                  sup.currentBalance > 0 ? 'debt' : sup.currentBalance < 0 ? 'advance' : 'settled',
                ]"
              >
                <template v-if="sup.currentBalance > 0">
                  Dette: {{ formatCurrency(sup.currentBalance) }}
                </template>
                <template v-else-if="sup.currentBalance < 0">
                  Avance: {{ formatCurrency(Math.abs(sup.currentBalance)) }}
                </template>
                <template v-else>
                  Soldé
                </template>
              </span>
            </div>
          </li>
        </ul>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.supplier-combobox {
  position: relative;
  width: 100%;
}

.input-wrapper {
  position: relative;
  display: flex;
  align-items: center;
}

.search-icon {
  position: absolute;
  left: 12px;
  color: #737373;
  pointer-events: none;
}

.combo-input {
  width: 100%;
  height: 40px;
  padding: 8px 40px 8px 36px;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  font-size: 13.5px;
  background: #ffffff;
  color: #171717;
  transition: border-color 0.15s, box-shadow 0.15s;
}

.combo-input:focus {
  outline: none;
  border-color: #171717;
  box-shadow: 0 0 0 1px #171717;
}

.combo-input:disabled {
  background: #f5f5f5;
  color: #737373;
  cursor: not-allowed;
}

.clear-btn {
  position: absolute;
  right: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  font-size: 16px;
  line-height: 1;
  color: #525252;
  cursor: pointer;
  transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.clear-btn:hover {
  background: #f3f4f6;
  border-color: #d1d5db;
  color: #171717;
}

.combo-dropdown {
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.12);
  max-height: 320px;
  overflow-y: auto;
}

.combo-status {
  padding: 14px;
  font-size: 13px;
  color: #737373;
  text-align: center;
}

.combo-list {
  list-style: none;
  margin: 0;
  padding: 4px;
}

.combo-item {
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.combo-item.is-default-item {
  border-bottom: 1px solid #e5e5e5;
  margin-bottom: 4px;
  padding-bottom: 10px;
}

.combo-item.highlighted {
  background: #f5f5f5;
}

.combo-item.selected {
  background: #eef2ff;
}

.item-main {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.item-code {
  font-size: 11.5px;
  font-weight: 600;
  color: #525252;
  background: #f3f3f3;
  padding: 1px 6px;
  border-radius: 4px;
}

.item-name {
  font-size: 13.5px;
  font-weight: 600;
  color: #171717;
}

.pinned-badge {
  margin-left: auto;
  font-size: 10.5px;
  font-weight: 600;
  background: #171717;
  color: #ffffff;
  padding: 2px 6px;
  border-radius: 4px;
}

.item-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11.5px;
  color: #737373;
}

.item-balance.debt {
  color: #b91c1c;
  font-weight: 600;
}

.item-balance.advance {
  color: #15803d;
  font-weight: 600;
}

.item-balance.settled {
  color: #737373;
}
</style>
