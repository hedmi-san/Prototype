<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';

interface Props {
  modelValue: string; // 'YYYY-MM-DDTHH:mm'
  disabled?: boolean;
  helperText?: string;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  disabled: false,
  helperText: 'jj/mm/aaaa hh:mm',
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
  (e: 'validity', isValid: boolean): void;
}>();

const MONTH_NAMES = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
];

const WEEKDAYS = ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'];

const containerRef = ref<HTMLElement | null>(null);
const popoverRef = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const isFocused = ref(false);
const displayText = ref('');
const hasError = ref(false);

const viewYear = ref(new Date().getFullYear());
const viewMonth = ref(new Date().getMonth());
const selectedYear = ref(new Date().getFullYear());
const selectedMonth = ref(new Date().getMonth());
const selectedDay = ref(new Date().getDate());
const selectedHour = ref(new Date().getHours());
const selectedMinute = ref(new Date().getMinutes());

const popoverStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' });

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseIsoLocal(iso: string): { year: number; month: number; day: number; hour: number; minute: number } | null {
  if (!iso) return null;
  const match = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  const d = new Date(year, month, day, hour, minute);
  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month ||
    d.getDate() !== day ||
    hour < 0 || hour > 23 ||
    minute < 0 || minute > 59
  ) {
    return null;
  }
  return { year, month, day, hour, minute };
}

function formatFrenchDisplay(y: number, m: number, d: number, h: number, min: number): string {
  return `${pad2(d)}/${pad2(m + 1)}/${y} ${pad2(h)}:${pad2(min)}`;
}

function formatIsoLocal(y: number, m: number, d: number, h: number, min: number): string {
  return `${y}-${pad2(m + 1)}-${pad2(d)}T${pad2(h)}:${pad2(min)}`;
}

function syncFromModel(val: string) {
  const parsed = parseIsoLocal(val);
  if (parsed) {
    selectedYear.value = parsed.year;
    selectedMonth.value = parsed.month;
    selectedDay.value = parsed.day;
    selectedHour.value = parsed.hour;
    selectedMinute.value = parsed.minute;
    viewYear.value = parsed.year;
    viewMonth.value = parsed.month;
    displayText.value = formatFrenchDisplay(
      parsed.year,
      parsed.month,
      parsed.day,
      parsed.hour,
      parsed.minute
    );
    hasError.value = false;
    emit('validity', true);
  } else if (!val) {
    displayText.value = '';
    hasError.value = false;
    emit('validity', true);
  }
}

watch(
  () => props.modelValue,
  (val) => {
    if (!isFocused.value) {
      syncFromModel(val);
    }
  },
  { immediate: true }
);

function parseFrenchInput(raw: string): { year: number; month: number; day: number; hour: number; minute: number } | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]) - 1;
  const year = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  if (year < 1900 || year > 2100 || month < 0 || month > 11 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  const test = new Date(year, month, day, hour, minute);
  if (test.getFullYear() !== year || test.getMonth() !== month || test.getDate() !== day) {
    return null;
  }
  return { year, month, day, hour, minute };
}

function onTextInput() {
  const trimmed = displayText.value.trim();
  if (!trimmed) {
    hasError.value = false;
    emit('validity', true);
    emit('update:modelValue', '');
    return;
  }
  const parsed = parseFrenchInput(trimmed);
  if (parsed) {
    hasError.value = false;
    emit('validity', true);
    selectedYear.value = parsed.year;
    selectedMonth.value = parsed.month;
    selectedDay.value = parsed.day;
    selectedHour.value = parsed.hour;
    selectedMinute.value = parsed.minute;
    viewYear.value = parsed.year;
    viewMonth.value = parsed.month;
    emit('update:modelValue', formatIsoLocal(parsed.year, parsed.month, parsed.day, parsed.hour, parsed.minute));
  } else {
    hasError.value = true;
    emit('validity', false);
  }
}

