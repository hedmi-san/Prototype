<script setup lang="ts">
import { computed } from 'vue';

interface Props {
  modelValue?: string | number | null;
  label?: string;
  type?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  error?: string;
  hint?: string;
  min?: number | string;
  max?: number | string;
  step?: number | string;
}

const props = withDefaults(defineProps<Props>(), {
  type: 'text',
  placeholder: '',
  disabled: false,
  required: false,
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: string | number): void;
}>();

const isNonNegativeNumber = computed(
  () =>
    props.type === 'number' &&
    props.min !== undefined &&
    props.min !== '' &&
    !Number.isNaN(Number(props.min)) &&
    Number(props.min) >= 0
);

function onKeydown(event: KeyboardEvent) {
  if (!isNonNegativeNumber.value || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (event.key === '-' || event.key === '+' || event.key === 'e' || event.key === 'E') {
    event.preventDefault();
  }
}

function onBeforeInput(event: Event) {
  if (!isNonNegativeNumber.value) return;
  const inputEvent = event as InputEvent;
  if (typeof inputEvent.data === 'string' && /[-+eE]/.test(inputEvent.data)) {
    event.preventDefault();
  }
}

function onPaste(event: ClipboardEvent) {
  if (!isNonNegativeNumber.value) return;
  const pasted = event.clipboardData?.getData('text') ?? '';
  if (/[-+eE]/.test(pasted)) {
    event.preventDefault();
  }
}

function onInput(event: Event) {
  const target = event.target as HTMLInputElement;
  emit('update:modelValue', props.type === 'number' ? (target.value === '' ? '' : Number(target.value)) : target.value);
}
</script>

<template>
  <div class="app-input-group">
    <label v-if="label" class="input-label">
      {{ label }}
      <span v-if="required" class="required-star">*</span>
    </label>
    <div class="input-wrapper">
      <input
        :type="type"
        :value="modelValue"
        :placeholder="placeholder"
        :disabled="disabled"
        :required="required"
        :min="min"
        :max="max"
        :step="step"
        :class="['app-input', { 'has-error': !!error }]"
        @keydown="onKeydown"
        @beforeinput="onBeforeInput"
        @paste="onPaste"
        @input="onInput"
      />
    </div>
    <span v-if="error" class="input-error">{{ error }}</span>
    <span v-else-if="hint" class="input-hint">{{ hint }}</span>
  </div>
</template>

<style scoped>
.app-input-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

.input-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-primary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.required-star {
  color: var(--color-danger);
  margin-left: 2px;
}

.input-wrapper {
  position: relative;
  display: flex;
  align-items: center;
}

.app-input {
  width: 100%;
  height: 38px;
  padding: 8px 12px;
  font-family: var(--font-sans);
  font-size: 13px;
  color: var(--color-text-primary);
  background-color: var(--color-bg);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  transition: all var(--transition-fast);
}

.app-input:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-primary);
}

.app-input:disabled {
  background-color: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: not-allowed;
}

.app-input.has-error {
  border-color: var(--color-danger);
}

.app-input.has-error:focus {
  box-shadow: 0 0 0 1px var(--color-danger);
}

.input-error {
  font-size: 11px;
  color: var(--color-danger);
}

.input-hint {
  font-size: 11px;
  color: var(--color-text-secondary);
}
</style>
