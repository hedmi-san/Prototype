<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { useAuthStore } from '../../stores/auth.store';
import { useCompanyStore } from '../../stores/company.store';
import { useCategoryStore } from '../../stores/category.store';
import { useProductStore } from '../../stores/product.store';
import { productService } from '../../services/catalog.service';
import type { Product, ProductDeletionPreview, ProductSortBy, SortOrder } from '../../types';
import { formatCurrency } from '../../utils/formatters';
import AppTable from '../../components/common/AppTable.vue';
import AppButton from '../../components/common/AppButton.vue';
import AppBadge from '../../components/common/AppBadge.vue';
import AppModal from '../../components/common/AppModal.vue';
import AppInput from '../../components/common/AppInput.vue';
import AppPagination from '../../components/common/AppPagination.vue';
import ProductDocumentModal from '../../components/products/ProductDocumentModal.vue';
import ProductImportModal from '../../components/products/ProductImportModal.vue';
import CategoryManagerModal from '../../components/products/CategoryManagerModal.vue';
import BulkCategoryModal from '../../components/products/BulkCategoryModal.vue';
import { compressProductImage } from '../../utils/imageCompress';
import { fetchProductImageUrl, invalidateProductImage } from '../../utils/productImageCache';

const authStore = useAuthStore();
const companyStore = useCompanyStore();
const categoryStore = useCategoryStore();
const productStore = useProductStore();
const products = ref<Product[]>([]);
const loading = ref(true);
const searchQuery = ref('');
const selectedBrand = ref('');
const selectedCategory = ref('');
const statusFilter = ref<'active' | 'archived'>('active');
const activeCount = ref(0);
const archivedCount = ref(0);
const sortBy = ref<ProductSortBy>('name');
const sortOrder = ref<SortOrder>('asc');

// Delete / Archive / Restore state
const showDeleteModal = ref(false);
const deleteTargetProduct = ref<Product | null>(null);
const deletePreview = ref<ProductDeletionPreview | null>(null);
const loadingDeletePreview = ref(false);
const deletingProduct = ref(false);
const deleteModalError = ref('');
const restoringProductId = ref<number | null>(null);
const feedbackMessage = ref('');
const feedbackVariant = ref<'success' | 'info' | 'danger'>('success');
let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

function showFeedback(message: string, variant: 'success' | 'info' | 'danger' = 'success') {
  feedbackMessage.value = message;
  feedbackVariant.value = variant;
  if (feedbackTimer) clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => {
    feedbackMessage.value = '';
  }, 6000);
}

// Category modals state
const showCategoryManager = ref(false);
const showBulkCategoryModal = ref(false);

// Selection state
const selectedProductIds = ref<Set<number>>(new Set());

// Dropdown menus state
const showHeaderExportMenu = ref(false);
const showSelectionActionsMenu = ref(false);

// Pagination state
const page = ref(1);
const limit = ref(25);
const total = ref(0);
const totalPages = ref(1);

// Brands list
const brands = ref<string[]>([]);
const loadingBrands = ref(false);

// Stale request tracking
let lastRequestId = 0;

// Product Create/Edit Modal State
const showProductModal = ref(false);
const editingProduct = ref<Product | null>(null);

// Product Photo Upload State (inside Create/Edit Modal)
const photoInputRef = ref<HTMLInputElement | null>(null);
const pendingImageBlob = ref<Blob | null>(null);
const pendingImagePreviewUrl = ref<string | null>(null);
const pendingImageInfo = ref<string>('');
const existingImagePreviewUrl = ref<string | null>(null);
const markedImageDelete = ref<boolean>(false);
const imageCompressing = ref<boolean>(false);
const imageError = ref<string>('');
const isDraggingPhoto = ref<boolean>(false);

const activeModalPreviewUrl = computed(() => {
  if (pendingImagePreviewUrl.value) return pendingImagePreviewUrl.value;
  if (!markedImageDelete.value && existingImagePreviewUrl.value) return existingImagePreviewUrl.value;
  return null;
});

function clearPendingPhotoState() {
  if (pendingImagePreviewUrl.value) {
    URL.revokeObjectURL(pendingImagePreviewUrl.value);
    pendingImagePreviewUrl.value = null;
  }
  pendingImageBlob.value = null;
  pendingImageInfo.value = '';
  existingImagePreviewUrl.value = null;
  markedImageDelete.value = false;
  imageError.value = '';
  isDraggingPhoto.value = false;
  if (photoInputRef.value) {
    photoInputRef.value.value = '';
  }
}

async function processSelectedImageFile(file: Blob) {
  imageError.value = '';
  imageCompressing.value = true;
  try {
    const result = await compressProductImage(file);
    if (pendingImagePreviewUrl.value) {
      URL.revokeObjectURL(pendingImagePreviewUrl.value);
    }
    pendingImageBlob.value = result.blob;
    pendingImagePreviewUrl.value = URL.createObjectURL(result.blob);
    const kb = Math.max(1, Math.round(result.sizeBytes / 1024));
    const fmtLabel = result.mimeType === 'image/webp' ? 'WebP' : 'JPEG';
    pendingImageInfo.value = `${fmtLabel} · ${result.width}×${result.height} · ${kb} Ko`;
    markedImageDelete.value = false;
  } catch (err: any) {
    imageError.value = err?.message || 'Impossible de traiter cette image.';
  } finally {
    imageCompressing.value = false;
  }
}

function handlePhotoFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) {
    void processSelectedImageFile(file);
  }
}

function handlePhotoDrop(event: DragEvent) {
  isDraggingPhoto.value = false;
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    void processSelectedImageFile(file);
  }
}

function handleModalPaste(event: ClipboardEvent) {
  if (!showProductModal.value) return;
  const items = event.clipboardData?.items;
  if (!items) return;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type && item.type.startsWith('image/')) {
      const blob = item.getAsFile();
      if (blob) {
        event.preventDefault();
        void processSelectedImageFile(blob);
        return;
      }
    }
  }
}

function handleRemoveModalPhoto() {
  if (pendingImagePreviewUrl.value) {
    URL.revokeObjectURL(pendingImagePreviewUrl.value);
    pendingImagePreviewUrl.value = null;
  }
  pendingImageBlob.value = null;
  pendingImageInfo.value = '';
  imageError.value = '';
  if (photoInputRef.value) {
    photoInputRef.value.value = '';
  }
  if (editingProduct.value?.hasImage) {
    markedImageDelete.value = true;
  }
}

