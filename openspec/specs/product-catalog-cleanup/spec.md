# product-catalog-cleanup Specification

## Purpose
Defines requirements and validation scenarios for maintaining a streamlined product data model without a legacy free-text category attribute, using relational managed categories via `category_id` alongside `tva`, including product creation, updates, querying, search tokenization, and CSV exports.
## Requirements
### Requirement: Product Data Model Without Category Attribute
The system SHALL NOT maintain or expose a legacy free-text `category` VARCHAR column on the `products` table, and SHALL instead associate products with managed categories via a nullable `category_id` foreign key referencing `categories(id)` while retaining `tva` (default 19.00%). Product records SHALL expose `id`, `reference`, `name`, `brand`, `categoryId`, `categoryName`, `description`, `purchasePrice`, `salePrice`, `facturePrice`, `minStockAlert`, `unit`, `boxSize`, `tva`, and `active`.

#### Scenario: Database schema excludes legacy free-text category and includes category_id and tva
- **WHEN** the database migrations and table schema run
- **THEN** the `products` table does not contain a free-text `category` column, contains `category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL`, and contains `tva NUMERIC(5, 2) NOT NULL DEFAULT 19.00`

#### Scenario: Product creation and update API requests
- **WHEN** an authorized user creates or updates a product via `POST /api/products` or `PUT /api/products/:id`
- **THEN** the request accepts optional `tva` (defaulting to 19.00% if omitted) and optional `categoryId` (defaulting to `null` on creation if omitted), and returns `categoryId` and `categoryName` alongside `tva` in the product payload

### Requirement: Streamlined Product Queries and Search Filtering
Product query endpoints and frontend search helpers SHALL support filtering by managed `categoryId` (including `'uncategorized'`) and SHALL search across `reference`, `name`, `brand`, and joined category name.

#### Scenario: User performs text search and category filtering in product catalog
- **WHEN** a user enters a search string and/or selects a category filter on the product catalog view
- **THEN** the backend matches text search against `reference`, `name`, `brand`, and `categories.name` and filters by `category_id` when specified

#### Scenario: User searches for products in autocomplete combobox
- **WHEN** a user types search terms into `AppProductCombobox`
- **THEN** matching tokens are evaluated against product `name`, `reference`, `brand`, and `categoryName`

### Requirement: Category-Free Product and Inventory CSV Exports
CSV export endpoints for product catalog (`GET /api/products/export/csv`) and inventory stock (`GET /api/inventory/export/csv`) SHALL support the `categoryId` query filter and SHALL include a "Catégorie" column populated from the joined `categories.name` (or "Non catégorisé" when unassigned).

#### Scenario: Exporting products CSV with category column
- **WHEN** a user exports products to CSV
- **THEN** the generated CSV file respects any active `categoryId` filter and includes a "Catégorie" column alongside reference, designation, brand, prices, unit, box size, TVA, and status columns

#### Scenario: Exporting inventory stock CSV with category column
- **WHEN** a user exports warehouse stock to CSV
- **THEN** the generated CSV file respects any active `categoryId` filter and includes a "Catégorie" column

