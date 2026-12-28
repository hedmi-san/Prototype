## MODIFIED Requirements

### Requirement: Per-Product Inventory Delta Calculation on Sale Edit
The system SHALL compute the signed difference $\Delta_{\text{stock}} = \text{oldQty} - \text{newQty}$ for each product involved in a sale update using the locked in-database `sale_items` as the baseline, updating `stock.physical_quantity` atomically even when the resulting quantity becomes negative.

#### Scenario: Item quantity decreased (Customer returns items)
- **WHEN** a user modifies a sale and reduces the quantity of a product (e.g., from 7 to 3 units)
- **THEN** the system calculates $\Delta_{\text{stock}} = +4$, increases physical stock in `stock` by 4, and logs a `SALE_EDIT` stock movement with `quantity_change = +4`

#### Scenario: Item quantity increased beyond recorded stock
- **WHEN** a user modifies a sale and increases the quantity of a product (e.g., from 1 to 5 units while recorded stock is 2)
- **THEN** the system calculates $\Delta_{\text{stock}} = -4$, updates `stock.physical_quantity` to `-2` without rejecting the edit, and logs a `SALE_EDIT` stock movement with `quantity_change = -4`

#### Scenario: Item removed from invoice
- **WHEN** a user removes an existing product line from a sale invoice
- **THEN** the system calculates $\Delta_{\text{stock}} = +\text{oldQty}$, restores the full quantity back to physical stock, and logs a `SALE_EDIT` movement with `quantity_change = +\text{oldQty}`

#### Scenario: New item added to invoice
- **WHEN** a user adds a new product line not previously on the invoice
- **THEN** the system calculates $\Delta_{\text{stock}} = -\text{newQty}$, upserts a `stock` row if absent, deducts the quantity from `stock.physical_quantity` (allowing negative balances), and logs a `SALE_EDIT` stock movement with `quantity_change = -\text{newQty}`

#### Scenario: Item quantity unchanged
- **WHEN** a product line remains at the exact same quantity in the updated sale
- **THEN** the system calculates $\Delta_{\text{stock}} = 0$ and inserts no row into `stock_movements` for that product

## REMOVED Requirements

### Requirement: Atomic Stock Availability Check with Full Rollback
**Reason**: Store counter operations require selling physically verified shelf stock even when recorded app stock lags behind due to unentered purchases; blocking sales at `physical_quantity = 0` halts counter checkout during peak traffic.
**Migration**: Replaced by `Non-Blocking Negative Stock Allowance on Sale Creation and Edit`, which records exact signed stock deficits in `stock.physical_quantity` and `stock_movements` for later reconciliation via purchases or adjustments.

## ADDED Requirements

### Requirement: Non-Blocking Negative Stock Allowance on Sale Creation and Edit
The database schema and sales API (`POST /sales` and `PUT /sales/:id`) SHALL allow `stock.physical_quantity` to become negative during atomic sale transactions and SHALL automatically create a `stock` row starting from `0` if a sold product does not yet have one.

#### Scenario: Creating a sale exceeding recorded stock
- **WHEN** `POST /sales` is submitted for 5 units of a product whose recorded `stock.physical_quantity` is 2
- **THEN** the transaction succeeds, updates `stock.physical_quantity` to `-3`, logs a `SALE` movement with `quantity_change = -5`, and returns HTTP 201 with the persisted sale

#### Scenario: Creating a sale for a product with no existing stock row
- **WHEN** `POST /sales` is submitted for 3 units of a product that has no row in `stock`
- **THEN** the transaction creates the `stock` row with `physical_quantity = -3` and logs a `SALE` movement with `quantity_change = -3`

#### Scenario: Self-healing reconciliation upon subsequent purchase receipt
- **WHEN** a product has `stock.physical_quantity = -3` and a purchase receipt adds `10` units
- **THEN** `stock.physical_quantity` updates to `7` automatically

### Requirement: Non-Negative Valuation Floor for Negative Stock
Inventory valuation KPIs and reports SHALL preserve and display the true signed `physicalQuantity` (including negative values) while flooring negative quantities at `0` when computing monetary stock valuation totals, box counts, and potential margin.

#### Scenario: Stock valuation report with negative-stock items
- **WHEN** the stock valuation report or dashboard KPIs compute total inventory valuation while one product has `physical_quantity = -3`
- **THEN** the product row exposes `physicalQuantity = -3`, its monetary valuation contribution is floored at `0`, and aggregate stock valuation is not reduced by the deficit
