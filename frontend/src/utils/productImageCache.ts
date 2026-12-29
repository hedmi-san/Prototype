import api from '../services/api';

const MAX_CACHE_ENTRIES = 500;

interface CacheEntry {
  productId: number;
  version: string;
  objectUrl: string;
}

const urlCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<string | null>>();

function makeKey(productId: number, version: string): string {
  return `${productId}:${version}`;
}

function evictStaleVersionsForProduct(productId: number, keepKey?: string) {
  for (const [key, entry] of urlCache.entries()) {
    if (entry.productId === productId && key !== keepKey) {
      URL.revokeObjectURL(entry.objectUrl);
      urlCache.delete(key);
    }
  }
}

function enforceLruBound() {
  while (urlCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = urlCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = urlCache.get(oldestKey);
    if (oldest) {
      URL.revokeObjectURL(oldest.objectUrl);
    }
    urlCache.delete(oldestKey);
  }
}

export function getCachedProductImageUrl(productId: number, version?: string | null): string | null {
  if (!productId || !version) return null;
  const key = makeKey(productId, version);
  const existing = urlCache.get(key);
  if (!existing) return null;
  // Refresh LRU order
  urlCache.delete(key);
  urlCache.set(key, existing);
  return existing.objectUrl;
}

/**
 * Fetches a product image through the authenticated Axios client (sending
 * Authorization: Bearer) using the immutable versioned URL ?v=<imageUpdatedAt>,
 * deduplicating concurrent requests and caching the resulting blob: URL.
 */
export async function fetchProductImageUrl(
  productId: number,
  version?: string | null
): Promise<string | null> {
  if (!productId || !version) return null;

  const key = makeKey(productId, version);
  const cached = getCachedProductImageUrl(productId, version);
  if (cached) return cached;

  const pending = inFlight.get(key);
  if (pending) return pending;

  const promise = (async () => {
    try {
      const response = await api.get(`/products/${productId}/image`, {
        params: { v: version },
        responseType: 'blob',
      });
      const blob = response.data as Blob;
      if (!blob || blob.size === 0) return null;

      const objectUrl = URL.createObjectURL(blob);
      evictStaleVersionsForProduct(productId, key);
      urlCache.set(key, { productId, version, objectUrl });
      enforceLruBound();
      return objectUrl;
    } catch {
      return null;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, promise);
  return promise;
}

export function invalidateProductImage(productId: number) {
  evictStaleVersionsForProduct(productId);
}

export function clearProductImageCache() {
  for (const entry of urlCache.values()) {
    URL.revokeObjectURL(entry.objectUrl);
  }
  urlCache.clear();
  inFlight.clear();
}
