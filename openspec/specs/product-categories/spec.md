# product-categories Specification

## Purpose
Defines requirements and scenarios for relational product categories, category CRUD APIs with product counts and audit logging, individual and bulk product classification, and category filtering, sorting, search, and CSV exports across products and inventory.

## Requirements

### Requirement: Relational Product Categories Data Model
The system SHALL maintain a `categories` table containing `id`, `name` (VARCHAR 100, non-empty, case-insensitive unique on trimmed value), `description` (TEXT, default empty string), `created_at`, and `updated_at`. The `products` table SHALL include a nullable `category_id` foreign key referencing `categories(id)` with `ON DELETE SET NULL` and an index on `products(category_id)`.

#### Scenario: Schema initialization creates categories table and product foreign key
- **WHEN** `initSchema()` executes against a fresh or existing database
- **THEN** the `categories` table exists with a case-insensitive unique index on `LOWER(TRIM(name))`
- **AND** the `products` table contains a nullable `category_id` column referencing `categories(id) ON DELETE SET NULL`
- **AND** existing products remain intact with `category_id = NULL`

### Requirement: Category CRUD API with Product Counts and Audit Logging
The backend SHALL expose `/api/categories` (and `/categories`) endpoints allowing authenticated users to list categories with their assigned product count, and allowing `ADMIN` and `MANAGER` users to create, update, and delete categories with audit trail entries.

#### Scenario: Listing categories returns product counts
- **WHEN** an authenticated user requests `GET /api/categories`
- **THEN** the system returns all categories ordered alphabetically by name (case-insensitive)
- **AND** each category includes `id`, `name`, `description`, `productCount` (exact count of products linked via `category_id`), `createdAt`, and `updatedAt`

#### Scenario: Creating a category enforces trimmed case-insensitive uniqueness
- **WHEN** an `ADMIN` or `MANAGER` submits `POST /api/categories` with a valid non-empty `name`
- **THEN** the system trims `name`, creates the category, writes a `CATEGORY_CREATED` audit log entry, and returns HTTP 201 with the created category
- **WHEN** a category with the same trimmed name (ignoring case) already exists
- **THEN** the system rejects the request with HTTP 409 and a descriptive duplicate-name error message

#### Scenario: Updating a category renames it across all assigned products
- **WHEN** an `ADMIN` or `MANAGER` submits `PUT /api/categories/:id` with an updated `name` and/or `description`
- **THEN** the system validates uniqueness excluding `:id`, updates the record, writes a `CATEGORY_UPDATED` audit log entry, and returns the updated category with its `productCount`
- **AND** subsequent product queries automatically reflect the new `categoryName`

#### Scenario: Deleting a category safely unassigns its products
- **WHEN** an `ADMIN` or `MANAGER` submits `DELETE /api/categories/:id`
- **THEN** the system deletes the category, sets `category_id = NULL` on all products previously assigned to that category without deleting any products, writes a `CATEGORY_DELETED` audit log entry, and returns the deleted category ID and `unassignedProductsCount`

#### Scenario: Unauthorized role attempts category mutation
- **WHEN** a user with role `ACCOUNTANT` calls `POST`, `PUT`, or `DELETE` on `/api/categories`
- **THEN** the system responds with HTTP 403 Forbidden

### Requirement: Product Category Assignment and Bulk Classification API
The backend SHALL support assigning or clearing a product's category during product creation, product update, and bulk classification.

#### Scenario: Creating or updating a product with a category
- **WHEN** an authorized user creates (`POST /api/products`) or updates (`PUT /api/products/:id`) a product with a valid `categoryId`
- **THEN** the system validates that the category exists, persists `category_id`, and returns `categoryId` and `categoryName` in the response
- **WHEN** a user updates a product with `categoryId: null`
- **THEN** the system clears `category_id` to `NULL` and returns `categoryId: null` and `categoryName: null`
- **WHEN** a user supplies a non-existent `categoryId`
- **THEN** the system rejects the request with HTTP 400

#### Scenario: Bulk assigning selected products to a category
- **WHEN** an `ADMIN` or `MANAGER` calls `PATCH /api/products/bulk-category` with a non-empty `productIds` array and a valid `categoryId` (or `null` to unassign)
- **THEN** the system updates `category_id` for all matching products in a single database operation, records a `PRODUCTS_BULK_CATEGORY_UPDATED` audit log entry, and returns `{ updatedCount, categoryId, categoryName }`

