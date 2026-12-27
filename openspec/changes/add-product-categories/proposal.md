## Why

As the product catalog grows, shop staff and managers need a structured way to organize products into managed categories so they can filter inventory and catalog views quickly, maintain consistent naming without typos, and classify products cleanly. Previously, a free-text `category` column was removed during catalog cleanup; this change introduces a proper relational category system with full CRUD management and flexible product classification workflows.

## What Changes

- Introduce a dedicated `categories` database table (`id`, `name`, `description`, `created_at`, `updated_at`) with case-insensitive name uniqueness and add a nullable `category_id` foreign key (`ON DELETE SET NULL`) on the `products` table.
- Add backend Category Management API endpoints (`/api/categories`) supporting list (with assigned product counts), create, edit, and delete (safely unassigning affected products without deleting them), with audit logging and role-based access control (`ADMIN`, `MANAGER`).
- Extend Product APIs (`/api/products`) to accept and return `categoryId` and `categoryName`, filter by `categoryId` (including an "uncategorized" filter), sort by category, search by category name, export a `Catégorie` column in CSV exports, and support bulk product classification via `PATCH /api/products/bulk-category`.
- Extend Inventory APIs (`/api/inventory/stock` and `/api/inventory/export/csv`) to expose `productCategoryId` / `productCategoryName`, filter stock by category, and include a `Catégorie` column in stock CSV exports.
- Add a Category Management UI modal (`CategoryManagerModal.vue`) accessible from the Product Catalog header to create, rename/edit, delete categories (with product count warnings), and view/classify products per category.
- Update the Product Catalog (`ProductListView.vue`), Stock view (`StockView.vue`), and `AppProductCombobox.vue` to filter by category, display category badges, assign a category when creating/editing a product, and bulk-classify selected products directly from the catalog selection toolbar.

## Capabilities

### New Capabilities
- `product-categories`: Relational product category CRUD management (add, edit, delete with safe unassignment), individual and bulk product classification, and category-based filtering, sorting, display, and CSV export across catalog, inventory, and product search comboboxes.

### Modified Capabilities
- `product-catalog-cleanup`: Supersede the "no category" restrictions on product schema, queries, combobox search, and CSV exports by introducing the normalized relational `category_id` reference to `categories(id)` while keeping `tva` and keeping the legacy free-text `category` column removed.

## Impact

- **Database**: `backend/src/db/schema.ts` — new `categories` table, case-insensitive unique index on `categories(LOWER(TRIM(name)))`, `products.category_id` nullable FK (`ON DELETE SET NULL`), and `idx_products_category_id` index.
- **Backend**:
  - New `backend/src/routes/category.routes.ts` mounted at `/api/categories` and `/categories` in `backend/src/app.ts`.
  - Updated `backend/src/routes/product.routes.ts` and `backend/src/routes/inventory.routes.ts`.
- **Frontend**:
  - `frontend/src/types/index.ts` — new `Category` interface, `categoryId`/`categoryName` on `Product`, `productCategoryId`/`productCategoryName` on `Stock`, and `categoryId` filter param.
  - `frontend/src/services/catalog.service.ts` & `frontend/src/services/operations.service.ts` — `categoryService`, `productService.bulkAssignCategory`, and `categoryId` filter parameters.
  - New `frontend/src/stores/category.store.ts` (Pinia store for categories).
  - New `frontend/src/components/products/CategoryManagerModal.vue` and `frontend/src/components/products/BulkCategoryModal.vue` (or unified category classification UI).
  - Updated `frontend/src/views/products/ProductListView.vue`, `frontend/src/views/inventory/StockView.vue`, and `frontend/src/components/common/AppProductCombobox.vue`.