function onBlur() {
  isFocused.value = false;
  const trimmed = displayText.value.trim();
  if (!trimmed) return;
  const parsed = parseFrenchInput(trimmed);
  if (parsed) {
    displayText.value = formatFrenchDisplay(parsed.year, parsed.month, parsed.day, parsed.hour, parsed.minute);
    hasError.value = false;
    emit('validity', true);
  }
}

function updatePopoverPosition() {
  if (!containerRef.value) return;
  const rect = containerRef.value.getBoundingClientRect();
  const popoverWidth = 288;
  const popoverHeight = 340;
  const spaceBelow = window.innerHeight - rect.bottom;
  const showAbove = spaceBelow < popoverHeight && rect.top > popoverHeight;
  const top = showAbove ? Math.max(8, rect.top - popoverHeight - 6) : rect.bottom + 6;
  const left = Math.max(8, Math.min(rect.right - popoverWidth, window.innerWidth - popoverWidth - 8));
  popoverStyle.value = { top: `${top}px`, left: `${left}px` };
}

function toggleCalendar() {
  if (props.disabled) return;
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    viewYear.value = selectedYear.value;
    viewMonth.value = selectedMonth.value;
    nextTick(updatePopoverPosition);
  }
}

function prevMonth() {
  if (viewMonth.value === 0) {
    viewMonth.value = 11;
    viewYear.value -= 1;
  } else {
    viewMonth.value -= 1;
  }
}

function nextMonth() {
  if (viewMonth.value === 11) {
    viewMonth.value = 0;
    viewYear.value += 1;
  } else {
    viewMonth.value += 1;
  }
}

const calendarDays = computed(() => {
  const firstDayOfMonth = new Date(viewYear.value, viewMonth.value, 1);
  const startWeekday = (firstDayOfMonth.getDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(viewYear.value, viewMonth.value + 1, 0).getDate();
  const daysInPrevMonth = new Date(viewYear.value, viewMonth.value, 0).getDate();

  const cells: { day: number; monthOffset: -1 | 0 | 1; year: number; month: number }[] = [];

  for (let i = startWeekday - 1; i >= 0; i--) {
    const prevMonthIdx = viewMonth.value === 0 ? 11 : viewMonth.value - 1;
    const prevYear = viewMonth.value === 0 ? viewYear.value - 1 : viewYear.value;
    cells.push({ day: daysInPrevMonth - i, monthOffset: -1, year: prevYear, month: prevMonthIdx });
  }

  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ day: d, monthOffset: 0, year: viewYear.value, month: viewMonth.value });
  }

  const remaining = 42 - cells.length;
  for (let d = 1; d <= remaining; d++) {
    const nextMonthIdx = viewMonth.value === 11 ? 0 : viewMonth.value + 1;
    const nextYear = viewMonth.value === 11 ? viewYear.value + 1 : viewYear.value;
    cells.push({ day: d, monthOffset: 1, year: nextYear, month: nextMonthIdx });
  }

  return cells;
});

function isSelectedCell(cell: { day: number; year: number; month: number }): boolean {
  return (
    cell.year === selectedYear.value &&
    cell.month === selectedMonth.value &&
    cell.day === selectedDay.value
  );
}

function isTodayCell(cell: { day: number; year: number; month: number }): boolean {
  const now = new Date();
  return (
    cell.year === now.getFullYear() &&
    cell.month === now.getMonth() &&
    cell.day === now.getDate()
  );
}

function applySelection(y: number, m: number, d: number, h: number, min: number) {
  selectedYear.value = y;
  selectedMonth.value = m;
  selectedDay.value = d;
  selectedHour.value = Math.max(0, Math.min(23, Number(h) || 0));
  selectedMinute.value = Math.max(0, Math.min(59, Number(min) || 0));
  viewYear.value = y;
  viewMonth.value = m;
  displayText.value = formatFrenchDisplay(y, m, d, selectedHour.value, selectedMinute.value);
  hasError.value = false;
  emit('validity', true);
  emit('update:modelValue', formatIsoLocal(y, m, d, selectedHour.value, selectedMinute.value));
}