watch(showProductModal, (isOpen) => {
  if (isOpen) {
    window.addEventListener('paste', handleModalPaste);
  } else {
    window.removeEventListener('paste', handleModalPaste);
    clearPendingPhotoState();
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('paste', handleModalPaste);
  clearPendingPhotoState();
});
const productForm = ref({
  reference: '',
  name: '',
  brand: '',
  categoryId: '' as string,
  purchasePrice: 0 as number | string,
  salePrice: 0 as number | string,
  retailPrice: 0 as number | string,
  repairerPrice: 0 as number | string,
  facturePrice: null as number | string | null,
  unit: 'PIECE',
  boxSize: 0 as number | string,
  minStockAlert: 1 as number | string,
});
const saving = ref(false);
const saveError = ref('');

function getNonNegativeFieldError(val: number | string | null | undefined, isPrice = true): string {
  if (val === '' || val === null || val === undefined) return '';
  const num = Number(val);
  if (!Number.isFinite(num)) return 'Valeur numérique invalide';
  if (num < 0) return isPrice ? 'Le prix ne peut pas être négatif' : 'La valeur ne peut pas être négative';
  return '';
}

const formNumericErrors = computed(() => ({
  purchasePrice: getNonNegativeFieldError(productForm.value.purchasePrice, true),
  facturePrice: getNonNegativeFieldError(productForm.value.facturePrice, true),
  salePrice: getNonNegativeFieldError(productForm.value.salePrice, true),
  retailPrice: getNonNegativeFieldError(productForm.value.retailPrice, true),
  repairerPrice: getNonNegativeFieldError(productForm.value.repairerPrice, true),
  boxSize: getNonNegativeFieldError(productForm.value.boxSize, false),
  minStockAlert: getNonNegativeFieldError(productForm.value.minStockAlert, false),
}));

const hasNumericFormErrors = computed(() =>
  Object.values(formNumericErrors.value).some((msg) => Boolean(msg))
);
const exporting = ref(false);

// Document Preview Modal State
const showDocModal = ref(false);
const activeDocType = ref<'price_list' | 'catalog'>('price_list');
const docProducts = ref<Product[]>([]);
const docScopeText = ref('');
const preparingDoc = ref(false);

// Excel Import Modal State
const showImportModal = ref(false);

function onImportSuccess() {
  fetchProducts();
  fetchBrands();
  categoryStore.fetchCategories(true);
  productStore.fetchProducts(true);
}

function onCategoriesChanged(payload?: { deletedCategoryId?: number }) {
  if (payload?.deletedCategoryId && selectedCategory.value === String(payload.deletedCategoryId)) {
    selectedCategory.value = '';
  }
  fetchProducts();
}

function onBulkCategorySuccess() {
  clearSelection();
  fetchProducts();
}

// Computed selection helpers
const selectedCount = computed(() => selectedProductIds.value.size);

const isAllCurrentPageSelected = computed(() => {
  if (!products.value.length) return false;
  return products.value.every((p) => selectedProductIds.value.has(p.id));
});

const isSomeCurrentPageSelected = computed(() => {
  if (!products.value.length) return false;
  const count = products.value.filter((p) => selectedProductIds.value.has(p.id)).length;
  return count > 0 && count < products.value.length;
});

onMounted(async () => {
  window.addEventListener('focus', handleWindowFocus);
  document.addEventListener('visibilitychange', handleWindowFocus);
  document.addEventListener('click', onDocumentClick);
  await Promise.all([fetchProducts(), fetchBrands(), categoryStore.fetchCategories()]);
});

onBeforeUnmount(() => {
  window.removeEventListener('focus', handleWindowFocus);
  document.removeEventListener('visibilitychange', handleWindowFocus);
  document.removeEventListener('click', onDocumentClick);
  clearTimeout(searchTimeout);
  if (feedbackTimer) clearTimeout(feedbackTimer);
});

function closeDropdowns() {
  showHeaderExportMenu.value = false;
  showSelectionActionsMenu.value = false;
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target as HTMLElement;
  if (!target.closest('.dropdown-container')) {
    closeDropdowns();
  }
}

function handleWindowFocus() {
  if (document.visibilityState === 'visible' && !showProductModal.value && !showDeleteModal.value && !showCategoryManager.value && !showBulkCategoryModal.value) {
    fetchProducts(false);
    fetchBrands();
    categoryStore.fetchCategories(true);
  }
}

async function fetchBrands() {
  loadingBrands.value = true;
  try {
    brands.value = await productService.getBrands(statusFilter.value);
  } catch (err) {
    console.error('Failed to load brands', err);
  } finally {
    loadingBrands.value = false;
  }
}

async function fetchProducts(showLoading = true) {
  if (showLoading) loading.value = true;
  const currentReqId = ++lastRequestId;

  try {
    const res = await productService.getProducts({
      page: page.value,
      limit: limit.value,
      search: searchQuery.value.trim() || undefined,
      brand: selectedBrand.value || undefined,
      categoryId: selectedCategory.value || undefined,
      status: statusFilter.value,
      sortBy: sortBy.value,
      sortOrder: sortOrder.value,
    });

    if (currentReqId !== lastRequestId) return;

    products.value = res.items;
    total.value = res.pagination.total;
    totalPages.value = res.pagination.totalPages;
    page.value = res.pagination.page;
    if (res.counts) {
      activeCount.value = res.counts.active;
      archivedCount.value = res.counts.archived;
    }
  } catch (err) {
    if (currentReqId === lastRequestId) {
      console.error('Failed to load products', err);
    }
  } finally {
    if (currentReqId === lastRequestId) {
      loading.value = false;
    }
  }
}

let searchTimeout: any = null;
function onSearchInput() {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(async () => {
    page.value = 1;
    await fetchProducts();
  }, 300);
}

function clearSearch() {
  searchQuery.value = '';
  page.value = 1;
  fetchProducts();
}

watch(selectedBrand, async () => {
  page.value = 1;
  await fetchProducts();
});

watch(selectedCategory, async () => {
  page.value = 1;
  await fetchProducts();
});

function switchStatusTab(nextStatus: 'active' | 'archived') {
  if (statusFilter.value === nextStatus) return;
  statusFilter.value = nextStatus;
  selectedBrand.value = '';
  clearSelection();
  page.value = 1;
  void Promise.all([fetchProducts(), fetchBrands()]);
}

async function openDeleteModal(product: Product) {
  deleteTargetProduct.value = product;
  deletePreview.value = null;
  deleteModalError.value = '';
  loadingDeletePreview.value = true;
  showDeleteModal.value = true;

  try {
    deletePreview.value = await productService.getProductDeletionPreview(product.id);
  } catch (err: any) {
    deleteModalError.value = err?.response?.data?.message || 'Impossible de vérifier l\'historique du produit.';
  } finally {
    loadingDeletePreview.value = false;
  }
}

async function confirmDeleteOrArchive() {
  if (!deleteTargetProduct.value) return;
  deletingProduct.value = true;
  deleteModalError.value = '';

  try {
    const result = await productService.deleteProduct(deleteTargetProduct.value.id);
    invalidateProductImage(result.id);
    const nextSel = new Set(selectedProductIds.value);
    nextSel.delete(result.id);
    selectedProductIds.value = nextSel;

    showDeleteModal.value = false;
    deleteTargetProduct.value = null;
    deletePreview.value = null;

    if (result.action === 'DELETED') {
      showFeedback(`Produit "${result.name}" (${result.reference}) supprimé définitivement.`, 'success');
    } else {
      const stockInfo = result.stockZeroedBy !== 0
        ? ` Stock remis à 0 (${result.stockZeroedBy} → 0).`
        : '';
      showFeedback(
        `Produit "${result.name}" (${result.reference}) archivé sans affecter l'historique.${stockInfo}`,
        'info'
      );
    }

    await Promise.all([
      fetchProducts(),
      fetchBrands(),
      categoryStore.fetchCategories(true),
      productStore.fetchProducts(true),
    ]);
  } catch (err: any) {
    deleteModalError.value = err?.response?.data?.message || 'Impossible de supprimer ou archiver ce produit.';
  } finally {
    deletingProduct.value = false;
  }
}

async function handleRestoreProduct(product: Product) {
  restoringProductId.value = product.id;
  try {
    await productService.restoreProduct(product.id);
    const nextSel = new Set(selectedProductIds.value);
    nextSel.delete(product.id);
    selectedProductIds.value = nextSel;

    showFeedback(`Produit "${product.name}" (${product.reference}) restauré dans le catalogue actif.`, 'success');

    await Promise.all([
      fetchProducts(),
      fetchBrands(),
      categoryStore.fetchCategories(true),
      productStore.fetchProducts(true),
    ]);
  } catch (err: any) {
    showFeedback(err?.response?.data?.message || 'Échec de la restauration du produit.', 'danger');
  } finally {
    restoringProductId.value = null;
  }
}

function onSortDropdownChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  const [newSortBy, newSortOrder] = value.split('_') as [ProductSortBy, SortOrder];
  sortBy.value = newSortBy;
  sortOrder.value = newSortOrder;
  page.value = 1;
  fetchProducts();
}

