## Context

The application is a single-store tool distribution and shop management system (PostgreSQL + Express TypeScript backend; Vue 3 + Pinia + Vite TypeScript frontend, French UI). Previously, the `product-catalog-cleanup` change removed an unmanaged free-text `category` VARCHAR column from `products` because free-text values drifted and were not actively maintained. Now the shop requires a structured, relational product category system so staff can create, edit, and delete categories cleanly, classify individual or multiple products into categories, and filter products and inventory by category.

Existing product workflows already include:
- Server-side paginated and filtered product catalog (`ProductListView.vue` + `GET /api/products`) with multi-row checkbox selection and a contextual selection action bar.
- Single-row "Modifier" edit modal (`catalog-actions` spec requires keeping row actions uncluttered with only the "Modifier" button).
- Server-side paginated stock table (`StockView.vue` + `GET /api/inventory/stock`) and CSV exports.
- Client-side cached product combobox (`AppProductCombobox.vue` backed by `useProductStore`) used in sales, purchases, and initial stock receipts.

## Goals / Non-Goals

**Goals:**
- Provide a normalized `categories` table with case-insensitive unique names and an optional `description`.
- Link products to categories via a nullable `products.category_id` foreign key with `ON DELETE SET NULL` so deleting a category never breaks or deletes products, sales, or stock records.
- Expose full CRUD endpoints for categories (`/api/categories`) with assigned product counts, audit logging, and `ADMIN`/`MANAGER` write protection.
- Support flexible product classification through three complementary workflows:
  1. Single-product classification inside the Product Create/Edit modal.
  2. Bulk classification of selected products from `ProductListView`'s contextual selection bar (`PATCH /api/products/bulk-category`).
  3. Category-centric product assignment inside the Category Manager modal (select a category, check/uncheck products to classify or unassign).
- Enable category filtering (including an "Uncategorized / Non catégorisé" option), sorting, display, search matching, and CSV export across Product Catalog, Stock & Inventory, and `AppProductCombobox`.

**Non-Goals:**
- Hierarchical/nested subcategories (flat single-level categories cover current shop needs cleanly).
- Multi-category tagging (many-to-many join table); each product belongs to zero or one category.
- Category columns in Excel stock import templates (existing Excel imports continue to work unchanged, creating uncategorized products that can be bulk-classified afterward).
- Separate top-level sidebar route for categories (management lives inside a dedicated modal triggered from the Product Catalog header to keep navigation uncluttered).

## Decisions

### 1. Normalized `categories` table with nullable `products.category_id` (`ON DELETE SET NULL`)
- **Decision**: Create a `categories` table (`id`, `name`, `description`, `created_at`, `updated_at`) with a unique functional index `LOWER(TRIM(name))` and add `category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL` to `products`.
- **Rationale**: Relational integrity prevents spelling drift, makes renaming a category propagate instantaneously to all assigned products, and `ON DELETE SET NULL` guarantees deleting a category safely moves its products back to "Non catégorisé" without cascading deletions or blocking cleanup.
- **Alternatives considered**:
  - *Free-text column on `products`*: Rejected because renaming or deleting a category requires rewriting product rows and cannot represent empty categories before products are assigned.
  - *`ON DELETE RESTRICT`*: Rejected because the user explicitly wants to be able to delete categories without manually unassigning every product first; showing the assigned product count in the delete confirmation dialog provides sufficient safety.

