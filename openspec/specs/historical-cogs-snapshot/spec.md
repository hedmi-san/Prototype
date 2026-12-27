# Historical COGS Snapshot Specification

## Purpose
Preserves historical profit accuracy by snapshotting product purchase prices onto `sale_items.unit_purchase_price` when sales are recorded or edited and calculating dashboard and financial report COGS from the snapshotted cost.

## Requirements

### Requirement: Sale Item Purchase Cost Snapshotting
The system SHALL persist a `unit_purchase_price` snapshot on every `sale_items` record representing the product's catalog `purchase_price` at the time the sale item was recorded, and SHALL backfill existing historical `sale_items` idempotently during schema initialization.

#### Scenario: Backfilling existing historical sale items on migration
- **WHEN** `initSchema()` runs against an existing database containing `sale_items` without `unit_purchase_price`
- **THEN** the system adds `unit_purchase_price NUMERIC(14, 2)` and backfills all `NULL` rows from `products.purchase_price` without overwriting already-populated snapshots

#### Scenario: Snapshotting purchase cost on new sale creation
- **WHEN** a sale is created via `POST /api/sales` while Product A has `products.purchase_price = 1,000`
- **THEN** the created `sale_items` row stores `unit_purchase_price = 1,000`

#### Scenario: Preserving historical cost snapshot on sale edit
- **WHEN** a sale containing Product A (snapshotted at `1,000`) is edited via `PUT /api/sales/:id` after Product A's catalog `purchase_price` increased to `1,250`, modifying Product A's quantity and adding Product B (current catalog `purchase_price = 600`)
- **THEN** the updated `sale_items` row for Product A retains `unit_purchase_price = 1,000` and the newly added row for Product B snapshots `unit_purchase_price = 600`

### Requirement: Immutable Historical COGS Calculation in Reports
The system SHALL compute Cost of Goods Sold (COGS) in both dashboard metrics (`GET /api/reports/dashboard` / `/dashboard-metrics`) and consolidated financial reports (`GET /api/reports/financial`) using `SUM(si.quantity * COALESCE(si.unit_purchase_price, p.purchase_price))`.

#### Scenario: Historical profit remains unchanged after supplier purchase price change
- **WHEN** 10 units of Product A are sold in January while `products.purchase_price = 1,000` (sold at `1,500`, generating `5,000 DA` gross profit), and in February a supplier purchase updates `products.purchase_price` to `1,300`
- **THEN** querying January's dashboard metrics or consolidated financial report continues to report COGS of `10,000 DA` and gross profit of `5,000 DA` rather than recalculating with `1,300 DA`