function toggleSort(column: ProductSortBy) {
  if (sortBy.value === column) {
    sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc';
  } else {
    sortBy.value = column;
    sortOrder.value = 'asc';
  }
  page.value = 1;
  fetchProducts();
}

function onPageChange(payload: { page: number; limit: number }) {
  page.value = payload.page;
  limit.value = payload.limit;
  fetchProducts();
}

function resetFilters() {
  searchQuery.value = '';
  selectedBrand.value = '';
  selectedCategory.value = '';
  sortBy.value = 'name';
  sortOrder.value = 'asc';
  page.value = 1;
  fetchProducts();
}

// Selection handlers
function toggleSelectProduct(id: number) {
  const next = new Set(selectedProductIds.value);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  selectedProductIds.value = next;
}

function toggleSelectAllCurrentPage() {
  const next = new Set(selectedProductIds.value);
  if (isAllCurrentPageSelected.value) {
    products.value.forEach((p) => next.delete(p.id));
  } else {
    products.value.forEach((p) => next.add(p.id));
  }
  selectedProductIds.value = next;
}

function clearSelection() {
  selectedProductIds.value = new Set();
  closeDropdowns();
}

// Retrieve dataset for exports & document generation for an explicit scope.
async function getTargetProductsForAction(
  scope: 'all' | 'selection',
): Promise<{ items: Product[]; scopeText: string }> {
  if (scope === 'selection' && selectedProductIds.value.size > 0) {
    const selectedIds = Array.from(selectedProductIds.value);
    const items = await productService.getAllProducts({
      ids: selectedIds,
      sortBy: sortBy.value,
      sortOrder: sortOrder.value,
    });
    return {
      items,
      scopeText: `Sélection : ${items.length} ${items.length > 1 ? 'produits' : 'produit'}`,
    };
  }

  const allRes = await productService.getAllProducts({
    search: searchQuery.value.trim() || undefined,
    brand: selectedBrand.value || undefined,
    categoryId: selectedCategory.value || undefined,
    status: statusFilter.value,
    sortBy: sortBy.value,
    sortOrder: sortOrder.value,
  });

  return {
    items: allRes,
    scopeText: `Tous les produits filtrés (${allRes.length})`,
  };
}

async function handleOpenDocument(type: 'price_list' | 'catalog', scope: 'all' | 'selection') {
  preparingDoc.value = true;
  try {
    activeDocType.value = type;
    const { items, scopeText } = await getTargetProductsForAction(scope);
    docProducts.value = items;
    docScopeText.value = scopeText;
    showDocModal.value = true;
  } catch (err) {
    console.error('Failed to prepare document products', err);
  } finally {
    preparingDoc.value = false;
  }
}

async function handleExportCsv(scope: 'all' | 'selection') {
  exporting.value = true;
  try {
    if (scope === 'selection' && selectedProductIds.value.size > 0) {
      await productService.exportProductsCsv({
        ids: Array.from(selectedProductIds.value),
      });
    } else {
      await productService.exportProductsCsv({
        search: searchQuery.value.trim() || undefined,
        brand: selectedBrand.value || undefined,
        categoryId: selectedCategory.value || undefined,
        status: statusFilter.value,
      });
    }
  } catch (err) {
    console.error('Failed to export products CSV', err);
  } finally {
    exporting.value = false;
  }
}

function handleHeaderExport(type: 'csv' | 'price_list' | 'catalog') {
  closeDropdowns();
  if (type === 'csv') {
    handleExportCsv('all');
  } else {
    handleOpenDocument(type, 'all');
  }
}

function handleSelectionAction(type: 'csv' | 'price_list' | 'catalog') {
  closeDropdowns();
  if (type === 'csv') {
    handleExportCsv('selection');
  } else {
    handleOpenDocument(type, 'selection');
  }
}

function openCreateModal() {
  editingProduct.value = null;
  saveError.value = '';
  clearPendingPhotoState();
  productForm.value = {
    reference: '',
    name: '',
    brand: companyStore.profile.defaultBrand || '',
    categoryId: '',
    purchasePrice: 0,
    salePrice: 0,
    retailPrice: 0,
    repairerPrice: 0,
    facturePrice: null,
    unit: 'PIECE',
    boxSize: 0,
    minStockAlert: 1,
  };
  showProductModal.value = true;
}

function openEditModal(product: Product) {
  editingProduct.value = product;
  saveError.value = '';
  clearPendingPhotoState();
  productForm.value = {
    reference: product.reference,
    name: product.name,
    brand: product.brand,
    categoryId: product.categoryId ? String(product.categoryId) : '',
    purchasePrice: product.purchasePrice,
    salePrice: product.salePrice,
    retailPrice: product.retailPrice ?? 0,
    repairerPrice: product.repairerPrice ?? 0,
    facturePrice: product.facturePrice ?? null,
    unit: product.unit,
    boxSize: product.boxSize || 0,
    minStockAlert: product.minStockAlert !== undefined ? product.minStockAlert : 1,
  };
  if (product.hasImage && product.imageUpdatedAt) {
    void fetchProductImageUrl(product.id, product.imageUpdatedAt).then((url) => {
      if (editingProduct.value?.id === product.id) {
        existingImagePreviewUrl.value = url;
      }
    });
  }
  showProductModal.value = true;
}

