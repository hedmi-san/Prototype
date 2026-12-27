<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useAuthStore } from '../../stores/auth.store';
import { useCategoryStore } from '../../stores/category.store';
import { useProductStore } from '../../stores/product.store';
import { productService } from '../../services/catalog.service';
import type { Category, Product } from '../../types';
import AppModal from '../common/AppModal.vue';
import AppButton from '../common/AppButton.vue';
import AppBadge from '../common/AppBadge.vue';
import ConfirmDialog from '../common/ConfirmDialog.vue';

interface Props {
  modelValue: boolean;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'changed', payload?: { deletedCategoryId?: number }): void;
}>();

const authStore = useAuthStore();
const categoryStore = useCategoryStore();
const productStore = useProductStore();

const canManage = computed(() => authStore.isAdmin || authStore.isManager);

// Create form state
const newName = ref('');
const newDescription = ref('');
const creating = ref(false);
const errorMessage = ref('');
const successMessage = ref('');

// Inline edit state
const editingId = ref<number | null>(null);
const editName = ref('');
const editDescription = ref('');
const savingEdit = ref(false);

// Delete confirmation state
const showDeleteConfirm = ref(false);
const deletingCategory = ref<Category | null>(null);
const deleting = ref(false);
const deleteError = ref('');

// Category-centric Product Classification Mode
const activeClassifyCategory = ref<Category | null>(null);
const classifyLoadingProducts = ref(false);
const classifySearch = ref('');
const classifyFilter = ref<'all' | 'assigned' | 'uncategorized'>('all');
const initialAssignedIds = ref<Set<number>>(new Set());
const checkedProductIds = ref<Set<number>>(new Set());
const savingClassification = ref(false);

watch(
  () => props.modelValue,
  async (open) => {
    if (open) {
      resetMessages();
      editingId.value = null;
      activeClassifyCategory.value = null;
      await categoryStore.fetchCategories(true);
    }
  }
);

function resetMessages() {
  errorMessage.value = '';
  successMessage.value = '';
}

function closeModal() {
  emit('update:modelValue', false);
}

async function handleCreateCategory() {
  resetMessages();
  const trimmedName = newName.value.trim();
  if (!trimmedName) {
    errorMessage.value = 'Veuillez saisir un nom de catégorie.';
    return;
  }

  creating.value = true;
  try {
    const created = await categoryStore.createCategory({
      name: trimmedName,
      description: newDescription.value.trim(),
    });
    newName.value = '';
    newDescription.value = '';
    successMessage.value = `Catégorie "${created.name}" créée avec succès.`;
    emit('changed');
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || 'Impossible de créer la catégorie.';
  } finally {
    creating.value = false;
  }
}

function startEdit(cat: Category) {
  resetMessages();
  editingId.value = cat.id;
  editName.value = cat.name;
  editDescription.value = cat.description || '';
}

function cancelEdit() {
  editingId.value = null;
  editName.value = '';
  editDescription.value = '';
}

async function handleSaveEdit(catId: number) {
  resetMessages();
  const trimmedName = editName.value.trim();
  if (!trimmedName) {
    errorMessage.value = 'Le nom de la catégorie est obligatoire.';
    return;
  }

  savingEdit.value = true;
  try {
    const updated = await categoryStore.updateCategory(catId, {
      name: trimmedName,
      description: editDescription.value.trim(),
    });
    editingId.value = null;
    await productStore.fetchProducts(true);
    successMessage.value = `Catégorie "${updated.name}" mise à jour.`;
    emit('changed');
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || 'Impossible de modifier la catégorie.';
  } finally {
    savingEdit.value = false;
  }
}

function promptDelete(cat: Category) {
  resetMessages();
  deletingCategory.value = cat;
  deleteError.value = '';
  showDeleteConfirm.value = true;
}

const deleteConfirmMessage = computed(() => {
  if (!deletingCategory.value) return '';
  const { name, productCount } = deletingCategory.value;
  if (productCount > 0) {
    return `Êtes-vous sûr de vouloir supprimer la catégorie « ${name} » ? Les ${productCount} ${productCount > 1 ? 'produits associés deviendront' : 'produit associé deviendra'} « Non catégorisé » sans être supprimés.`;
  }
  return `Êtes-vous sûr de vouloir supprimer la catégorie « ${name} » ?`;
});