### 2. Dedicated `/api/categories` router + `PATCH /api/products/bulk-category`
- **Decision**: Mount `category.routes.ts` at `/api/categories` (and `/categories`) for `GET`, `POST`, `PUT /:id`, `DELETE /:id`, and add `PATCH /api/products/bulk-category` in `product.routes.ts` accepting `{ productIds: number[], categoryId: number | null }`.
- **Rationale**: Keeps category lifecycle concerns cleanly separated from product CRUD, follows the exact route mounting convention in `app.ts`, and executes bulk classification in a single parameterized SQL `UPDATE ... WHERE id = ANY($2::int[])` query for speed and atomicity.
- **Role permissions**: Read (`GET`) is available to all authenticated users (`ADMIN`, `MANAGER`, `ACCOUNTANT`) so everyone can filter and view categories; write operations (`POST`, `PUT`, `DELETE`, `PATCH /bulk-category`) require `ADMIN` or `MANAGER` (and `PUT /api/products/:id` retains its existing `ADMIN`, `MANAGER`, `ACCOUNTANT` role set).

### 3. Special `categoryId=uncategorized` filter value
- **Decision**: Support `categoryId` query parameter on `GET /api/products`, `GET /api/products/export/csv`, `GET /api/inventory/stock`, and `GET /api/inventory/export/csv` accepting either a positive integer category ID or the literal `'uncategorized'` (filtering `p.category_id IS NULL`).
- **Rationale**: After enabling categories on an existing shop database, all existing products start uncategorized. Letting managers filter directly for "Non catégorisé" makes it fast to locate and classify remaining products.

### 4. Dual-entry classification UX without cluttering table rows
- **Decision**: Keep the `ProductListView.vue` table actions column limited to the single "Modifier" button (honoring `catalog-actions` spec). Expose category management via a `"Catégories"` button in the page header (`CategoryManagerModal.vue`) and bulk classification via `"Classer par catégorie"` in the contextual selection bar (`BulkCategoryModal.vue`), plus a category `<select>` inside the Product Create/Edit modal.
- **Rationale**: Users can manage categories and immediately pick products for a category in one place, OR filter/select products in the catalog table and bulk-assign them, OR classify on product creation/edit—without adding visual clutter to every table row.

### 5. Shared Pinia `categoryStore` + `productStore` invalidation
- **Decision**: Create `frontend/src/stores/category.store.ts` to cache and share categories across `ProductListView`, `StockView`, and modals, and call `productStore.fetchProducts(true)` whenever categories are renamed, deleted, or assigned so `AppProductCombobox` stays immediately fresh.
- **Rationale**: Prevents stale category labels in POS/purchase comboboxes when a manager edits or deletes a category during the same session.

## Risks / Trade-offs

- **Risk**: Existing `schema.ts` migration drops legacy `products.category` column; column ambiguity in `product.routes.ts` and `inventory.routes.ts` when adding `LEFT JOIN categories c` (both `products` and `categories` have `id`, `name`, `created_at`, `updated_at`).
  → **Mitigation**: Explicitly prefix all `products` columns with `p.` in `SELECT`, `WHERE`, and `ORDER BY` clauses wherever `categories c` is joined, and keep `ALTER TABLE products DROP COLUMN IF EXISTS category;` untouched while adding `category_id`.
- **Risk**: Large catalogs when opening the product checklist inside `CategoryManagerModal.vue`.
  → **Mitigation**: Use client-side filtering over `productStore.fetchProducts()` with a live search box and "Afficher uniquement non catégorisés / cette catégorie" filter tabs so managers can quickly locate products even in catalogs with hundreds or thousands of items.
- **Risk**: Deleting a category that has assigned products by accident.
  → **Mitigation**: Display the exact `productCount` on every category row and require an explicit confirmation dialog stating how many products will become "Non catégorisé" before executing `DELETE /api/categories/:id`.

## Migration Plan

1. Schema initialization in `backend/src/db/schema.ts` is fully idempotent (`CREATE TABLE IF NOT EXISTS categories`, `CREATE UNIQUE INDEX IF NOT EXISTS`, `ALTER TABLE products ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL`, `CREATE INDEX IF NOT EXISTS idx_products_category_id`).
2. Existing products automatically start with `category_id = NULL` ("Non catégorisé") with zero data loss or downtime.
3. Rollback (if ever needed) simply reverts code and optionally drops `products.category_id` and `categories` without affecting sales, purchases, or stock tables.