async function handleSaveProduct() {
  saveError.value = '';
  if (hasNumericFormErrors.value) {
    saveError.value = 'Les prix et quantités doivent être des nombres positifs ou nuls.';
    return;
  }

  saving.value = true;
  try {
    const parseOrZero = (val: number | string | null | undefined) =>
      val === '' || val === null || val === undefined ? 0 : Number(val);

    const payload = {
      reference: productForm.value.reference,
      name: productForm.value.name,
      brand: (productForm.value.brand && productForm.value.brand.trim())
        ? productForm.value.brand.trim()
        : (companyStore.profile.defaultBrand || ''),
      categoryId: productForm.value.categoryId ? Number(productForm.value.categoryId) : null,
      purchasePrice: parseOrZero(productForm.value.purchasePrice),
      salePrice: parseOrZero(productForm.value.salePrice),
      retailPrice: parseOrZero(productForm.value.retailPrice),
      repairerPrice: parseOrZero(productForm.value.repairerPrice),
      facturePrice: productForm.value.facturePrice !== null && String(productForm.value.facturePrice) !== ''
        ? Number(productForm.value.facturePrice)
        : null,
      unit: productForm.value.unit,
      boxSize: parseOrZero(productForm.value.boxSize),
      minStockAlert: Math.floor(parseOrZero(productForm.value.minStockAlert)),
    };
    let savedProductId: number;
    if (editingProduct.value) {
      await productService.updateProduct(editingProduct.value.id, payload);
      savedProductId = editingProduct.value.id;
    } else {
      const created = await productService.createProduct(payload);
      savedProductId = created.id;
    }

    if (pendingImageBlob.value) {
      const imgMeta = await productService.uploadProductImage(savedProductId, pendingImageBlob.value);
      invalidateProductImage(savedProductId);
      productStore.updateProductImageMeta(savedProductId, imgMeta.hasImage, imgMeta.imageUpdatedAt);
    } else if (editingProduct.value && markedImageDelete.value) {
      await productService.deleteProductImage(savedProductId);
      invalidateProductImage(savedProductId);
      productStore.updateProductImageMeta(savedProductId, false, null);
    }

    showProductModal.value = false;
    await Promise.all([
      fetchProducts(),
      fetchBrands(),
      categoryStore.fetchCategories(true),
      productStore.fetchProducts(true),
    ]);
  } catch (err: any) {
    console.error('Failed to save product', err);
    saveError.value = err?.response?.data?.message || 'Échec de l\'enregistrement du produit.';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="products-view">
    <!-- Calm, Uncluttered Page Header -->
    <div class="page-header">
      <div>
        <h1 class="page-title">Catalogue Produits</h1>
        <p class="text-muted">Référentiel produits & grille tarifaire</p>
      </div>
      <div class="header-actions">
        <!-- Overflow Export Menu for whole catalog (only when no active selection) -->
        <div v-if="selectedCount === 0" class="dropdown-container">
          <button
            type="button"
            class="header-export-btn"
            :disabled="exporting || preparingDoc"
            title="Options d'exportation du catalogue filtré"
            @click.stop="showHeaderExportMenu = !showHeaderExportMenu"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span>Exporter</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          <div v-if="showHeaderExportMenu" class="dropdown-menu dropdown-right">
            <button class="dropdown-item" @click="handleHeaderExport('csv')">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Exporter CSV (Tous filtrés)</span>
            </button>
            <button class="dropdown-item" @click="handleHeaderExport('price_list')">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
              <span>Générer Devis PDF (Tous filtrés)</span>
            </button>
            <button class="dropdown-item" @click="handleHeaderExport('catalog')">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
              <span>Générer Catalogue PDF (Tous filtrés)</span>
            </button>
          </div>
        </div>

        <!-- Manage Categories Action -->
        <AppButton
          v-if="authStore.isAdmin || authStore.isManager"
          variant="secondary"
          title="Ajouter, modifier, supprimer des catégories et classer les produits"
          @click="showCategoryManager = true"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
            <line x1="7" y1="7" x2="7.01" y2="7" />
          </svg>
          <span>Catégories</span>
        </AppButton>

        <!-- Import Excel Action -->
        <AppButton
          v-if="authStore.isAdmin || authStore.isManager"
          variant="secondary"
          title="Importer des produits et stocks depuis un fichier Excel (.xlsx)"
          @click="showImportModal = true"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          <span>Importer Excel</span>
        </AppButton>

        <!-- Single Primary Action -->
        <AppButton v-if="authStore.isAdmin" variant="primary" @click="openCreateModal">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Nouveau Produit
        </AppButton>
      </div>
    </div>

    <!-- Calm Contextual Selection Toolbar -->
    <div v-if="selectedCount > 0" class="selection-action-bar">
      <div class="selection-info">
        <span class="selection-check-icon">✓</span>
        <span class="selection-text">
          {{ selectedCount }} {{ selectedCount > 1 ? 'produits sélectionnés' : 'produit sélectionné' }}
        </span>
      </div>

      <div class="selection-controls">
        <button
          v-if="authStore.isAdmin || authStore.isManager"
          type="button"
          class="selection-actions-btn selection-classify-btn"
          @click="showBulkCategoryModal = true"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
            <line x1="7" y1="7" x2="7.01" y2="7" />
          </svg>
          <span>Classer par catégorie</span>
        </button>

        <div class="dropdown-container">
          <button
            type="button"
            class="selection-actions-btn"
            :disabled="exporting || preparingDoc"
            @click.stop="showSelectionActionsMenu = !showSelectionActionsMenu"
          >
            <span>Actions</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          <div v-if="showSelectionActionsMenu" class="dropdown-menu dropdown-right">
            <button class="dropdown-item" @click="handleSelectionAction('csv')">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Exporter en CSV ({{ selectedCount }})</span>
            </button>
            <button class="dropdown-item" @click="handleSelectionAction('price_list')">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
              <span>Devis / Prix de Vente ({{ selectedCount }})</span>
            </button>
            <button class="dropdown-item" @click="handleSelectionAction('catalog')">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
              <span>Catalogue Références ({{ selectedCount }})</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          class="selection-close-btn"
          title="Désélectionner tout"
          @click="clearSelection"
        >
          ✕
        </button>
      </div>
    </div>

    <!-- Action Feedback Banner -->
    <div v-if="feedbackMessage" :class="['feedback-banner', `feedback-${feedbackVariant}`]">
      <span>{{ feedbackMessage }}</span>
      <button type="button" class="feedback-close-btn" @click="feedbackMessage = ''">✕</button>
    </div>

    <!-- Active / Archived Status Switcher -->
    <div v-if="authStore.isAdmin || authStore.isManager || archivedCount > 0" class="status-tabs-bar">
      <button
        type="button"
        :class="['status-tab-pill', { active: statusFilter === 'active' }]"
        @click="switchStatusTab('active')"
      >
        <span>Produits actifs</span>
        <span class="status-tab-count">{{ activeCount }}</span>
      </button>
      <button
        type="button"
        :class="['status-tab-pill', { active: statusFilter === 'archived' }]"
        @click="switchStatusTab('archived')"
      >
        <span>Archivés</span>
        <span class="status-tab-count">{{ archivedCount }}</span>
      </button>
    </div>

    <!-- Search & Filters Control Bar -->
    <div class="filter-bar">
      <div class="filter-controls-left">
        <!-- Search Box -->
        <div class="search-box">
          <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            v-model="searchQuery"
            type="text"
            placeholder="Rechercher par référence, désignation..."
            class="search-input"
            @input="onSearchInput"
          />
          <button
            v-if="searchQuery"
            class="clear-search-btn"
            title="Effacer la recherche"
            @click="clearSearch"
          >
            ✕
          </button>
        </div>

        <!-- Brand Filter Dropdown -->
        <div class="select-wrapper">
          <select v-model="selectedBrand" class="filter-select">
            <option value="">Toutes les marques</option>
            <option v-for="b in brands" :key="b" :value="b">
              {{ b }}
            </option>
          </select>
        </div>

        <!-- Category Filter Dropdown -->
        <div class="select-wrapper">
          <select v-model="selectedCategory" class="filter-select">
            <option value="">Toutes les catégories</option>
            <option value="uncategorized">Non catégorisé</option>
            <option v-for="cat in categoryStore.categories" :key="cat.id" :value="String(cat.id)">
              {{ cat.name }} ({{ cat.productCount }})
            </option>
          </select>
        </div>

        <!-- Quick Sort Dropdown -->
        <div class="select-wrapper">
          <select :value="`${sortBy}_${sortOrder}`" class="filter-select sort-select" @change="onSortDropdownChange">
            <option value="name_asc">Nom : A ➔ Z</option>
            <option value="name_desc">Nom : Z ➔ A</option>
            <option value="category_asc">Catégorie : A ➔ Z</option>
            <option value="category_desc">Catégorie : Z ➔ A</option>
            <option value="salePrice_asc">Prix Gros : Moins cher ➔ Plus cher</option>
            <option value="salePrice_desc">Prix Gros : Plus cher ➔ Moins cher</option>
            <option value="retailPrice_asc">Prix Détail : Moins cher ➔ Plus cher</option>
            <option value="retailPrice_desc">Prix Détail : Plus cher ➔ Moins cher</option>
            <option value="repairerPrice_asc">Prix Réparateur : Moins cher ➔ Plus cher</option>
            <option value="repairerPrice_desc">Prix Réparateur : Plus cher ➔ Moins cher</option>
            <option value="purchasePrice_asc">Prix Achat : Moins cher ➔ Plus cher</option>
            <option value="purchasePrice_desc">Prix Achat : Plus cher ➔ Moins cher</option>
            <option value="reference_asc">Référence : A ➔ Z</option>
            <option value="reference_desc">Référence : Z ➔ A</option>
            <option value="createdAt_desc">Plus récents d'abord</option>
          </select>
        </div>

        <button
          v-if="searchQuery || selectedBrand || selectedCategory || sortBy !== 'name' || sortOrder !== 'asc'"
          class="reset-filters-btn"
          title="Réinitialiser les filtres et le tri"
          @click="resetFilters"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="1 4 1 10 7 10" />
            <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
          </svg>
          Réinitialiser
        </button>
      </div>

      <div class="count-badge text-muted font-mono">
        {{ total }} {{ total > 1 ? 'produits' : 'produit' }}
      </div>
    </div>

    <!-- Products Table -->
    <AppTable
      :loading="loading"
      :empty="!products.length"
      :empty-text="statusFilter === 'archived' ? 'Aucun produit archivé' : 'Aucun produit trouvé'"
      :columns-count="11"
    >
      <template #header>
        <th class="col-checkbox">
          <input
            type="checkbox"
            class="custom-checkbox"
            :checked="isAllCurrentPageSelected"
            :indeterminate.prop="isSomeCurrentPageSelected"
            title="Tout sélectionner / désélectionner sur cette page"
            @change="toggleSelectAllCurrentPage"
          />
        </th>
        <th>
          <button class="th-sort-btn" @click="toggleSort('reference')">
            <span>Référence</span>
            <span class="sort-indicator">
              <template v-if="sortBy === 'reference'">
                {{ sortOrder === 'asc' ? '▲' : '▼' }}
              </template>
              <template v-else>▲▼</template>
            </span>
          </button>
        </th>
        <th>
          <button class="th-sort-btn" @click="toggleSort('name')">
            <span>Désignation Produit</span>
            <span class="sort-indicator">
              <template v-if="sortBy === 'name'">
                {{ sortOrder === 'asc' ? '▲' : '▼' }}
              </template>
              <template v-else>▲▼</template>
            </span>
          </button>
        </th>
        <th>
          <button class="th-sort-btn" @click="toggleSort('brand')">
            <span>Marque</span>
            <span class="sort-indicator">
              <template v-if="sortBy === 'brand'">
                {{ sortOrder === 'asc' ? '▲' : '▼' }}
              </template>
              <template v-else>▲▼</template>
            </span>
          </button>
        </th>
        <th>
          <button class="th-sort-btn" @click="toggleSort('category')">
            <span>Catégorie</span>
            <span class="sort-indicator">
              <template v-if="sortBy === 'category'">
                {{ sortOrder === 'asc' ? '▲' : '▼' }}
              </template>
              <template v-else>▲▼</template>
            </span>
          </button>
        </th>
        <th>
          <button class="th-sort-btn" @click="toggleSort('purchasePrice')">
            <span>Prix d'Achat</span>
            <span class="sort-indicator">
              <template v-if="sortBy === 'purchasePrice'">
                {{ sortOrder === 'asc' ? '▲' : '▼' }}
              </template>
              <template v-else>▲▼</template>
            </span>
          </button>
        </th>
        <th>
          <button class="th-sort-btn" @click="toggleSort('salePrice')">
            <span>Prix Gros</span>
            <span class="sort-indicator">
              <template v-if="sortBy === 'salePrice'">
                {{ sortOrder === 'asc' ? '▲' : '▼' }}
              </template>
              <template v-else>▲▼</template>
            </span>
          </button>
        </th>
        <th>
          <button class="th-sort-btn" @click="toggleSort('retailPrice')">
            <span>Prix Détail</span>
            <span class="sort-indicator">
              <template v-if="sortBy === 'retailPrice'">
                {{ sortOrder === 'asc' ? '▲' : '▼' }}
              </template>
              <template v-else>▲▼</template>
            </span>
          </button>
        </th>
        <th>
          <button class="th-sort-btn" @click="toggleSort('repairerPrice')">
            <span>Prix Réparateur</span>
            <span class="sort-indicator">
              <template v-if="sortBy === 'repairerPrice'">
                {{ sortOrder === 'asc' ? '▲' : '▼' }}
              </template>
              <template v-else>▲▼</template>
            </span>
          </button>
        </th>
        <th>Marge (Gros)</th>
        <th>Actions</th>
      </template>
      <template #body>
        <tr
          v-for="product in products"
          :key="product.id"
          :class="{ 'row-selected': selectedProductIds.has(product.id) }"
        >
          <td class="col-checkbox">
            <input
              type="checkbox"
              class="custom-checkbox"
              :checked="selectedProductIds.has(product.id)"
              @change="toggleSelectProduct(product.id)"
            />
          </td>
          <td class="font-mono font-bold">{{ product.reference }}</td>
          <td>
            <div class="product-name-line">
              <strong>{{ product.name }}</strong>
              <AppBadge v-if="!product.active" variant="warning" size="sm">Archivé</AppBadge>
            </div>
            <span class="text-caption text-muted" style="display: block;">
              Unité : {{ product.unit }}
              <template v-if="product.boxSize && product.boxSize > 0">
                • <strong>Colisage : {{ product.boxSize }} pcs/ctn</strong>
              </template>
              <template v-else>
                • Colisage : —
              </template>
              • Alerte Min : <strong>{{ product.minStockAlert ?? 1 }}</strong>
            </span>
          </td>
          <td>
            <AppBadge variant="neutral" size="sm">{{ product.brand }}</AppBadge>
          </td>
          <td>
            <AppBadge v-if="product.categoryName" variant="info" size="sm">{{ product.categoryName }}</AppBadge>
            <span v-else class="text-muted">—</span>
          </td>
          <td class="font-mono">{{ formatCurrency(product.purchasePrice) }}</td>
          <td class="font-mono font-bold">{{ formatCurrency(product.salePrice) }}</td>
          <td class="font-mono">
            <span v-if="product.retailPrice > 0" class="font-bold">{{ formatCurrency(product.retailPrice) }}</span>
            <span v-else class="text-muted">—</span>
          </td>
          <td class="font-mono">
            <span v-if="product.repairerPrice > 0" class="font-bold">{{ formatCurrency(product.repairerPrice) }}</span>
            <span v-else class="text-muted">—</span>
          </td>
          <td class="font-mono text-success">
            +{{ formatCurrency(product.salePrice - product.purchasePrice) }}
          </td>
          <td>
            <div class="action-buttons">
              <template v-if="product.active">
                <button
                  class="icon-action-btn"
                  title="Modifier la fiche produit"
                  @click="openEditModal(product)"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                  </svg>
                  Modifier
                </button>
                <button
                  v-if="authStore.isAdmin || authStore.isManager"
                  class="icon-action-btn icon-action-danger"
                  title="Supprimer ou archiver ce produit"
                  @click="openDeleteModal(product)"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    <path d="M10 11v6" />
                    <path d="M14 11v6" />
                    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                  </svg>
                </button>
              </template>
              <template v-else>
                <button
                  v-if="authStore.isAdmin || authStore.isManager"
                  class="icon-action-btn icon-action-restore"
                  :disabled="restoringProductId === product.id"
                  title="Restaurer ce produit dans le catalogue actif"
                  @click="handleRestoreProduct(product)"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polyline points="1 4 1 10 7 10" />
                    <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                  </svg>
                  {{ restoringProductId === product.id ? 'Restauration...' : 'Restaurer' }}
                </button>
              </template>
            </div>
          </td>
        </tr>
      </template>
    </AppTable>

    <!-- Standard Reusable Pagination Component -->
    <AppPagination
      :page="page"
      :limit="limit"
      :total="total"
      :total-pages="totalPages"
      :loading="loading"
      @update:page="page = $event"
      @update:limit="limit = $event"
      @change="onPageChange"
    />

    <!-- Document Print / PDF Preview Modal -->
    <ProductDocumentModal
      v-model="showDocModal"
      v-model:document-type="activeDocType"
      :products="docProducts"
      :scope-text="docScopeText"
    />

    <!-- Create/Edit Product Modal -->
    <AppModal
      v-model="showProductModal"
      :title="editingProduct ? 'Modifier la Fiche Produit' : 'Ajouter un Nouveau Produit'"
      max-width="580px"
    >
      <div v-if="saveError" class="modal-error-banner">
        {{ saveError }}
      </div>
      <form class="modal-form" @submit.prevent="handleSaveProduct">
        <!-- Optional Product Photo Upload / Paste Dropzone -->
        <div
          class="product-photo-section"
          :class="{ 'is-dragging': isDraggingPhoto }"
          @dragover.prevent="isDraggingPhoto = true"
          @dragleave.prevent="isDraggingPhoto = false"
          @drop.prevent="handlePhotoDrop"
        >
          <input
            ref="photoInputRef"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            class="hidden-file-input"
            @change="handlePhotoFileChange"
          />
          <div class="photo-preview-box">
            <img
              v-if="activeModalPreviewUrl"
              :src="activeModalPreviewUrl"
              alt="Aperçu produit"
              class="photo-preview-img"
            />
            <span v-else class="photo-preview-placeholder">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
            </span>
          </div>
          <div class="photo-controls">
            <div class="photo-controls-title">Photo du produit (optionnelle)</div>
            <div class="photo-controls-hint">
              Glisser-déposer, choisir un fichier ou coller avec <kbd>Ctrl+V</kbd> (max 600px, sans recadrage).
            </div>
            <div v-if="pendingImageInfo" class="photo-meta-badge font-mono">{{ pendingImageInfo }}</div>
            <div v-if="imageError" class="photo-error-text">{{ imageError }}</div>
            <div class="photo-btn-row">
              <button
                type="button"
                class="photo-action-btn"
                :disabled="imageCompressing"
                @click="photoInputRef?.click()"
              >
                {{ imageCompressing ? 'Compression...' : (activeModalPreviewUrl ? 'Remplacer la photo' : 'Choisir une photo') }}
              </button>
              <button
                v-if="activeModalPreviewUrl"
                type="button"
                class="photo-action-btn is-danger"
                @click="handleRemoveModalPhoto"
              >
                Supprimer
              </button>
            </div>
          </div>
        </div>

        <AppInput
          v-model="productForm.reference"
          label="Référence Produit / SKU"
          placeholder="ex. DRILL-HD-850"
          :disabled="!!editingProduct"
          required
        />
        <AppInput
          v-model="productForm.name"
          label="Désignation du Produit"
          placeholder="ex. Marteau Perforateur Professionnel 850W"
          required
        />
        <div class="form-row">
          <AppInput
            v-model="productForm.brand"
            label="Marque / Fabricant"
            placeholder="Ex: Marque"
          />
          <div class="modal-select-group">
            <label class="modal-select-label" for="product-category-select">Catégorie</label>
            <select id="product-category-select" v-model="productForm.categoryId" class="modal-select">
              <option value="">Aucune / Non catégorisé</option>
              <option v-for="cat in categoryStore.categories" :key="cat.id" :value="String(cat.id)">
                {{ cat.name }}
              </option>
            </select>
          </div>
        </div>

        <div class="form-row">
          <AppInput
            v-model="productForm.purchasePrice"
            type="number"
            min="0"
            step="any"
            label="Prix d'Achat (DA)"
            placeholder="0.00"
            :error="formNumericErrors.purchasePrice"
            required
          />
          <AppInput
            v-model="productForm.facturePrice"
            type="number"
            min="0"
            step="any"
            label="Prix Facture (DA)"
            :placeholder="Number(productForm.purchasePrice) > 0 ? String(Math.round(Number(productForm.purchasePrice) * 0.30 * 100) / 100) : '0.00'"
            :error="formNumericErrors.facturePrice"
            hint="Défaut: Prix d'Achat × 0.30"
          />
        </div>

        <!-- Selling Price Tiers Section -->
        <div class="pricing-tiers-box">
          <div class="pricing-tiers-header">
            <span class="pricing-tiers-title">Tarification de Vente (DA)</span>
          </div>
          <div class="pricing-tiers-grid">
            <AppInput
              v-model="productForm.salePrice"
              type="number"
              min="0"
              step="any"
              label="Prix Gros"
              placeholder="0.00"
              :error="formNumericErrors.salePrice"
              required
            />
            <AppInput
              v-model="productForm.retailPrice"
              type="number"
              min="0"
              step="any"
              label="Prix Détail"
              placeholder="0.00"
              :error="formNumericErrors.retailPrice"
            />
            <AppInput
              v-model="productForm.repairerPrice"
              type="number"
              min="0"
              step="any"
              label="Prix Réparateur"
              placeholder="0.00"
              :error="formNumericErrors.repairerPrice"
            />
          </div>
        </div>

        <div class="form-row">
          <AppInput
            v-model="productForm.unit"
            label="Unité de Mesure"
            placeholder="PIECE, JEU, BOITE"
            required
          />
          <AppInput
            v-model="productForm.boxSize"
            type="number"
            min="0"
            step="1"
            label="Colisage (Pièces / Carton)"
            placeholder="0"
            :error="formNumericErrors.boxSize"
            hint="0 si pièce vendue seule"
          />
        </div>
        <AppInput
          v-model="productForm.minStockAlert"
          type="number"
          min="0"
          step="1"
          label="Seuil d'Alerte Stock Min"
          placeholder="1"
          :error="formNumericErrors.minStockAlert"
          hint="Seuil déclenchant l'alerte stock faible (défaut: 1)"
          required
        />
      </form>
      <template #footer>
        <AppButton variant="secondary" @click="showProductModal = false">Annuler</AppButton>
        <AppButton variant="primary" :loading="saving" @click="handleSaveProduct">
          {{ editingProduct ? 'Enregistrer les modifications' : 'Créer le produit' }}
        </AppButton>
      </template>
    </AppModal>

    <!-- Excel Bulk Product & Stock Import Modal -->
    <ProductImportModal
      v-model="showImportModal"
      @success="onImportSuccess"
    />

    <!-- Category Manager Modal -->
    <CategoryManagerModal
      v-model="showCategoryManager"
      @changed="onCategoriesChanged"
    />

    <!-- Bulk Classify Selected Products Modal -->
    <BulkCategoryModal
      v-model="showBulkCategoryModal"
      :product-ids="Array.from(selectedProductIds)"
      @success="onBulkCategorySuccess"
    />

    <!-- Smart Delete / Archive Confirmation Modal -->
    <AppModal
      v-model="showDeleteModal"
      :title="deletePreview && !deletePreview.canHardDelete ? 'Archiver le produit' : 'Supprimer le produit'"
      max-width="500px"
    >
      <div v-if="deleteModalError" class="modal-error-banner">
        {{ deleteModalError }}
      </div>

      <div v-if="loadingDeletePreview" class="delete-preview-loading">
        Vérification de l'historique des ventes, achats et factures...
      </div>

      <div v-else-if="deletePreview" class="delete-preview-body">
        <div class="delete-target-summary">
          <span class="font-mono font-bold">{{ deletePreview.reference }}</span>
          <span class="delete-target-sep">—</span>
          <strong>{{ deletePreview.name }}</strong>
        </div>

        <template v-if="deletePreview.canHardDelete">
          <p class="delete-desc">
            Ce produit n'est lié à aucune vente, achat ni facture. Il sera
            <strong>supprimé définitivement</strong> du catalogue (ainsi que sa photo et son stock).
          </p>
          <p class="delete-note">Cette action est irréversible.</p>
        </template>

        <template v-else>
          <p class="delete-desc">
            Ce produit possède un historique transactionnel. Pour préserver toutes les ventes passées,
            factures et calculs financiers (marge, coût d'achat, bénéfices), il sera
            <strong>archivé</strong> au lieu d'être supprimé physiquement.
          </p>

          <div class="usage-badges-row">
            <span v-if="deletePreview.salesCount > 0" class="usage-chip">
              {{ deletePreview.salesCount }} ligne(s) de vente
            </span>
            <span v-if="deletePreview.purchasesCount > 0" class="usage-chip">
              {{ deletePreview.purchasesCount }} ligne(s) d'achat
            </span>
            <span v-if="deletePreview.facturesCount > 0" class="usage-chip">
              {{ deletePreview.facturesCount }} ligne(s) de facture
            </span>
          </div>

          <div v-if="deletePreview.currentStock !== 0" class="stock-zero-notice">
            <strong>Stock actuel : {{ deletePreview.currentStock }} unité(s).</strong>
            Le stock sera automatiquement remis à <strong>0</strong> avec un mouvement d'ajustement enregistré
            (<code>ARCHIVE-PRODUIT</code>).
          </div>

          <ul class="archive-effects-list">
            <li>Masqué du catalogue actif, du POS (ventes), des achats et des alertes de stock.</li>
            <li>La référence <strong class="font-mono">{{ deletePreview.reference }}</strong> reste réservée.</li>
            <li>Restaurable à tout moment depuis l'onglet <strong>Archivés</strong>.</li>
          </ul>
        </template>
      </div>

      <template #footer>
        <AppButton
          variant="secondary"
          :disabled="deletingProduct"
          @click="showDeleteModal = false"
        >
          Annuler
        </AppButton>
        <AppButton
          v-if="deletePreview"
          variant="danger"
          :loading="deletingProduct"
          @click="confirmDeleteOrArchive"
        >
          {{ deletePreview.canHardDelete ? 'Supprimer définitivement' : 'Archiver le produit' }}
        </AppButton>
      </template>
    </AppModal>
  </div>
</template>

<style scoped>
.products-view {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.product-photo-section {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 12px;
  border: 1.5px dashed var(--color-border-dark);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-subtle);
  transition: border-color var(--transition-fast), background-color var(--transition-fast);
}

.product-photo-section.is-dragging {
  border-color: var(--color-primary);
  background-color: var(--color-info-bg);
}

.hidden-file-input {
  display: none;
}

.photo-preview-box {
  width: 76px;
  height: 76px;
  min-width: 76px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-border);
  background-color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  overflow: hidden;
}

.photo-preview-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.photo-preview-placeholder {
  color: var(--color-text-tertiary);
  display: inline-flex;
}

.photo-controls {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.photo-controls-title {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--color-text-primary);
}

.photo-controls-hint {
  font-size: 11.5px;
  color: var(--color-text-secondary);
}

.photo-controls-hint kbd {
  font-family: var(--font-mono);
  font-size: 10.5px;
  padding: 1px 4px;
  border-radius: 4px;
  border: 1px solid var(--color-border-dark);
  background-color: #ffffff;
  color: var(--color-text-primary);
}

.photo-meta-badge {
  font-size: 11px;
  color: var(--color-success);
  font-weight: 600;
}

.photo-error-text {
  font-size: 11.5px;
  color: var(--color-danger);
  font-weight: 600;
}

.photo-btn-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.photo-action-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--color-border-dark);
  background-color: #ffffff;
  color: var(--color-text-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.photo-action-btn:hover:not(:disabled) {
  background-color: var(--color-surface);
}

.photo-action-btn.is-danger {
  color: var(--color-danger);
  border-color: var(--color-danger-border);
  background-color: var(--color-danger-bg);
}

.page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

/* Header Export Button */
.header-export-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 36px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 500;
  color: #1f2937;
  background-color: #ffffff;
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--transition-fast), border-color var(--transition-fast);
}

