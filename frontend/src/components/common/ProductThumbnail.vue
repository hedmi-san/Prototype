<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { fetchProductImageUrl, getCachedProductImageUrl } from '../../utils/productImageCache';

interface Props {
  productId: number;
  hasImage?: boolean;
  imageUpdatedAt?: string | null;
  alt?: string;
  size?: number;
  clickable?: boolean;
  eager?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  hasImage: false,
  imageUpdatedAt: null,
  alt: 'Photo produit',
  size: 36,
  clickable: false,
  eager: false,
});

const emit = defineEmits<{
  (e: 'zoom'): void;
}>();

const rootRef = ref<HTMLElement | null>(null);
const src = ref<string | null>(null);
const isVisible = ref<boolean>(props.eager);
let observer: IntersectionObserver | null = null;
let loadToken = 0;

async function loadImage() {
  const token = ++loadToken;
  if (!props.hasImage || !props.imageUpdatedAt || !props.productId) {
    src.value = null;
    return;
  }

  const cached = getCachedProductImageUrl(props.productId, props.imageUpdatedAt);
  if (cached) {
    src.value = cached;
    return;
  }

  if (!isVisible.value && !props.eager) return;

  const url = await fetchProductImageUrl(props.productId, props.imageUpdatedAt);
  if (token === loadToken) {
    src.value = url;
  }
}

watch(
  () => [props.productId, props.hasImage, props.imageUpdatedAt, isVisible.value, props.eager],
  () => {
    void loadImage();
  },
  { immediate: true }
);

onMounted(() => {
  if (props.eager || typeof IntersectionObserver === 'undefined') {
    isVisible.value = true;
    return;
  }
  if (rootRef.value) {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          isVisible.value = true;
          observer?.disconnect();
          observer = null;
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(rootRef.value);
  }
});

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});

function handleMouseDown(event: MouseEvent) {
  if (props.clickable && props.hasImage) {
    event.stopPropagation();
    event.preventDefault();
  }
}

function handleClick(event: MouseEvent) {
  if (props.clickable && props.hasImage) {
    event.stopPropagation();
    event.preventDefault();
    emit('zoom');
  }
}
</script>

<template>
  <div
    ref="rootRef"
    :class="[
      'product-thumb-frame',
      {
        'is-clickable': clickable && hasImage,
        'has-photo': hasImage && !!src,
      },
    ]"
    :style="{ width: `${size}px`, height: `${size}px`, minWidth: `${size}px`, minHeight: `${size}px` }"
    :title="clickable && hasImage ? 'Cliquer pour agrandir la photo' : undefined"
    @mousedown="handleMouseDown"
    @click="handleClick"
  >
    <img
      v-if="hasImage && src"
      :src="src"
      :alt="alt"
      class="thumb-img"
      draggable="false"
    />
    <span v-else class="thumb-placeholder" aria-hidden="true">
      <svg
        :width="Math.max(14, Math.round(size * 0.44))"
        :height="Math.max(14, Math.round(size * 0.44))"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
      >
        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
      </svg>
    </span>
  </div>
</template>

<style scoped>
.product-thumb-frame {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  border: 1px solid var(--color-border);
  background-color: #ffffff;
  overflow: hidden;
  flex-shrink: 0;
  padding: 2px;
  box-sizing: border-box;
  transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
}

.product-thumb-frame.is-clickable {
  cursor: zoom-in;
}

.product-thumb-frame.is-clickable:hover {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px rgba(23, 23, 23, 0.08);
}

.thumb-img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}

.thumb-placeholder {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  background-color: var(--color-bg-subtle);
  color: var(--color-text-tertiary);
  border-radius: 4px;
}
</style>