### Requirement: Category Filtering, Sorting, and CSV Export on Products and Stock
Product and inventory listing and export endpoints SHALL expose category metadata, filter by `categoryId` (including `'uncategorized'`), match category names in text search, and include a `Catégorie` column in CSV exports.

#### Scenario: Filtering products by specific category or uncategorized
- **WHEN** a client requests `GET /api/products?categoryId=<id>`
- **THEN** the system returns only products whose `category_id` equals `<id>` along with accurate pagination totals
- **WHEN** a client requests `GET /api/products?categoryId=uncategorized`
- **THEN** the system returns only products whose `category_id IS NULL`

#### Scenario: Sorting and exporting products with categories
- **WHEN** a client requests `GET /api/products?sortBy=category&sortOrder=asc`
- **THEN** the system orders products alphabetically by category name
- **WHEN** a client exports products via `GET /api/products/export/csv?categoryId=<id>`
- **THEN** the CSV includes only matching products and contains a `Catégorie` column displaying the category name or `Non catégorisé`

#### Scenario: Filtering and exporting inventory stock by category
- **WHEN** a client requests `GET /api/inventory/stock?categoryId=<id>` (or `categoryId=uncategorized`)
- **THEN** each returned stock item includes `productCategoryId` and `productCategoryName`, filtered accordingly
- **WHEN** a client exports stock via `GET /api/inventory/export/csv?categoryId=<id>`
- **THEN** the CSV respects the category filter and includes a `Catégorie` column

### Requirement: Category Management and Product Classification UI
The frontend SHALL provide a Category Manager modal (`CategoryManagerModal.vue`) accessible from the Product Catalog header for creating, editing, deleting categories, and classifying products into a selected category, while keeping table row actions uncluttered.

#### Scenario: User creates and edits a category in CategoryManagerModal
- **WHEN** an `ADMIN` or `MANAGER` clicks "Catégories" in `ProductListView.vue`
- **THEN** `CategoryManagerModal.vue` opens listing all categories with their assigned product counts
- **AND** the user can add a new category, edit an existing category's name/description inline, and immediately see validation errors for duplicate names

#### Scenario: User deletes a category with confirmation warning
- **WHEN** an `ADMIN` or `MANAGER` clicks delete on a category that has assigned products
- **THEN** the UI prompts for confirmation indicating how many products will become "Non catégorisé"
- **AND** upon confirmation, deletes the category, refreshes the category list, and refreshes the product catalog and cached product store

#### Scenario: User selects products to classify for a category from CategoryManagerModal
- **WHEN** an `ADMIN` or `MANAGER` clicks the classify/products action on a category inside `CategoryManagerModal.vue`
- **THEN** the modal presents a searchable product list allowing the user to check products to assign to that category or uncheck currently assigned products to unassign them
- **AND** saving persists the changes via `PATCH /api/products/bulk-category` and refreshes product counts and catalog data

### Requirement: Product Catalog, Stock View, and Combobox Category Integration
The frontend product catalog, stock view, and product search combobox SHALL support filtering by category, displaying category labels, and classifying products individually or in bulk.

#### Scenario: Filtering and displaying categories in ProductListView
- **WHEN** a user visits `ProductListView.vue`
- **THEN** the filter bar displays a category dropdown with "Toutes les catégories", "Non catégorisé", and all managed categories
- **AND** selecting a category filters the paginated table, PDF document generation, and CSV export accordingly
- **AND** each product row displays its category badge (or `—` when uncategorized) without adding extra buttons to the Actions column

#### Scenario: Assigning category via Product Create/Edit modal and Bulk Selection toolbar
- **WHEN** an authorized user opens the Create or Edit Product modal
- **THEN** the form includes a category selector allowing selection of any managed category or "Aucune / Non catégorisé"
- **WHEN** an `ADMIN` or `MANAGER` selects one or more products using table checkboxes and chooses "Classer par catégorie" from the contextual selection toolbar
- **THEN** a classification modal opens allowing assignment of all selected products to a chosen category (or clearing their category) in one action

#### Scenario: Filtering by category in StockView and searching in AppProductCombobox
- **WHEN** a user selects a category in the `StockView.vue` filter bar
- **THEN** the stock table and stock exports filter to products in that category
- **WHEN** a user searches in `AppProductCombobox.vue`
- **THEN** search tokens match `reference`, `name`, `brand`, and `categoryName`, and items with a category display their category label in the dropdown