.header-export-btn:hover:not(:disabled) {
  background-color: var(--color-surface);
  border-color: var(--color-border-hover);
  color: #111827;
}

.header-export-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* Dropdown Container & Menu */
.dropdown-container {
  position: relative;
  display: inline-block;
}

.dropdown-menu {
  position: absolute;
  top: calc(100% + 6px);
  min-width: 220px;
  background-color: #ffffff;
  border: 1px solid var(--color-border, #e5e7eb);
  border-radius: 8px;
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.12), 0 4px 6px rgba(0, 0, 0, 0.04);
  padding: 6px;
  z-index: 100;
  display: flex;
  flex-direction: column;
  gap: 2px;
  animation: dropdownFade 0.15s ease-out;
}

.dropdown-right {
  right: 0;
}

@keyframes dropdownFade {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.dropdown-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  font-size: 12.5px;
  font-weight: 500;
  color: #1f2937;
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.12s ease;
}

.dropdown-item:hover {
  background-color: #f3f4f6;
  color: var(--color-primary, #2563eb);
}

.dropdown-item svg {
  color: #6b7280;
  flex-shrink: 0;
}

.dropdown-item:hover svg {
  color: var(--color-primary, #2563eb);
}

/* Calm Contextual Selection Toolbar */
.selection-action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 14px;
  background-color: #1e293b;
  color: #ffffff;
  border-radius: 8px;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
  animation: slideDown 0.18s ease-out;
}

@keyframes slideDown {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.selection-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.selection-check-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  background-color: #3b82f6;
  color: #ffffff;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 700;
}

.selection-text {
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.2px;
}

.selection-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.selection-actions-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background-color: rgba(255, 255, 255, 0.12);
  color: #ffffff;
  cursor: pointer;
  transition: all 0.15s ease;
}

