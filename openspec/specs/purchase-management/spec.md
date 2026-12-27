# Purchase Management Specification

## Purpose
Provides direct purchase restocking, atomic stock increment and movement auditing, per-line opt-out catalog purchase price updates, full purchase edit and cancellation with stock/ledger reconciliation and negative-stock guards, and print-optimized A4 procurement and supplier documents.

## Requirements

### Requirement: Direct Purchase Creation and Atomic Stock Increment
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to record product purchases (`POST /api/purchases`) from a supplier using simple unit prices and line totals (`quantity * unit_price`, without HT/TVA/Timbre breakdown), atomically incrementing store inventory and logging `PURCHASE` stock movements.

#### Scenario: Recording a cash or credit purchase with stock replenishment
- **WHEN** an authorized user creates a purchase with a valid supplier, optional `supplierInvoiceNumber`, `purchaseDate`, `notes`, payment condition (`FULL_CASH`, `CREDIT`, or `PARTIAL_DOWNPAYMENT`), and one or more line items (`productId`, positive `quantity`, non-negative `unitPrice`, `updateProductPrice`)
- **THEN** the system locks target `stock` rows in deterministic `product_id` order (creating any missing `stock` row), increments `stock.physical_quantity` by each line's `quantity`, inserts `PURCHASE` entries (`+quantity`) in `stock_movements`, creates `purchases` (`ACH-...`) and `purchase_items`, records corresponding `supplier_transactions` (plus `supplier_payments` and `supplier_payment_allocations` if cash was paid), updates `suppliers.current_balance`, and logs a `PURCHASE_CREATED` audit entry

#### Scenario: Walk-in cash purchase for FRN-DIVERS
- **WHEN** an authorized user creates a `FULL_CASH` purchase selecting `FRN-DIVERS` (or omitting `supplierId`, which defaults to `FRN-DIVERS`)
- **THEN** the system completes the purchase with `paid_amount = total_amount`, `advance_deducted = 0`, `payment_status = 'PAID'`, posts paired `PURCHASE` and `PAYMENT` ledger entries, and keeps `FRN-DIVERS.current_balance = 0`

### Requirement: Per-Line Opt-Out Catalog Purchase Price Update
The system SHALL pre-fill purchase line unit prices from `products.purchase_price`, allow overriding the unit price per line when supplier costs change, and provide a per-line `updateProductPrice` checkbox so users can selectively update or skip updating `products.purchase_price`.

#### Scenario: Updating catalog purchase price only for checked lines
- **WHEN** a purchase contains Line A (`unitPrice = 1,200`, old catalog price `1,000`, `updateProductPrice = true`) and Line B (`unitPrice = 450`, old catalog price `500`, `updateProductPrice = false`)
- **THEN** the system saves both lines with their respective `unit_price` values in `purchase_items`, updates `products.purchase_price` to `1,200` for Product A with a `PRODUCT_PRICE_UPDATED` audit log, and leaves Product B's `products.purchase_price` unchanged at `500`

#### Scenario: UI default state for per-line price update checkbox
- **WHEN** a user edits a line's unit price in the purchase form to a value different from the product's current `purchasePrice`
- **THEN** the UI displays the price change indicator and defaults that line's `updateProductPrice` checkbox to checked while allowing the user to uncheck it independently of all other lines

### Requirement: Atomic Purchase Modification with Stock and Ledger Reconciliation
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to modify non-cancelled purchases (`PUT /api/purchases/:id`), atomically reconciling per-product stock deltas, supplier ledger total deltas, payment allocations, and opted-in catalog price updates while preventing negative inventory.

#### Scenario: Increasing or decreasing line quantities on purchase edit
- **WHEN** an authorized user edits a purchase and changes Product A from `10` to `15` units and Product B from `8` to `5` units
- **THEN** the system locks all affected `stock` rows in `product_id` order, verifies Product B has `physical_quantity >= 3`, increases Product A stock by `+5` and decreases Product B stock by `-3`, logs `PURCHASE_EDIT` movements tagged with `[<purchaseNumber>-REV-<timestamp>]`, reconciles the supplier ledger for `newTotal - oldTotal`, adjusts `paid_amount`, `payment_status`, and `supplier_payment_allocations`, and logs a `PURCHASE_MODIFIED` audit entry