async function confirmDelete() {
  if (!deletingCategory.value) return;
  deleting.value = true;
  deleteError.value = '';
  const targetId = deletingCategory.value.id;
  const targetName = deletingCategory.value.name;
  try {
    await categoryStore.deleteCategory(targetId);
    await productStore.fetchProducts(true);
    showDeleteConfirm.value = false;
    deletingCategory.value = null;
    successMessage.value = `Catégorie "${targetName}" supprimée.`;
    emit('changed', { deletedCategoryId: targetId });
  } catch (err: any) {
    deleteError.value = err.response?.data?.message || 'Impossible de supprimer la catégorie.';
  } finally {
    deleting.value = false;
  }
}

// --- Category-Centric Product Classification ---
async function openClassifyPanel(cat: Category) {
  resetMessages();
  editingId.value = null;
  activeClassifyCategory.value = cat;
  classifySearch.value = '';
  classifyFilter.value = 'all';
  classifyLoadingProducts.value = true;
  try {
    await productStore.fetchProducts(true);
    const assigned = new Set<number>(
      productStore.products
        .filter((p) => p.categoryId === cat.id)
        .map((p) => p.id)
    );
    initialAssignedIds.value = new Set(assigned);
    checkedProductIds.value = new Set(assigned);
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || 'Impossible de charger les produits.';
  } finally {
    classifyLoadingProducts.value = false;
  }
}

function closeClassifyPanel() {
  resetMessages();
  activeClassifyCategory.value = null;
}

const filteredClassifyProducts = computed<Product[]>(() => {
  const catId = activeClassifyCategory.value?.id;
  const q = classifySearch.value.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

  return productStore.products.filter((p) => {
    if (classifyFilter.value === 'assigned' && !checkedProductIds.value.has(p.id)) {
      return false;
    }
    if (classifyFilter.value === 'uncategorized' && p.categoryId !== null && p.categoryId !== undefined) {
      return false;
    }
    if (tokens.length > 0) {
      const haystack = `${p.reference} ${p.name} ${p.brand || ''} ${p.categoryName || ''}`.toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    }
    return catId !== undefined;
  });
});

function toggleClassifyProduct(productId: number) {
  const next = new Set(checkedProductIds.value);
  if (next.has(productId)) {
    next.delete(productId);
  } else {
    next.add(productId);
  }
  checkedProductIds.value = next;
}

function selectAllFilteredProducts() {
  const next = new Set(checkedProductIds.value);
  filteredClassifyProducts.value.forEach((p) => next.add(p.id));
  checkedProductIds.value = next;
}

function deselectAllFilteredProducts() {
  const next = new Set(checkedProductIds.value);
  filteredClassifyProducts.value.forEach((p) => next.delete(p.id));
  checkedProductIds.value = next;
}

const classificationDiff = computed(() => {
  const toAdd: number[] = [];
  const toRemove: number[] = [];

  checkedProductIds.value.forEach((id) => {
    if (!initialAssignedIds.value.has(id)) {
      toAdd.push(id);
    }
  });

  initialAssignedIds.value.forEach((id) => {
    if (!checkedProductIds.value.has(id)) {
      toRemove.push(id);
    }
  });

  return { toAdd, toRemove };
});

const hasClassificationChanges = computed(
  () => classificationDiff.value.toAdd.length > 0 || classificationDiff.value.toRemove.length > 0
);

async function saveClassification() {
  if (!activeClassifyCategory.value) return;
  resetMessages();

  const { toAdd, toRemove } = classificationDiff.value;
  if (toAdd.length === 0 && toRemove.length === 0) {
    closeClassifyPanel();
    return;
  }

  savingClassification.value = true;
  try {
    if (toAdd.length > 0) {
      await productService.bulkAssignCategory(toAdd, activeClassifyCategory.value.id);
    }
    if (toRemove.length > 0) {
      await productService.bulkAssignCategory(toRemove, null);
    }
    await Promise.all([
      categoryStore.fetchCategories(true),
      productStore.fetchProducts(true),
    ]);
    const catName = activeClassifyCategory.value.name;
    activeClassifyCategory.value = null;
    successMessage.value = `Classement mis à jour pour « ${catName} » (${toAdd.length} ajouté(s), ${toRemove.length} retiré(s)).`;
    emit('changed');
  } catch (err: any) {
    errorMessage.value = err.response?.data?.message || 'Échec de la mise à jour du classement.';
  } finally {
    savingClassification.value = false;
  }
}

const modalTitle = computed(() => {
  if (activeClassifyCategory.value) {
    return `Classer les produits — ${activeClassifyCategory.value.name}`;
  }
  return 'Gestion des Catégories Produits';
});
</script>