.selection-actions-btn:hover:not(:disabled) {
  background-color: rgba(255, 255, 255, 0.22);
  border-color: rgba(255, 255, 255, 0.35);
}

.selection-actions-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.selection-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: #94a3b8;
  font-size: 14px;
  cursor: pointer;
  transition: all 0.12s ease;
}

.selection-close-btn:hover {
  color: #f87171;
  background-color: rgba(239, 68, 68, 0.15);
}

/* Checkboxes */
.col-checkbox {
  width: 38px;
  text-align: center;
  padding-left: 14px !important;
  padding-right: 6px !important;
}

.custom-checkbox {
  width: 16px;
  height: 16px;
  cursor: pointer;
  accent-color: var(--color-primary, #2563eb);
  vertical-align: middle;
}

:deep(tbody tr.row-selected) {
  background-color: #f0f7ff !important;
}

:deep(tbody tr.row-selected:hover) {
  background-color: #e0effe !important;
}

.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.filter-controls-left {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
  flex-wrap: wrap;
}

.search-box {
  position: relative;
  flex: 1;
  min-width: 240px;
  max-width: 380px;
}

.search-icon {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-text-secondary);
}

.clear-search-btn {
  position: absolute;
  right: 10px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  color: var(--color-text-secondary);
  cursor: pointer;
  font-size: 12px;
  padding: 4px;
}