function selectDay(cell: { day: number; year: number; month: number }) {
  applySelection(cell.year, cell.month, cell.day, selectedHour.value, selectedMinute.value);
}

function onTimeChange() {
  applySelection(
    selectedYear.value,
    selectedMonth.value,
    selectedDay.value,
    selectedHour.value,
    selectedMinute.value
  );
}

function setNow() {
  const now = new Date();
  applySelection(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
  isOpen.value = false;
}

function handleOutsideClick(event: MouseEvent) {
  const target = event.target as Node;
  if (
    containerRef.value &&
    !containerRef.value.contains(target) &&
    (!popoverRef.value || !popoverRef.value.contains(target))
  ) {
    isOpen.value = false;
  }
}

function handleWindowEvent() {
  if (isOpen.value) {
    updatePopoverPosition();
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && isOpen.value) {
    isOpen.value = false;
  }
}

onMounted(() => {
  document.addEventListener('click', handleOutsideClick);
  document.addEventListener('keydown', handleKeydown);
  window.addEventListener('scroll', handleWindowEvent, true);
  window.addEventListener('resize', handleWindowEvent);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', handleOutsideClick);
  document.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('scroll', handleWindowEvent, true);
  window.removeEventListener('resize', handleWindowEvent);
});
</script>

<template>
  <div ref="containerRef" class="dt-field">
    <div :class="['dt-input-wrap', { 'is-error': hasError, 'is-open': isOpen, 'is-disabled': disabled }]">
      <input
        v-model="displayText"
        type="text"
        inputmode="numeric"
        placeholder="jj/mm/aaaa hh:mm"
        :disabled="disabled"
        class="dt-input"
        autocomplete="off"
        @focus="isFocused = true"
        @blur="onBlur"
        @input="onTextInput"
      />
      <button
        type="button"
        class="dt-cal-btn"
        :disabled="disabled"
        title="Choisir la date et l'heure"
        aria-label="Ouvrir le calendrier"
        @click.stop="toggleCalendar"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      </button>
    </div>
    <span v-if="hasError" class="dt-error">Format attendu : jj/mm/aaaa hh:mm (ex. 02/01/2027 10:29)</span>
    <span v-else-if="helperText" class="dt-helper">{{ helperText }}</span>

    <Teleport to="body">
      <div
        v-if="isOpen"
        ref="popoverRef"
        class="dt-popover"
        :style="popoverStyle"
        @click.stop
      >
        <div class="dt-pop-header">
          <button type="button" class="dt-nav-btn" aria-label="Mois précédent" @click="prevMonth">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <span class="dt-pop-month">{{ MONTH_NAMES[viewMonth] }} {{ viewYear }}</span>
          <button type="button" class="dt-nav-btn" aria-label="Mois suivant" @click="nextMonth">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>

        <div class="dt-weekdays">
          <span v-for="wd in WEEKDAYS" :key="wd" class="dt-weekday">{{ wd }}</span>
        </div>

        <div class="dt-days-grid">
          <button
            v-for="(cell, idx) in calendarDays"
            :key="idx"
            type="button"
            :class="[
              'dt-day-cell',
              {
                'is-other-month': cell.monthOffset !== 0,
                'is-today': isTodayCell(cell),
                'is-selected': isSelectedCell(cell),
              },
            ]"
            @click="selectDay(cell)"
          >
            {{ cell.day }}
          </button>
        </div>

        <div class="dt-time-row">
          <span class="dt-time-label">Heure (24h)</span>
          <div class="dt-time-inputs">
            <input
              v-model.number="selectedHour"
              type="number"
              min="0"
              max="23"
              class="dt-time-num"
              aria-label="Heures"
              @change="onTimeChange"
            />
            <span class="dt-time-sep">:</span>
            <input
              v-model.number="selectedMinute"
              type="number"
              min="0"
              max="59"
              class="dt-time-num"
              aria-label="Minutes"
              @change="onTimeChange"
            />
          </div>
        </div>

        <div class="dt-pop-footer">
          <button type="button" class="dt-footer-link" @click="setNow">Maintenant</button>
          <button type="button" class="dt-footer-done" @click="isOpen = false">OK</button>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.dt-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
}

