## Context

The application runs on Vue 3 + Pinia (frontend) and Express + PostgreSQL (backend, also deployed on Vercel serverless). Authentication is strictly stateless JWT via `Authorization: Bearer <token>` stored in `localStorage` (`frontend/src/services/api.ts`, `backend/src/middleware/auth.ts`). There are currently no cookies or external object-storage buckets configured.

Store counter staff work with 2,000–5,000 spare-part and tool SKUs where visually subtle differences (connector ends, thread types, housings) separate otherwise identically named products. The POS (`/sales/new`) relies on fast startup and instant client-side search across `productStore.products`, so image bytes must never bloat ordinary product list queries.

## Goals / Non-Goals

**Goals:**
- Keep `GET /products` fast and lightweight by storing binary images in a separate `product_images` table (`BYTEA`) and projecting only `hasImage` + `imageUpdatedAt`.
- Preserve clean API boundaries (`GET /api/products/:id/image?v=<imageUpdatedAt>`) so storage can later migrate to external object storage (Neon Object Storage / S3 / Vercel Blob) without changing any POS or frontend component.
- Support authenticated image loading with zero auth-cookie/CSRF surface and full browser disk caching (`Cache-Control: private, max-age=31536000, immutable`).
- Fit entire product photos without cropping (`<= 600px` on longest side, `object-fit: contain`) so connector ends and threads are always visible, including in lightbox zoom.
- Make counter UX rock-solid: zero layout shift (same-sized placeholder when no photo exists), live large preview for both mouse hover and `↑`/`↓` keyboard selection in POS search, and click-thumbnail-to-zoom without adding the item while `Enter` still adds the highlighted row.

**Non-Goals:**
- Multiple photos per product (gallery/carousel) — 1 primary recognition photo per product is sufficient.
- Printing product images on thermal receipts or Bon de Caisse invoices.
- External object storage provisioning in this change (deferred; endpoint contract makes future migration drop-in).

## Decisions

### 1. Separate `product_images` Table (`BYTEA`)
- **Choice**: Create `product_images`:
  ```sql
  CREATE TABLE IF NOT EXISTS product_images (
    product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
    mime_type VARCHAR(50) NOT NULL,
    data BYTEA NOT NULL,
    size_bytes INTEGER NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ```
- **Rationale**: Keeps `products` rows narrow and TOAST-free during full-catalog scans (`GET /products?all=true`). Ordinary queries use `LEFT JOIN product_images pi ON pi.product_id = p.id` selecting ONLY `(pi.product_id IS NOT NULL) AS has_image, pi.updated_at AS image_updated_at` — Postgres never reads `pi.data` TOAST chunks for list queries.
- **Alternatives considered**:
  - *Base64 text column on `products`*: Rejected — bloats `products` table pages and risks accidentally selecting image bytes in `SELECT *` or list endpoints.

### 2. Auth-Safe Image Loading: Authenticated Blob Fetch + Versioned Immutable HTTP Cache
- **Choice**: Keep `GET /api/products/:id/image?v=<imageUpdatedAt>` protected by existing `authenticate` (`Authorization: Bearer <token>`).
  - Server responds with:
    - `Content-Type: <mime_type>`
    - `Content-Length: <size_bytes>`
    - `Cache-Control: private, max-age=31536000, immutable`
    - `X-Content-Type-Options: nosniff`
    - `ETag: "pi-<productId>-<updatedAtMs>"`
  - Frontend (`frontend/src/utils/productImageCache.ts`) fetches via existing Axios `api.get('/products/${id}/image', { params: { v: imageUpdatedAt }, responseType: 'blob' })`, stores the created `blob:` URL in an in-memory `Map<string, string>` keyed by `${productId}:${imageUpdatedAt}`, deduplicates concurrent requests in an in-flight `Map<string, Promise<string | null>>`, and revokes superseded `blob:` URLs for the same `productId` when updated or on cache clear.
- **Rationale**:
  - A plain `<img src>` cannot send `Authorization: Bearer` headers.
  - Blob-fetching through `api` works with zero backend auth redesign (no cookies/CSRF, no JWTs or signed tokens leaking in URLs/referrer/browser history), AND still hits the browser's private HTTP disk cache across page reloads because the versioned URL `/api/products/:id/image?v=<imageUpdatedAt>` is stable and marked `private, max-age=31536000, immutable`.
  - When a photo is replaced, `imageUpdatedAt` changes on the refreshed product object, producing a new `?v=...` URL and cache key so the new photo renders immediately.
- **Alternatives considered**:
  - *Auth cookie*: Rejected — requires cross-origin cookie/SameSite/CSRF changes across Vercel/Render deployments.
  - *Short-lived signed query URLs*: Rejected — adds signing/expiry/refresh complexity and breaks long-term `immutable` caching.

### 3. Binary Upload Protocol & Strict Server Validation
- **Choice**: `PUT /api/products/:id/image` accepts raw binary image bytes via route-scoped `express.raw({ type: ['image/webp', 'image/jpeg', 'image/png'], limit: '1mb' })` (no `multer` dependency needed, no +33% base64 wire overhead).
- **Server validation**:
  1. Require `ADMIN` or `MANAGER` role (matching product creation/edit permissions).
  2. Reject empty bodies or payloads exceeding `512 * 1024` bytes (`512 KB`) with HTTP `400` / `413`.
  3. Inspect raw magic bytes of `req.body` (`Buffer`):
     - `image/webp`: `RIFF....WEBP`
     - `image/jpeg`: `FF D8 FF`
     - `image/png`: `89 50 4E 47 0D 0A 1A 0A`
  4. Derive the canonical `mime_type` from the verified magic bytes (rejecting mismatches or unknown signatures with HTTP `400`).
  5. Upsert into `product_images` (`ON CONFLICT (product_id) DO UPDATE`) and return `{ productId, hasImage: true, imageUpdatedAt, mimeType, sizeBytes }`.