.clear-search-btn:hover {
  color: var(--color-text-primary);
}

.search-input {
  width: 100%;
  height: 36px;
  padding: 0 32px 0 36px;
  background-color: var(--color-bg);
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  font-size: 13px;
  outline: none;
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.search-input:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-primary);
}

.select-wrapper {
  position: relative;
}

.filter-select {
  height: 36px;
  padding: 0 12px;
  font-family: var(--font-sans);
  font-size: 13px;
  color: var(--color-text-primary);
  background-color: var(--color-bg);
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  outline: none;
  cursor: pointer;
  transition: border-color var(--transition-fast);
}

.filter-select:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-primary);
}

.sort-select {
  min-width: 220px;
}

.reset-filters-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 12px;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-secondary);
  background-color: var(--color-surface);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: all var(--transition-fast);
}

.reset-filters-btn:hover {
  color: var(--color-danger);
  border-color: var(--color-danger-border);
  background-color: var(--color-danger-bg);
}

.th-sort-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: none;
  border: none;
  padding: 0;
  font-size: inherit;
  font-weight: inherit;
  color: inherit;
  cursor: pointer;
  text-transform: inherit;
  letter-spacing: inherit;
}

.th-sort-btn:hover {
  color: var(--color-primary);
}

.sort-indicator {
  font-size: 10px;
  color: var(--color-text-secondary);
  opacity: 0.7;
}