#### Scenario: Blocking purchase edit when reduced stock was already sold
- **WHEN** a purchase edit attempts to reduce a product's purchased quantity by `6` units but current `stock.physical_quantity` is only `4`
- **THEN** the transaction rolls back completely, leaving `purchases`, `purchase_items`, `stock`, `stock_movements`, and `supplier_transactions` unchanged, and returns HTTP 400 naming the product, available stock (`4`), and required reduction (`6`)

#### Scenario: Preserving zero balance when editing a FRN-DIVERS purchase
- **WHEN** an authorized user edits a purchase belonging to `FRN-DIVERS` and changes `total_amount`
- **THEN** the system posts paired compensating ledger entries (credit note + refund on decrease, or supplemental purchase + cash payment on increase), sets `paid_amount = newTotal` and `payment_status = 'PAID'`, and maintains `FRN-DIVERS.current_balance = 0`

### Requirement: Purchase Cancellation and Deletion Controls
The system SHALL allow only `ADMIN` and `MANAGER` users to cancel a completed purchase (`POST /api/purchases/:id/cancel`) and hard-delete only already-cancelled purchases (`DELETE /api/purchases/:id`), enforcing negative-stock prevention on cancellation.

#### Scenario: Cancelling a completed purchase with sufficient stock
- **WHEN** an `ADMIN` or `MANAGER` cancels a completed purchase and every line item has `stock.physical_quantity >= item.quantity`
- **THEN** the system deducts each line's quantity from `stock`, logs `PURCHASE_CANCEL` (`-quantity`) in `stock_movements`, posts a compensating ledger entry reversing the purchase total (leaving paid cash as advance credit for named suppliers, or paired cash reversal keeping balance `0` for `FRN-DIVERS`), removes `supplier_payment_allocations`, marks `status = 'CANCELLED'` and `payment_status = 'CANCELLED'`, leaves `products.purchase_price` untouched, and logs a `PURCHASE_CANCELLED` audit entry

#### Scenario: Blocking cancellation when stock was partially sold
- **WHEN** an `ADMIN` or `MANAGER` attempts to cancel a purchase containing `20` units of a product whose current `stock.physical_quantity` is `12`
- **THEN** the transaction rolls back completely and returns HTTP 400 indicating insufficient stock to reverse the purchase

#### Scenario: Blocking ACCOUNTANT from cancelling or deleting purchases
- **WHEN** an `ACCOUNTANT` calls `POST /api/purchases/:id/cancel` or `DELETE /api/purchases/:id`
- **THEN** the system rejects the request with HTTP 403

### Requirement: Printable A4 Procurement and Supplier Documents
The system SHALL provide print-optimized monochromatic A4 documents matching the application's print architecture (`@media print`) for purchase and supplier workflows.

#### Scenario: Printing a Bon d'Achat
- **WHEN** a user triggers "Imprimer Bon d'Achat" on a purchase
- **THEN** the system renders a print-optimized A4 financial purchase voucher containing company profile header, supplier details, internal `ACH-...` number, optional supplier invoice/BL reference, purchase date, item table (reference, designation, quantity, unit price, subtotal), grand total, paid/advance/remaining summary, and notes

#### Scenario: Printing a Bon de Réception
- **WHEN** a user triggers "Imprimer Bon de Réception" on a purchase
- **THEN** the system renders a print-optimized A4 physical receiving slip containing company header, supplier details, internal & external BL references, item table (reference, designation, unit, colisage/cartons, quantity received) without unit price clutter, and signature blocks for storekeeper (*Magasinier / Réceptionnaire*) and supplier/driver (*Livreur / Fournisseur*)

#### Scenario: Printing a Reçu de Versement Fournisseur, Extrait de Compte, and Bon de Décharge
- **WHEN** a user prints a supplier payment receipt, supplier statement of account, or advance refund document
- **THEN** the system renders the corresponding A4 document (`Reçu de Versement Fournisseur` with amount in figures/words, method, reference, allocated purchases, and before/after balances; `Extrait de Compte Fournisseur` with period opening/closing balances and double-column ledger; or `Bon de Décharge` for advance refunds)