- `DELETE /api/products/:id/image` deletes the row (idempotent) and returns `{ productId, hasImage: false, imageUpdatedAt: null }`.

### 4. Client-Side Aspect-Preserving Resize & Safari-Safe WebP → JPEG Fallback
- **Choice**: Implement `frontend/src/utils/imageCompress.ts`:
  - Decode selected/dropped/pasted `File`/`Blob` using `createImageBitmap` (with `HTMLImageElement` fallback).
  - Compute target dimensions preserving full aspect ratio with **no cropping**: if `Math.max(w, h) > 600`, scale both axes by `600 / Math.max(w, h)`; otherwise keep original dimensions.
  - Draw onto an offscreen `<canvas>` (filling white background only if falling back to JPEG so transparent PNGs don't turn black).
  - Attempt `canvas.toBlob(..., 'image/webp', 0.82)` and **explicitly inspect `blob.type === 'image/webp'`** (Safari's canvas often silently returns `image/png` when asked for `image/webp`).
  - If output is not `image/webp`, re-encode as `image/jpeg` (`0.84` quality) on a white-filled canvas.
  - If the encoded blob still exceeds `512 KB`, retry JPEG at `0.70` quality; if still too large, surface a clear user error.

### 5. Counter-Speed UI & Non-Cropping Layout Rules
- **Reusable `<ProductThumbnail>`**: Fixed square frame (`36×36` in POS search results, `32×32` in POS cart, `40×40` in Product Catalog) using `object-fit: contain` inside a light bordered box. Products without photos render an identical-dimension muted placeholder icon so rows never jump or shift horizontally/vertically. Uses `IntersectionObserver` to lazy-trigger authenticated blob loading only when scrolled near view.
- **Click-to-zoom isolation on POS**:
  - In `PosQuickEntryBar.vue` search results: thumbnail binds `@mousedown.stop.prevent` and `@click.stop.prevent="emit('preview-zoom', prod)"`, completely preventing the row's `@mousedown.prevent="handlePickProduct(prod)"` handler from firing! Pressing `Enter` still adds the currently highlighted row as before.
  - In `CreateSaleView.vue` cart rows: clicking the thumbnail opens the same uncropped `<ImageLightboxModal>` (up to `600px` natural display with product name, reference, and `Esc`/backdrop close).
- **Live Large Preview (`PosQuickEntryBar.vue`)**:
  - Whenever search results are open and the currently highlighted product (updated by both mouse hover `mouseenter` AND keyboard `ArrowUp`/`ArrowDown`) has `hasImage`, render a clean `160×160` (`object-fit: contain`) preview card anchored cleanly beside/inside the results panel showing the full uncropped photo, product name, and reference. When the highlighted product has no photo, show a calm compact placeholder (or keep fixed preview pane geometry so results don't jump).
- **Catalog Upload (`ProductListView.vue`)**:
  - Inside the Product Create/Edit modal, include a compact photo dropzone supporting: click to browse, drag-and-drop, and `Ctrl+V` clipboard paste while the modal is open, plus immediate preview (`object-fit: contain`), Replace, and Remove buttons.
  - For **new** products (no `id` yet), hold the compressed image blob in modal state and upload via `PUT /api/products/:newId/image` immediately after `POST /api/products` returns the created product ID.

## Risks / Trade-offs

- **[Blob URL memory growth across very long single-tab POS sessions]** → Mitigation: With ~20–60 KB compressed images and lazy viewport loading, even 1,000 viewed products is ~35 MB RAM; additionally, cap the in-memory `productImageCache` at 500 entries (LRU eviction calling `URL.revokeObjectURL`) while relying on the browser's `immutable` HTTP disk cache for instant re-loads if an evicted thumbnail is viewed again.
- **[Safari canvas WebP silent PNG fallback]** → Mitigation: Explicitly verify `blob.type === 'image/webp'` before accepting WebP, falling back to `image/jpeg` with white canvas fill.
- **[Accidental item addition when clicking a thumbnail in POS search]** → Mitigation: Stop both `mousedown` and `click` propagation on the thumbnail wrapper in `PosQuickEntryBar.vue` and test explicitly.
- **[Future migration to external object storage]** → Mitigation: Frontend depends only on `GET /api/products/:id/image?v=<imageUpdatedAt>` and `hasImage`/`imageUpdatedAt`; backend can later replace `product_images.data` reads/writes with S3/Neon Object Storage without touching any frontend component.

## Migration Plan

1. Startup schema migration in `backend/src/db/schema.ts` creates `product_images` with `CREATE TABLE IF NOT EXISTS` (zero downtime, backwards-compatible with existing products where `hasImage` defaults to `false`).
2. Deploy backend routes and frontend components; existing products work unchanged with uniform placeholders until photos are attached.
3. **Rollback**: Frontend reverts independently; dropping `product_images` cleanly removes binary data with zero impact on `products`, `stock`, or `sales`.
