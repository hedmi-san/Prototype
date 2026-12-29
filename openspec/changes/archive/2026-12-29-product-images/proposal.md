## Why

Store counter staff frequently handle visually similar spare parts, connectors, and tools whose names and references differ by only a few characters. Giving users the ability to attach a photo to any product — and displaying non-cropped thumbnails, hover/keyboard previews, and click-to-zoom lightboxes across the POS and Product Catalog — enables instant visual recognition and customer confirmation without slowing down POS startup or search speed.

## What Changes

- **Dedicated Binary Image Storage (`product_images` table)**: Add a separate `product_images` table in PostgreSQL storing raw binary image bytes (`BYTEA`), `mime_type`, `size_bytes`, and `updated_at` (with a 1:1 `ON DELETE CASCADE` foreign key to `products.id`). Ordinary `GET /products` queries perform a lightweight metadata-only `LEFT JOIN` returning only `hasImage: boolean` and `imageUpdatedAt: string | null`, keeping image bytes completely out of product list payloads.
- **Authenticated Versioned Image Endpoints**: Add `GET /api/products/:id/image?v=<imageUpdatedAt>`, `PUT /api/products/:id/image`, and `DELETE /api/products/:id/image` behind existing `authenticate` middleware (with role guards for mutations). `GET` streams raw bytes with `Cache-Control: private, max-age=31536000, immutable` so browser disk caching works seamlessly and replaced photos refresh immediately upon version change. Because API auth uses `Authorization: Bearer` headers, the frontend loads images via an authenticated blob-fetch cache keyed by `(productId, imageUpdatedAt)`.
- **Client-Side Aspect-Preserving Compression & Server Validation**: Resize uploaded/pasted photos in the browser to fit within `600px` on the longest side **without cropping** (`contain` semantics so connector ends/threads remain visible), exporting WebP when actually supported by the browser canvas (verifying output MIME type and falling back to JPEG for Safari/unsupported browsers). Validate MIME type, magic bytes, and maximum byte size on the server as well.
- **Product Catalog Image Management**: Add optional photo attach, drag-and-drop, `Ctrl+V` clipboard paste, replace, and delete controls inside the Product Create/Edit modal in `ProductListView.vue`, plus consistent thumbnails (and same-sized placeholders) in the catalog table.
- **POS Counter Visual Recognition**: Display fixed-size thumbnails (and same-sized placeholders so rows never shift) in `PosQuickEntryBar.vue` live search results and `CreateSaleView.vue` cart rows. Clicking any thumbnail opens a clean uncropped lightbox zoom **without** adding or selecting the item (`Enter` still adds the highlighted search row), and hovering or navigating search results with `↑`/`↓` displays a live large preview card.

## Capabilities

### New Capabilities
- `product-image-storage-and-api`: Dedicated `product_images` `BYTEA` table, metadata-only product list projection (`hasImage`, `imageUpdatedAt`), authenticated versioned image streaming (`Cache-Control: private, max-age=31536000, immutable`), upload/delete endpoints with strict server-side type/magic-byte/size validation, and authenticated frontend blob-URL cache with client-side `<= 600px` aspect-preserving WebP/JPEG compression.
- `product-image-ui`: Product catalog photo management (upload, drag-and-drop, `Ctrl+V` paste, replace, remove, catalog thumbnails) and POS visual recognition (fixed-size thumbnails & zero-jump placeholders in search results and cart rows, live large preview synced to hover and `↑`/`↓` keyboard highlight, and click-thumbnail-to-zoom lightbox that does not trigger item addition).

### Modified Capabilities
<!-- No existing archived spec requirements are being broken or altered; all behavior is additive. -->

## Impact

- **Database**: New `product_images` table in `backend/src/db/schema.ts` (zero changes to existing `products` columns; clean path to swap storage backend to external object storage later without changing frontend endpoints).
- **Backend**:
  - `backend/src/routes/product.routes.ts`: extend product read queries with `hasImage` and `imageUpdatedAt`; add `GET`, `PUT`, `DELETE /api/products/:id/image` routes with raw binary upload handling (`express.raw`) and magic-byte + size validation.
- **Frontend**:
  - `frontend/src/types/index.ts`: add `hasImage?: boolean` and `imageUpdatedAt?: string | null` to `Product`.
  - `frontend/src/services/catalog.service.ts`: add `uploadProductImage` and `deleteProductImage`.
  - New utilities & components: `frontend/src/utils/imageCompress.ts` (<=600px non-cropping WebP→JPEG compressor), `frontend/src/utils/productImageCache.ts` (authenticated blob fetch + objectURL cache), `frontend/src/components/common/ProductThumbnail.vue`, and `frontend/src/components/common/ImageLightboxModal.vue`.
  - Updates to `frontend/src/views/products/ProductListView.vue`, `frontend/src/components/sales/PosQuickEntryBar.vue`, and `frontend/src/views/sales/CreateSaleView.vue`.
- **Dependencies**: None (uses native browser Canvas/Blob/IntersectionObserver APIs and Express built-in `express.raw`).