<template>
  <AppModal
    :model-value="modelValue"
    :title="modalTitle"
    max-width="720px"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-if="errorMessage" class="alert-banner alert-error">
      {{ errorMessage }}
    </div>
    <div v-if="successMessage" class="alert-banner alert-success">
      {{ successMessage }}
    </div>

    <!-- MODE B: Classify products for selected category -->
    <div v-if="activeClassifyCategory" class="classify-panel">
      <div class="classify-top-row">
        <button type="button" class="back-link-btn" @click="closeClassifyPanel">
          ← Retour aux catégories
        </button>
        <div class="classify-summary-pills">
          <AppBadge variant="info" size="sm">
            {{ checkedProductIds.size }} sélectionné(s)
          </AppBadge>
          <span v-if="hasClassificationChanges" class="diff-hint">
            <template v-if="classificationDiff.toAdd.length">+{{ classificationDiff.toAdd.length }} ajouté(s)</template>
            <template v-if="classificationDiff.toAdd.length && classificationDiff.toRemove.length"> · </template>
            <template v-if="classificationDiff.toRemove.length">-{{ classificationDiff.toRemove.length }} retiré(s)</template>
          </span>
        </div>
      </div>

      <div class="classify-toolbar">
        <input
          v-model="classifySearch"
          type="text"
          class="text-input search-field"
          placeholder="Rechercher par référence, désignation, marque..."
        />
        <div class="filter-pills">
          <button
            type="button"
            :class="['pill-btn', { active: classifyFilter === 'all' }]"
            @click="classifyFilter = 'all'"
          >
            Tous
          </button>
          <button
            type="button"
            :class="['pill-btn', { active: classifyFilter === 'assigned' }]"
            @click="classifyFilter = 'assigned'"
          >
            Sélectionnés
          </button>
          <button
            type="button"
            :class="['pill-btn', { active: classifyFilter === 'uncategorized' }]"
            @click="classifyFilter = 'uncategorized'"
          >
            Non catégorisés
          </button>
        </div>
      </div>

      <div class="classify-bulk-links">
        <span class="text-caption text-muted">
          {{ filteredClassifyProducts.length }} produit(s) affiché(s)
        </span>
        <div class="bulk-link-actions">
          <button type="button" class="mini-link-btn" @click="selectAllFilteredProducts">
            Tout cocher
          </button>
          <span class="sep">·</span>
          <button type="button" class="mini-link-btn" @click="deselectAllFilteredProducts">
            Tout décocher
          </button>
        </div>
      </div>

      <div v-if="classifyLoadingProducts" class="empty-state">
        Chargement des produits...
      </div>
      <div v-else-if="filteredClassifyProducts.length === 0" class="empty-state">
        Aucun produit ne correspond à ce filtre.
      </div>
      <div v-else class="product-checklist">
        <label
          v-for="prod in filteredClassifyProducts"
          :key="prod.id"
          :class="['checklist-row', { 'is-checked': checkedProductIds.has(prod.id) }]"
        >
          <input
            type="checkbox"
            class="custom-checkbox"
            :checked="checkedProductIds.has(prod.id)"
            @change="toggleClassifyProduct(prod.id)"
          />
          <div class="checklist-info">
            <div class="checklist-main">
              <span class="font-mono prod-ref">{{ prod.reference }}</span>
              <span class="prod-name">{{ prod.name }}</span>
              <span v-if="prod.brand" class="prod-brand">({{ prod.brand }})</span>
            </div>
          </div>
          <div class="checklist-current-cat">
            <AppBadge
              v-if="prod.categoryId === activeClassifyCategory.id"
              variant="info"
              size="sm"
            >
              Actuelle
            </AppBadge>
            <AppBadge
              v-else-if="prod.categoryName"
              variant="warning"
              size="sm"
              :title="`Actuellement dans ${prod.categoryName}`"
            >
              {{ prod.categoryName }}
            </AppBadge>
            <span v-else class="uncat-tag">Non catégorisé</span>
          </div>
        </label>
      </div>
    </div>

    <!-- MODE A: Categories List + Add / Edit / Delete -->
    <div v-else class="manager-body">
      <form v-if="canManage" class="add-category-card" @submit.prevent="handleCreateCategory">
        <div class="add-card-title">Ajouter une nouvelle catégorie</div>
        <div class="add-form-grid">
          <input
            v-model="newName"
            type="text"
            class="text-input"
            maxlength="100"
            placeholder="Nom de la catégorie (ex. Outillage Électrique)"
            required
          />
          <input
            v-model="newDescription"
            type="text"
            class="text-input"
            placeholder="Description (optionnel)"
          />
          <AppButton type="submit" variant="primary" :loading="creating">
            + Ajouter
          </AppButton>
        </div>
      </form>

      <div v-if="categoryStore.loading && !categoryStore.categories.length" class="empty-state">
        Chargement des catégories...
      </div>

      <div v-else-if="!categoryStore.categories.length" class="empty-state">
        Aucune catégorie créée pour le moment. Ajoutez votre première catégorie ci-dessus pour organiser vos produits.
      </div>

      <div v-else class="categories-list">
        <div v-for="cat in categoryStore.categories" :key="cat.id" class="category-row">
          <!-- Inline Edit State -->
          <template v-if="editingId === cat.id">
            <div class="edit-row-fields">
              <input
                v-model="editName"
                type="text"
                class="text-input"
                maxlength="100"
                placeholder="Nom de la catégorie"
                @keyup.enter="handleSaveEdit(cat.id)"
                @keyup.esc="cancelEdit"
              />
              <input
                v-model="editDescription"
                type="text"
                class="text-input"
                placeholder="Description (optionnel)"
                @keyup.enter="handleSaveEdit(cat.id)"
                @keyup.esc="cancelEdit"
              />
            </div>
            <div class="row-actions">
              <AppButton variant="primary" size="sm" :loading="savingEdit" @click="handleSaveEdit(cat.id)">
                Enregistrer
              </AppButton>
              <AppButton variant="secondary" size="sm" :disabled="savingEdit" @click="cancelEdit">
                Annuler
              </AppButton>
            </div>
          </template>

          <!-- Display State -->
          <template v-else>
            <div class="category-info">
              <div class="category-name-line">
                <span class="category-name">{{ cat.name }}</span>
                <AppBadge variant="neutral" size="sm">
                  {{ cat.productCount }} {{ cat.productCount > 1 ? 'produits' : 'produit' }}
                </AppBadge>
              </div>
              <p v-if="cat.description" class="category-desc">{{ cat.description }}</p>
            </div>

            <div v-if="canManage" class="row-actions">
              <button
                type="button"
                class="cat-action-btn cat-action-classify"
                title="Sélectionner les produits appartenant à cette catégorie"
                @click="openClassifyPanel(cat)"
              >
                Classer produits
              </button>
              <button
                type="button"
                class="cat-action-btn"
                title="Modifier cette catégorie"
                @click="startEdit(cat)"
              >
                Modifier
              </button>
              <button
                type="button"
                class="cat-action-btn cat-action-danger"
                title="Supprimer cette catégorie"
                @click="promptDelete(cat)"
              >
                Supprimer
              </button>
            </div>
          </template>
        </div>
      </div>
    </div>

    <template #footer>
      <template v-if="activeClassifyCategory">
        <AppButton variant="secondary" :disabled="savingClassification" @click="closeClassifyPanel">
          Annuler
        </AppButton>
        <AppButton
          variant="primary"
          :loading="savingClassification"
          :disabled="!hasClassificationChanges"
          @click="saveClassification"
        >
          Enregistrer le classement
        </AppButton>
      </template>
      <template v-else>
        <AppButton variant="secondary" @click="closeModal">Fermer</AppButton>
      </template>
    </template>
  </AppModal>

  <ConfirmDialog
    v-model="showDeleteConfirm"
    title="Supprimer la catégorie"
    :message="deleteConfirmMessage"
    confirm-text="Supprimer la catégorie"
    variant="danger"
    :loading="deleting"
    :error="deleteError"
    @confirm="confirmDelete"
  />