.dt-input-wrap {
  display: flex;
  align-items: center;
  height: 38px;
  background: #ffffff;
  border: 1px solid #d4d4d4;
  border-radius: 8px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.dt-input-wrap:focus-within,
.dt-input-wrap.is-open {
  border-color: #171717;
  box-shadow: 0 0 0 1px #171717;
}

.dt-input-wrap.is-error {
  border-color: #dc2626;
}

.dt-input-wrap.is-error:focus-within {
  box-shadow: 0 0 0 1px #dc2626;
}

.dt-input-wrap.is-disabled {
  background: #f5f5f5;
  opacity: 0.7;
}

.dt-input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  padding: 0 10px 0 12px;
  font-family: var(--font-sans);
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: #171717;
  outline: none;
}

.dt-cal-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  margin-right: 2px;
  background: transparent;
  border: none;
  border-radius: 6px;
  color: #737373;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.dt-cal-btn:hover:not(:disabled) {
  background: #f3f4f6;
  color: #171717;
}

.dt-helper {
  font-size: 11.5px;
  color: #6b7280;
  line-height: 1.3;
}

.dt-error {
  font-size: 11.5px;
  color: #dc2626;
  line-height: 1.3;
}
</style>

<style>
.dt-popover {
  position: fixed;
  z-index: 99999;
  width: 288px;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  box-shadow: 0 14px 32px rgba(0, 0, 0, 0.14), 0 4px 10px rgba(0, 0, 0, 0.06);
  padding: 12px;
  font-family: var(--font-sans);
}

.dt-pop-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.dt-pop-month {
  font-size: 13.5px;
  font-weight: 600;
  color: #111827;
}

.dt-nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  border-radius: 6px;
  color: #374151;
  cursor: pointer;
}

.dt-nav-btn:hover {
  background: #f3f4f6;
}

.dt-weekdays {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  margin-bottom: 4px;
}

.dt-weekday {
  text-align: center;
  font-size: 11px;
  font-weight: 500;
  color: #6b7280;
  padding: 4px 0;
}

.dt-days-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}

.dt-day-cell {
  height: 32px;
  border: none;
  background: transparent;
  border-radius: 6px;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: #111827;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.dt-day-cell:hover {
  background: #f3f4f6;
}

.dt-day-cell.is-other-month {
  color: #9ca3af;
}

.dt-day-cell.is-today:not(.is-selected) {
  background: #f3f4f6;
  font-weight: 600;
}

.dt-day-cell.is-selected {
  background: #171717;
  color: #ffffff;
  font-weight: 600;
}

.dt-time-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid #f3f4f6;
}

.dt-time-label {
  font-size: 12px;
  font-weight: 500;
  color: #4b5563;
}

.dt-time-inputs {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.dt-time-num {
  width: 48px;
  height: 30px;
  border: 1px solid #d4d4d4;
  border-radius: 6px;
  text-align: center;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: #111827;
  outline: none;
}

.dt-time-num:focus {
  border-color: #171717;
}

.dt-time-sep {
  font-weight: 600;
  color: #6b7280;
}

.dt-pop-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid #f3f4f6;
}

.dt-footer-link {
  background: none;
  border: none;
  font-size: 12px;
  font-weight: 500;
  color: #2563eb;
  cursor: pointer;
  padding: 4px 6px;
  border-radius: 5px;
}

.dt-footer-link:hover {
  background: #eff6ff;
}

.dt-footer-done {
  background: #171717;
  color: #ffffff;
  border: none;
  font-size: 12px;
  font-weight: 500;
  padding: 5px 14px;
  border-radius: 6px;
  cursor: pointer;
}

.dt-footer-done:hover {
  background: #262626;
}
</style>
