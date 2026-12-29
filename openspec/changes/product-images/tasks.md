## 1. Database & Backend Binary Image API

- [x] 1.1 Add `product_images` table (`product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE`, `mime_type VARCHAR(50) NOT NULL`, `data BYTEA NOT NULL`, `size_bytes INTEGER NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`) to `backend/src/db/schema.ts`
- [x] 1.2 Update product read queries and `mapProductRow` in `backend/src/routes/product.routes.ts` (`GET /`, `GET /:id`, `POST /`, `PUT /:id`) to `LEFT JOIN product_images` projecting only `(pi.product_id IS NOT NULL) AS has_image` and `pi.updated_at AS image_updated_at` (never selecting `pi.data`)
- [x] 1.3 Add `GET /api/products/:id/image` in `backend/src/routes/product.routes.ts` protected by `authenticate`, streaming raw `BYTEA` bytes with `Content-Type`, `Content-Length`, `X-Content-Type-Options: nosniff`, `ETag`, and `Cache-Control: private, max-age=31536000, immutable` (returning 404 when absent)
- [x] 1.4 Add `PUT /api/products/:id/image` (using route-scoped `express.raw` + `ADMIN`/`MANAGER` role check + magic-byte inspection for WebP/JPEG/PNG + `512 KB` max-size check + upsert + audit log) and `DELETE /api/products/:id/image` in `backend/src/routes/product.routes.ts`

## 2. Frontend Compression, Auth Blob Cache & Shared Image Components

- [x] 2.1 Update `Product` in `frontend/src/types/index.ts` (`hasImage?: boolean`, `imageUpdatedAt?: string | null`) and add `uploadProductImage` / `deleteProductImage` to `frontend/src/services/catalog.service.ts` (and `product.store.ts` metadata patch helper)
- [x] 2.2 Create `frontend/src/utils/imageCompress.ts` resizing any image file/blob to fit within `600px` on its longest side without cropping (`contain` aspect ratio), checking actual canvas output `blob.type === 'image/webp'` and falling back to white-background `image/jpeg` when unsupported (Safari), enforcing the `512 KB` ceiling
- [x] 2.3 Create `frontend/src/utils/productImageCache.ts` implementing authenticated Axios blob fetching (`/products/:id/image?v=<imageUpdatedAt>`), request deduplication, LRU `blob:` URL management with `URL.revokeObjectURL` cleanup on replacement/eviction/logout
- [x] 2.4 Create `frontend/src/components/common/ProductThumbnail.vue` (fixed-dimension square frame, `object-fit: contain`, same-sized placeholder icon when absent so rows never jump, lazy `IntersectionObserver` loading, optional click-to-zoom event) and `frontend/src/components/common/ImageLightboxModal.vue` (uncropped zoom modal with product name, reference, `Esc`/backdrop dismiss)

## 3. Product Catalog Photo Management

- [x] 3.1 Update `frontend/src/views/products/ProductListView.vue` table to render uniform `<ProductThumbnail>` cells (with click-to-zoom lightbox)
- [x] 3.2 Update the Create/Edit Product modal in `frontend/src/views/products/ProductListView.vue` to add an optional photo dropzone supporting file selection, drag-and-drop, and `Ctrl+V` clipboard paste, uncropped `object-fit: contain` preview, Replace/Remove actions, and post-create/save upload or delete wired to `productStore`

## 4. POS Search & Cart Visual Recognition

- [x] 4.1 Update `frontend/src/components/sales/PosQuickEntryBar.vue` to display fixed `36×36` `<ProductThumbnail>` frames (and matching placeholders) in live search rows, isolate thumbnail clicks (`@mousedown.stop.prevent` + `@click.stop.prevent`) so clicking zooms without adding while `Enter` still adds the highlighted row, and display a live uncropped large preview panel synced to both hover and `↑`/`↓` keyboard highlight
- [x] 4.2 Update `frontend/src/views/sales/CreateSaleView.vue` to display fixed `32×32` `<ProductThumbnail>` frames (and matching placeholders) in active cart rows and wire `<ImageLightboxModal>` for both search-thumbnail zoom and cart-thumbnail zoom (pausing POS shortcuts while lightbox is open)

## 5. Verification & Build Checks

- [x] 5.1 Verify TypeScript compilation and production builds for `backend` (`npm run build` + `npm run build:vercel`) and `frontend` (`npm run build`)
- [x] 5.2 Verify end-to-end flows: `product_images` `BYTEA` isolation (`GET /products` omits bytes), Bearer auth enforcement (401 without token, 200 + `private, max-age=31536000, immutable` with token), magic-byte & size rejection, Safari-safe WebP/JPEG `<= 600px` non-cropping compression, versioned cache busting on replace, Catalog upload/paste/remove, and POS hover/`↑↓` preview + click-thumbnail zoom without adding item
