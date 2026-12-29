<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { fetchProductImageUrl, getCachedProductImageUrl } from '../../utils/productImageCache';

interface LightboxProduct {
  id: number;
  name: string;
  reference: string;
  brand?: string;
  hasImage?: boolean;
  imageUpdatedAt?: string | null;
}

interface Props {
  product: LightboxProduct | null;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const imgUrl = ref<string | null>(null);
const loading = ref(false);
let token = 0;

watch(
  () => props.product,
  async (prod) => {
    const req = ++token;
    if (!prod || !prod.hasImage || !prod.imageUpdatedAt) {
      imgUrl.value = null;
      loading.value = false;
      return;
    }
    const cached = getCachedProductImageUrl(prod.id, prod.imageUpdatedAt);
    if (cached) {
      imgUrl.value = cached;
      loading.value = false;
      return;
    }
    loading.value = true;
    const fetched = await fetchProductImageUrl(prod.id, prod.imageUpdatedAt);
    if (req === token) {
      imgUrl.value = fetched;
      loading.value = false;
    }
  },
  { immediate: true }
);

function handleKeyDown(event: KeyboardEvent) {
  if (!props.product) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown, true);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeyDown, true);
});
</script>

<template>
  <Teleport to="body">
    <div v-if="product" class="lightbox-backdrop" role="dialog" aria-modal="true" @click.self="emit('close')">
      <div class="lightbox-card">
        <header class="lightbox-header">
          <div class="lightbox-title-group">
            <strong class="lightbox-name">{{ product.name }}</strong>
            <div class="lightbox-meta">
              <span class="lightbox-ref font-mono">{{ product.reference }}</span>
              <span v-if="product.brand" class="lightbox-brand">{{ product.brand }}</span>
            </div>
          </div>
          <button type="button" class="lightbox-close-btn" title="Fermer (Échap)" @click="emit('close')">
            &times;
          </button>
        </header>

        <div class="lightbox-body">
          <div v-if="loading" class="lightbox-loading">Chargement de la photo...</div>
          <img
            v-else-if="imgUrl"
            :src="imgUrl"
            :alt="product.name"
            class="lightbox-image"
          />
          <div v-else class="lightbox-empty">Aucune photo disponible pour ce produit.</div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.lightbox-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100000;
  background-color: rgba(15, 15, 15, 0.72);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.lightbox-card {
  background-color: #ffffff;
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-modal);
  max-width: min(680px, 94vw);
  width: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.lightbox-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--color-border);
  background-color: var(--color-bg-subtle);
}

.lightbox-title-group {
  min-width: 0;
}

.lightbox-name {
  display: block;
  font-size: 14.5px;
  font-weight: 700;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lightbox-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.lightbox-ref {
  font-size: 12px;
  color: var(--color-text-secondary);
}

.lightbox-brand {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background-color: var(--color-surface);
  color: var(--color-text-secondary);
}

.lightbox-close-btn {
  width: 30px;
  height: 30px;
  border-radius: 6px;
  border: 1px solid var(--color-border-dark);
  background-color: #ffffff;
  color: var(--color-text-primary);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  flex-shrink: 0;
}

.lightbox-close-btn:hover {
  background-color: var(--color-surface);
}

.lightbox-body {
  padding: 16px;
  background-color: #fafafa;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 280px;
  max-height: 75vh;
}

.lightbox-image {
  max-width: 100%;
  max-height: min(600px, 70vh);
  width: auto;
  height: auto;
  object-fit: contain;
  border-radius: 6px;
  background-color: #ffffff;
  box-shadow: var(--shadow-sm);
}

.lightbox-loading,
.lightbox-empty {
  font-size: 13px;
  color: var(--color-text-secondary);
}

.font-mono {
  font-family: var(--font-mono);
}
</style>
