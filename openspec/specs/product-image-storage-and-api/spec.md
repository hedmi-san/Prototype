# Product Image Storage and API Specification

## Purpose
Defines dedicated binary (`BYTEA`) product photo storage in PostgreSQL, metadata-only product list projection, Bearer-authenticated versioned image streaming with immutable private caching, server-side binary validation, Safari-safe non-cropping client compression, and authenticated frontend blob caching.

## Requirements

### Requirement: Dedicated Binary Product Image Storage
The system SHALL store product photos in a dedicated `product_images` table using PostgreSQL `BYTEA` (`product_id` primary key with `ON DELETE CASCADE`, `mime_type`, `data`, `size_bytes`, `updated_at`), keeping raw image bytes completely separate from the `products` table and ordinary product list payloads.

#### Scenario: Product list queries exclude binary image payloads
- **WHEN** a client requests `GET /api/products` (paginated or `all=true`) or `GET /api/products/:id`
- **THEN** each returned product includes only lightweight metadata (`hasImage: boolean` and `imageUpdatedAt: string | null`) without reading or serializing `product_images.data`

#### Scenario: Deleting a product cascades image cleanup
- **WHEN** a product with an attached photo is deleted from `products`
- **THEN** its corresponding row in `product_images` is automatically removed via `ON DELETE CASCADE`

### Requirement: Authenticated Versioned Image Streaming and Caching
The backend SHALL expose `GET /api/products/:id/image` behind existing Bearer JWT authentication (`authenticate`) and serve versioned URLs (`?v=<imageUpdatedAt>`) with immutable private HTTP cache headers.

#### Scenario: Authorized fetch of an existing product image
- **WHEN** an authenticated user requests `GET /api/products/:id/image?v=<imageUpdatedAt>` with a valid `Authorization: Bearer` header
- **THEN** the server responds with HTTP 200, raw binary image bytes, `Content-Type` matching the stored `mime_type`, `X-Content-Type-Options: nosniff`, `ETag`, and `Cache-Control: private, max-age=31536000, immutable`

#### Scenario: Unauthenticated request is rejected
- **WHEN** a request to `GET /api/products/:id/image` lacks a valid `Authorization: Bearer` token
- **THEN** the server responds with HTTP 401

#### Scenario: Requesting image for a product without an image
- **WHEN** an authenticated user requests `GET /api/products/:id/image` for a product that has no row in `product_images`
- **THEN** the server responds with HTTP 404

#### Scenario: Replaced image busts cache immediately via version query
- **WHEN** a product's image is replaced via `PUT /api/products/:id/image`
- **THEN** `product_images.updated_at` updates to a new timestamp, `imageUpdatedAt` reflects the new value upon product refresh, and the frontend requests the new versioned URL `?v=<newImageUpdatedAt>` without serving stale cached bytes

### Requirement: Authenticated Image Upload and Deletion with Server Validation
The backend SHALL expose `PUT /api/products/:id/image` and `DELETE /api/products/:id/image` for authorized catalog roles (`ADMIN`, `MANAGER`), validating binary image format and size on the server before persisting.

#### Scenario: Valid binary WebP, JPEG, or PNG upload
- **WHEN** an `ADMIN` or `MANAGER` submits `PUT /api/products/:id/image` with raw image bytes (`<= 512 KB`) whose magic bytes match `image/webp`, `image/jpeg`, or `image/png`
- **THEN** the server upserts the row in `product_images`, records an audit log entry, and returns HTTP 200 with `{ productId, hasImage: true, imageUpdatedAt, mimeType, sizeBytes }`

#### Scenario: Invalid MIME type, spoofed magic bytes, or oversized payload rejected
- **WHEN** a `PUT /api/products/:id/image` upload has unsupported `Content-Type`, fails binary magic-byte inspection (e.g., renamed text/SVG/HTML file), or exceeds `512 KB`
- **THEN** the server rejects the upload with HTTP 400 (or 413) without modifying `product_images`

#### Scenario: Deleting a product photo
- **WHEN** an `ADMIN` or `MANAGER` calls `DELETE /api/products/:id/image`
- **THEN** the server deletes any row for that `product_id` in `product_images` and returns HTTP 200 with `{ productId, hasImage: false, imageUpdatedAt: null }`

### Requirement: Aspect-Preserving Client Compression with Safari-Safe Fallback
Before uploading a product photo, the frontend SHALL resize the image to fit within `600px` on its longest side without cropping and verify canvas output MIME type before uploading.

#### Scenario: Fitting wide or tall spare-part photos without cropping
- **WHEN** a user attaches a `2000×1000` (or `1000×2000`) photo
- **THEN** the client compressor scales it proportionally to `600×300` (or `300×600`) with zero cropping so the full part silhouette (including connector ends and threads) is preserved

#### Scenario: WebP output verified with JPEG fallback on unsupported browsers
- **WHEN** the browser canvas exports `image/webp` successfully (`blob.type === 'image/webp'`)
- **THEN** the client uploads the `image/webp` blob
- **WHEN** the browser canvas fails to produce `image/webp` (e.g., Safari returning `image/png`)
- **THEN** the client detects the non-WebP output type and falls back to encoding `image/jpeg` (composited onto a white background) before uploading

### Requirement: Authenticated Frontend Blob Cache with Lazy Loading
Because backend endpoints require `Authorization: Bearer` headers, the frontend SHALL load product images through an authenticated Axios blob-fetch cache keyed by `(productId, imageUpdatedAt)` rather than unauthenticated `<img src>` requests.

#### Scenario: Deduplicated authenticated fetch and LRU cleanup
- **WHEN** multiple UI placements render the same `(productId, imageUpdatedAt)` concurrently
- **THEN** the cache issues a single authenticated `GET /api/products/:id/image?v=<imageUpdatedAt>` request, shares the resulting `blob:` URL across all consumers, and revokes obsolete `blob:` URLs when a product's `imageUpdatedAt` changes or LRU bounds are reached