.th-sort-btn:hover .sort-indicator {
  opacity: 1;
  color: var(--color-primary);
}

.font-bold {
  font-weight: 600;
}

.action-buttons {
  display: flex;
  align-items: center;
  gap: 8px;
}

.icon-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 10px;
  font-size: 12.5px;
  font-weight: 500;
  background-color: #ffffff;
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  cursor: pointer;
  color: #1f2937;
  white-space: nowrap;
  transition: background-color var(--transition-fast), border-color var(--transition-fast);
}

.icon-action-btn:hover {
  background-color: var(--color-surface);
  border-color: var(--color-border-hover);
  color: #111827;
}

.icon-action-danger {
  color: var(--color-danger, #dc2626);
}

.icon-action-danger:hover {
  background-color: var(--color-danger-bg, #fee2e2);
  border-color: var(--color-danger-border, #fca5a5);
  color: var(--color-danger, #dc2626);
}

.icon-action-restore {
  color: #15803d;
  border-color: #bbf7d0;
  background-color: #f0fdf4;
}

.icon-action-restore:hover:not(:disabled) {
  background-color: #dcfce7;
  border-color: #86efac;
  color: #166534;
}

.icon-action-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.product-name-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.feedback-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-radius: var(--radius-sm, 6px);
  font-size: 13px;
  font-weight: 500;
}

.feedback-success {
  background-color: #f0fdf4;
  border: 1px solid #bbf7d0;
  color: #166534;
}

.feedback-info {
  background-color: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e40af;
}

.feedback-danger {
  background-color: var(--color-danger-bg, #fee2e2);
  border: 1px solid var(--color-danger-border, #fca5a5);
  color: var(--color-danger, #dc2626);
}

.feedback-close-btn {
  background: none;
  border: none;
  color: inherit;
  cursor: pointer;
  font-size: 13px;
  padding: 2px 4px;
  opacity: 0.75;
}

.feedback-close-btn:hover {
  opacity: 1;
}

.status-tabs-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.status-tab-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 13px;
  font-size: 13px;
  font-weight: 500;
  color: #374151;
  background-color: #ffffff;
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--transition-fast), border-color var(--transition-fast), color var(--transition-fast);
}

.status-tab-pill:hover {
  background-color: var(--color-surface);
  border-color: var(--color-border-hover);
  color: #111827;
}

.status-tab-pill.active {
  background-color: #ffffff;
  border-color: var(--color-border-hover);
  color: #111827;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
}

.status-tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  background-color: transparent;
  color: #6b7280;
}

.status-tab-pill.active .status-tab-count {
  background-color: #e5e7eb;
  color: #111827;
  font-weight: 600;
}

.delete-preview-loading {
  padding: 16px 4px;
  font-size: 13px;
  color: var(--color-text-secondary);
}

.delete-preview-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.delete-target-summary {
  padding: 10px 12px;
  border-radius: var(--radius-sm, 6px);
  background-color: var(--color-surface, #f8fafc);
  border: 1px solid var(--color-border, #e2e8f0);
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.delete-target-sep {
  color: var(--color-text-secondary);
}

.delete-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--color-text-primary);
}

.delete-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--color-danger, #dc2626);
  font-weight: 500;
}

.usage-badges-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.usage-chip {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 600;
  background-color: #fef3c7;
  color: #92400e;
  border: 1px solid #fde68a;
}

.stock-zero-notice {
  padding: 10px 12px;
  border-radius: var(--radius-sm, 6px);
  background-color: #fff7ed;
  border: 1px solid #fed7aa;
  color: #9a3412;
  font-size: 12.5px;
  line-height: 1.5;
}

.archive-effects-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  color: var(--color-text-secondary);
  line-height: 1.5;
}

.modal-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.modal-error-banner {
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background-color: var(--color-danger-bg, rgba(239, 68, 68, 0.1));
  border: 1px solid var(--color-danger-border, rgba(239, 68, 68, 0.3));
  color: var(--color-danger, #ef4444);
  font-size: 13px;
}

.pricing-tiers-box {
  padding: 12px 14px;
  background-color: var(--color-surface, #f8fafc);
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: var(--radius-md, 8px);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pricing-tiers-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--color-border, #e2e8f0);
  padding-bottom: 6px;
}

.pricing-tiers-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-primary);
}

.pricing-tiers-subtitle {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-secondary);
}

.pricing-tiers-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

@media (max-width: 600px) {
  .pricing-tiers-grid {
    grid-template-columns: 1fr;
  }
}

.modal-select-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.modal-select-label {
  font-size: 12.5px;
  font-weight: 500;
  color: #4b5563;
}

.modal-select {
  width: 100%;
  height: 38px;
  padding: 0 12px;
  font-family: var(--font-sans);
  font-size: 13.5px;
  color: var(--color-text-primary);
  background-color: var(--color-bg);
  border: 1px solid var(--color-border-dark);
  border-radius: var(--radius-sm);
  outline: none;
  cursor: pointer;
}

.modal-select:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 1px var(--color-primary);
}

.selection-classify-btn {
  background-color: #2563eb;
  border-color: #3b82f6;
}

.selection-classify-btn:hover:not(:disabled) {
  background-color: #1d4ed8;
  border-color: #60a5fa;
}
</style>
