## 1. Database Schema & Migrations

- [x] 1.1 Add `categories` table (`id`, `name`, `description`, `created_at`, `updated_at`) and case-insensitive unique index `idx_categories_name_lower` on `LOWER(TRIM(name))` in `backend/src/db/schema.ts`
- [x] 1.2 Add nullable `category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL` column to `products` table definition, idempotent `ALTER TABLE products ADD COLUMN IF NOT EXISTS category_id ...` migration, and `idx_products_category_id` index in `backend/src/db/schema.ts`

## 2. Backend Category & Product/Inventory APIs

- [x] 2.1 Create `backend/src/routes/category.routes.ts` implementing `GET /` (with `productCount`), `POST /`, `PUT /:id`, and `DELETE /:id` (returning `unassignedProductsCount`), with `ADMIN`/`MANAGER` role guards, case-insensitive duplicate checks (HTTP 409), and audit logging (`CATEGORY_CREATED`, `CATEGORY_UPDATED`, `CATEGORY_DELETED`)
- [x] 2.2 Mount `categoryRoutes` at `/api/categories` and `/categories` in `backend/src/app.ts`
- [x] 2.3 Update `backend/src/routes/product.routes.ts` to join `categories`, expose `categoryId` and `categoryName` on all product responses, support `categoryId` filtering (specific ID or `'uncategorized'`), search across category name, sort by `category`, validate/save `categoryId` in `POST /` and `PUT /:id`, and include `Catégorie` in CSV exports
- [x] 2.4 Add `PATCH /api/products/bulk-category` endpoint in `backend/src/routes/product.routes.ts` (for `ADMIN`, `MANAGER`) to batch-assign or clear `category_id` for a list of `productIds` with validation and `PRODUCTS_BULK_CATEGORY_UPDATED` audit logging
- [x] 2.5 Update `backend/src/routes/inventory.routes.ts` (`GET /stock` and `GET /export/csv`) to join `categories`, expose `productCategoryId` and `productCategoryName`, filter by `categoryId` (specific ID or `'uncategorized'`), include category name in text search, and add a `Catégorie` column to stock CSV exports

## 3. Frontend Types, Services & Store

- [x] 3.1 Add `Category` interface, `categoryId`/`categoryName` fields to `Product`, `productCategoryId`/`productCategoryName` fields to `Stock`, `'category'` to `ProductSortBy`, and `categoryId` to `ProductQueryParams` and `PaginationParams` in `frontend/src/types/index.ts`
- [x] 3.2 Add `categoryService` (`getCategories`, `createCategory`, `updateCategory`, `deleteCategory`) and `productService.bulkAssignCategory` in `frontend/src/services/catalog.service.ts`, and forward `categoryId` in product and inventory CSV export methods (`catalog.service.ts` and `operations.service.ts`)
- [x] 3.3 Create Pinia store `frontend/src/stores/category.store.ts` to fetch, cache, create, update, and delete categories cleanly across views and modals

## 4. Frontend Category Management & Classification Modals

- [x] 4.1 Create `frontend/src/components/products/CategoryManagerModal.vue` supporting category listing with product counts, inline add/edit forms with duplicate error feedback, delete confirmation displaying affected product count, and a category-centric product classification panel to search and check/uncheck products for any selected category
- [x] 4.2 Create `frontend/src/components/products/BulkCategoryModal.vue` to classify selected products into a chosen category or clear their category ("Non catégorisé") via `productService.bulkAssignCategory`

## 5. Frontend Catalog, Stock & Combobox Integration

- [x] 5.1 Update `frontend/src/views/products/ProductListView.vue` to add the "Catégories" header button, category filter dropdown ("Toutes les catégories", "Non catégorisé", managed categories), sortable `Catégorie` table column (preserving only the "Modifier" button in row actions), category `<select>` in the Create/Edit Product modal, "Classer par catégorie" action in the contextual selection bar, and `categoryId` propagation to exports and PDF documents
- [x] 5.2 Update `frontend/src/views/inventory/StockView.vue` to add a category filter dropdown, display product category metadata, and pass `categoryId` to stock queries, exports, and document generation
- [x] 5.3 Update `frontend/src/components/common/AppProductCombobox.vue` to match `product.categoryName` in search tokens and display a subtle category badge on dropdown items, and ensure `productStore.fetchProducts(true)` runs after category edits/deletions/assignments

## 6. Verification & Build Checks

- [x] 6.1 Run backend and frontend TypeScript builds (`npm run build` in `backend` and `frontend`) to verify zero type or compile errors
- [x] 6.2 Verify end-to-end flows: create/edit/delete categories, duplicate-name rejection, single-product classification, bulk classification from catalog selection, category-centric product selection in `CategoryManagerModal`, category filtering on Products and Stock (including "Non catégorisé"), CSV exports with `Catégorie` column, and combobox search by category
