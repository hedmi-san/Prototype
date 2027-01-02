<script setup lang="ts">
interface Props {
  variant?: 'neutral' | 'success' | 'danger' | 'warning' | 'info';
  size?: 'sm' | 'md';
}

withDefaults(defineProps<Props>(), {
  variant: 'neutral',
  size: 'md',
});
</script>

<template>
  <span :class="['app-badge', `badge-${variant}`, `badge-${size}`]">
    <slot />
  </span>
</template>

<style scoped>
.app-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-weight: 500;
  border-radius: 999px;
  line-height: 1.2;
  white-space: nowrap;
}

.badge-sm {
  padding: 3px 9px;
  font-size: 11.5px;
}

.badge-md {
  padding: 4px 10px;
  font-size: 12px;
}

.badge-neutral {
  background-color: #f3f4f6;
  color: #374151;
}

.badge-success {
  background-color: var(--color-success-bg);
  color: var(--color-success);
}

.badge-danger {
  background-color: var(--color-danger-bg);
  color: var(--color-danger);
}

.badge-warning {
  background-color: var(--color-warning-bg);
  color: var(--color-warning);
}

.badge-info {
  background-color: var(--color-info-bg);
  color: var(--color-info);
}
</style>
