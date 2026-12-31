## MODIFIED Requirements

### Requirement: Atomic Purchase Modification with Stock and Ledger Reconciliation
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to modify received purchases (`status = 'COMPLETED'`) via `PUT /api/purchases/:id`, atomically reconciling per-product stock deltas, supplier ledger total deltas, payment allocations, and opted-in catalog price updates while preventing negative inventory. Pre-reception bons (`PENDING`, `CONFIRMED`) SHALL NOT be modified through this endpoint and SHALL use the order edit endpoint instead.

#### Scenario: Increasing or decreasing line quantities on purchase edit
- **WHEN** an authorized user edits a `COMPLETED` purchase and changes Product A from `10` to `15` units and Product B from `8` to `5` units
- **THEN** the system locks all affected `stock` rows in `product_id` order, verifies Product B has `physical_quantity >= 3`, increases Product A stock by `+5` and decreases Product B stock by `-3`, logs `PURCHASE_EDIT` movements tagged with `[<purchaseNumber>-REV-<timestamp>]`, reconciles the supplier ledger for `newTotal - oldTotal`, adjusts `paid_amount`, `payment_status`, and `supplier_payment_allocations`, and logs a `PURCHASE_MODIFIED` audit entry

#### Scenario: Blocking purchase edit when reduced stock was already sold
- **WHEN** a purchase edit attempts to reduce a product's purchased quantity by `6` units but current `stock.physical_quantity` is only `4`
- **THEN** the transaction rolls back completely, leaving `purchases`, `purchase_items`, `stock`, `stock_movements`, and `supplier_transactions` unchanged, and returns HTTP 400 naming the product, available stock (`4`), and required reduction (`6`)

#### Scenario: Preserving zero balance when editing a FRN-DIVERS purchase
- **WHEN** an authorized user edits a `COMPLETED` purchase belonging to `FRN-DIVERS` and changes `total_amount`
- **THEN** the system posts paired compensating ledger entries (credit note + refund on decrease, or supplemental purchase + cash payment on increase), sets `paid_amount = newTotal` and `payment_status = 'PAID'`, and maintains `FRN-DIVERS.current_balance = 0`

#### Scenario: Rejecting full purchase edit on a pre-reception bon
- **WHEN** a user calls `PUT /api/purchases/:id` on a bon whose status is `PENDING` or `CONFIRMED`
- **THEN** the system rejects the request with HTTP 400 and applies no stock or ledger change

### Requirement: Purchase Cancellation and Deletion Controls
The system SHALL allow only `ADMIN` and `MANAGER` users to cancel a purchase (`POST /api/purchases/:id/cancel`) and hard-delete only already-cancelled purchases (`DELETE /api/purchases/:id`). Cancelling a `COMPLETED` purchase SHALL enforce negative-stock prevention and reverse stock and ledger effects; cancelling a pre-reception bon (`PENDING`, `CONFIRMED`) SHALL only change its status because no stock or ledger effect was ever applied.

#### Scenario: Cancelling a completed purchase with sufficient stock
- **WHEN** an `ADMIN` or `MANAGER` cancels a completed purchase and every line item has `stock.physical_quantity >= item.quantity`
- **THEN** the system deducts each line's quantity from `stock`, logs `PURCHASE_CANCEL` (`-quantity`) in `stock_movements`, posts a compensating ledger entry reversing the purchase total (leaving paid cash as advance credit for named suppliers, or paired cash reversal keeping balance `0` for `FRN-DIVERS`), removes `supplier_payment_allocations`, marks `status = 'CANCELLED'` and `payment_status = 'CANCELLED'`, leaves `products.purchase_price` untouched, and logs a `PURCHASE_CANCELLED` audit entry

#### Scenario: Blocking cancellation when stock was partially sold
- **WHEN** an `ADMIN` or `MANAGER` attempts to cancel a purchase containing `20` units of a product whose current `stock.physical_quantity` is `12`
- **THEN** the transaction rolls back completely and returns HTTP 400 indicating insufficient stock to reverse the purchase

#### Scenario: Cancelling a pre-reception bon without reversal
- **WHEN** an `ADMIN` or `MANAGER` cancels a `PENDING` or `CONFIRMED` bon
- **THEN** the system sets `status = 'CANCELLED'` and `payment_status = 'CANCELLED'` without writing stock movements or supplier transactions

#### Scenario: Blocking hard delete of any non-cancelled purchase
- **WHEN** an `ADMIN` or `MANAGER` calls `DELETE /api/purchases/:id` on a purchase whose status is `PENDING`, `CONFIRMED`, or `COMPLETED`
- **THEN** the system rejects the request with HTTP 400 asking to cancel it first

#### Scenario: Blocking ACCOUNTANT from cancelling or deleting purchases
- **WHEN** an `ACCOUNTANT` calls `POST /api/purchases/:id/cancel` or `DELETE /api/purchases/:id`
- **THEN** the system rejects the request with HTTP 403
