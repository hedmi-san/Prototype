<script setup lang="ts">
import { ref, watch } from 'vue';
import { useCategoryStore } from '../../stores/category.store';
import { useProductStore } from '../../stores/product.store';
import { productService } from '../../services/catalog.service';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';

interface Props {
  modelValue: boolean;
  productIds: number[];
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'success'): void;
}>();

const categoryStore = useCategoryStore();
const productStore = useProductStore();

const selectedCategoryId = ref<string>('');
const saving = ref(false);
const errorMessage = ref('');

watch(
  () => props.modelValue,
  async (open) => {
    if (open) {
      errorMessage.value = '';
      selectedCategoryId.value = '';
      await categoryStore.fetchCategories();
    }
  }
);

async function handleSubmit() {
  if (!props.productIds.length) return;
  saving.value = true;
  errorMessage.value = '';
  try {
    const targetCategoryId = selectedCategoryId.value ? Number(selectedCategoryId.value) : null;
    await productService.bulkAssignCategory(props.productIds, targetCategoryId);
    await Promise.all([
      categoryStore.fetchCategories(true),
      productStore.fetchProducts(true),
    ]);
    emit('update:modelValue', false);
    emit('success');
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || 'Impossible de classer les produits sélectionnés.';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppModal
    :model-value="modelValue"
    title="Classer les produits par catégorie"
    max-width="460px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-if="errorMessage" class="error-banner">
      {{ errorMessage }}
    </div>

    <div class="bulk-form">
      <p class="bulk-intro">
        Attribuer une catégorie aux
        <strong>{{ productIds.length }} {{ productIds.length > 1 ? 'produits sélectionnés' : 'produit sélectionné' }}</strong> :
      </p>

      <div class="field-group">
        <label class="field-label" for="bulk-category-select">Catégorie cible</label>
        <select id="bulk-category-select" v-model="selectedCategoryId" class="category-select">
          <option value="">Aucune — Retirer la catégorie (Non catégorisé)</option>
          <option v-for="cat in categoryStore.categories" :key="cat.id" :value="String(cat.id)">
            {{ cat.name }} ({{ cat.productCount }})
          </option>
        </select>
        <span v-if="!categoryStore.categories.length" class="field-hint">
          Aucune catégorie n'existe encore. Créez-en une depuis le bouton « Catégories ».
        </span>
      </div>
    </div>

    <template #footer>
      <AppButton variant="secondary" :disabled="saving" @click="emit('update:modelValue', false)">
        Annuler
      </AppButton>
      <AppButton variant="primary" :loading="saving" @click="handleSubmit">
        Appliquer le classement
      </AppButton>
    </template>
  </AppModal>
</template>

<style scoped>
.error-banner {
  padding: 10px 12px;
  border-radius: 6px;
  background-color: var(--color-danger-bg, #fee2e2);
  color: var(--color-danger, #dc2626);
  border: 1px solid var(--color-danger-border, #fca5a5);
  font-size: 13px;
  margin-bottom: 12px;
}

.bulk-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.bulk-intro {
  margin: 0;
  font-size: 14px;
  color: var(--color-text-primary);
  line-height: 1.5;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-primary);
}

.category-select {
  width: 100%;
  height: 38px;
  padding: 8px 12px;
  font-size: 13px;
  color: var(--color-text-primary);
  background-color: var(--color-bg, #ffffff);
  border: 1px solid var(--color-border, #cbd5e1);
  border-radius: var(--radius-sm, 6px);
  outline: none;
  cursor: pointer;
}

.category-select:focus {
  border-color: var(--color-primary, #2563eb);
  box-shadow: 0 0 0 1px var(--color-primary, #2563eb);
}

.field-hint {
  font-size: 12px;
  color: var(--color-text-secondary, #64748b);
}
</style>