</template>

<style scoped>
.alert-banner {
  padding: 10px 12px;
  border-radius: 6px;
  font-size: 13px;
  margin-bottom: 14px;
}

.alert-error {
  background-color: var(--color-danger-bg, #fee2e2);
  color: var(--color-danger, #dc2626);
  border: 1px solid var(--color-danger-border, #fca5a5);
}

.alert-success {
  background-color: #ecfdf5;
  color: #047857;
  border: 1px solid #a7f3d0;
}

.manager-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.add-category-card {
  padding: 14px;
  background-color: var(--color-surface, #f8fafc);
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.add-card-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-primary);
}

.add-form-grid {
  display: grid;
  grid-template-columns: 1.2fr 1fr auto;
  gap: 8px;
  align-items: center;
}

@media (max-width: 640px) {
  .add-form-grid {
    grid-template-columns: 1fr;
  }
}

.text-input {
  width: 100%;
  height: 36px;
  padding: 6px 10px;
  font-size: 13px;
  color: var(--color-text-primary);
  background-color: var(--color-bg, #ffffff);
  border: 1px solid var(--color-border, #cbd5e1);
  border-radius: var(--radius-sm, 6px);
  outline: none;
  box-sizing: border-box;
}

.text-input:focus {
  border-color: var(--color-primary, #2563eb);
  box-shadow: 0 0 0 1px var(--color-primary, #2563eb);
}

.empty-state {
  padding: 28px 16px;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-secondary, #64748b);
  border: 1px dashed var(--color-border, #cbd5e1);
  border-radius: 8px;
}

.categories-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 360px;
  overflow-y: auto;
  padding-right: 2px;
}

.category-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  background-color: var(--color-bg, #ffffff);
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
  flex-wrap: wrap;
}

.category-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 180px;
}

.category-name-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.category-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text-primary);
}

.category-desc {
  margin: 0;
  font-size: 12px;
  color: var(--color-text-secondary, #64748b);
}

.edit-row-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  flex: 1;
  min-width: 240px;
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cat-action-btn {
  padding: 5px 10px;
  font-size: 12px;
  font-weight: 500;
  border-radius: 6px;
  border: 1px solid var(--color-border, #cbd5e1);
  background-color: var(--color-surface, #f8fafc);
  color: var(--color-text-primary);
  cursor: pointer;
  transition: all 0.12s ease;
}

.cat-action-btn:hover {
  background-color: var(--color-surface-hover, #e2e8f0);
}

.cat-action-classify {
  color: var(--color-primary, #2563eb);
  border-color: rgba(37, 99, 235, 0.35);
  background-color: rgba(37, 99, 235, 0.06);
}

.cat-action-classify:hover {
  background-color: rgba(37, 99, 235, 0.14);
}

.cat-action-danger {
  color: var(--color-danger, #dc2626);
  border-color: rgba(220, 38, 38, 0.3);
  background-color: rgba(220, 38, 38, 0.05);
}

.cat-action-danger:hover {
  background-color: rgba(220, 38, 38, 0.12);
}

/* Classify Panel */
.classify-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.classify-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.back-link-btn {
  background: none;
  border: none;
  padding: 0;
  color: var(--color-primary, #2563eb);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.back-link-btn:hover {
  text-decoration: underline;
}

.classify-summary-pills {
  display: flex;
  align-items: center;
  gap: 8px;
}

.diff-hint {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary, #2563eb);
}

.classify-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.search-field {
  flex: 1;
  min-width: 220px;
}

.filter-pills {
  display: flex;
  align-items: center;
  gap: 4px;
}

.pill-btn {
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 500;
  border-radius: 6px;
  border: 1px solid var(--color-border, #cbd5e1);
  background: var(--color-surface, #f8fafc);
  color: var(--color-text-secondary, #475569);
  cursor: pointer;
}

.pill-btn.active {
  background: var(--color-primary, #2563eb);
  color: #ffffff;
  border-color: var(--color-primary, #2563eb);
}

.classify-bulk-links {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
}

.bulk-link-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mini-link-btn {
  background: none;
  border: none;
  padding: 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-primary, #2563eb);
  cursor: pointer;
}

.mini-link-btn:hover {
  text-decoration: underline;
}

.sep {
  color: var(--color-text-secondary);
}

.product-checklist {
  display: flex;
  flex-direction: column;
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: 8px;
}

.checklist-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--color-border, #f1f5f9);
  cursor: pointer;
  transition: background-color 0.1s ease;
}

.checklist-row:last-child {
  border-bottom: none;
}

.checklist-row:hover {
  background-color: var(--color-surface, #f8fafc);
}

.checklist-row.is-checked {
  background-color: #f0f7ff;
}

.custom-checkbox {
  width: 16px;
  height: 16px;
  cursor: pointer;
  accent-color: var(--color-primary, #2563eb);
  flex-shrink: 0;
}

.checklist-info {
  flex: 1;
  min-width: 0;
}

.checklist-main {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 13px;
}

.prod-ref {
  font-size: 11px;
  font-weight: 700;
  color: var(--color-primary, #2563eb);
}

.prod-name {
  font-weight: 600;
  color: var(--color-text-primary);
}

.prod-brand {
  font-size: 12px;
  color: var(--color-text-secondary, #64748b);
}

.checklist-current-cat {
  flex-shrink: 0;
}

.uncat-tag {
  font-size: 11px;
  color: var(--color-text-secondary, #94a3b8);
}
</style>
