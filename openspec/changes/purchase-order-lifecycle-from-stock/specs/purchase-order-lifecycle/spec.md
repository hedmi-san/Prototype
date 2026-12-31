## ADDED Requirements

### Requirement: Pre-Reception Bon d'Achat Creation
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to create a pre-reception Bon d'Achat (`POST /api/purchases/orders`) for an explicitly selected active supplier with optional notes and one or more lines (`productId`, positive integer `quantity`, non-negative `unitPrice`). The bon SHALL be stored in `purchases` with `status = 'PENDING'`, `payment_status = 'NOT_DUE'`, `paid_amount = 0`, `advance_deducted = 0`, a single `ACH-…` purchase number assigned at creation, and `total_amount` equal to the sum of line subtotals (informational only). Creating a bon SHALL NOT modify `stock`, `stock_movements`, `supplier_transactions`, `supplier_payments`, `supplier_payment_allocations`, `suppliers.current_balance`, or `products.purchase_price`.

#### Scenario: Creating a pending Bon d'Achat
- **WHEN** an authorized user submits a bon for supplier `FRN-0007` with 12 lines, each quantity `1`
- **THEN** the system creates one `purchases` row with `status = 'PENDING'`, `payment_status = 'NOT_DUE'`, a new `ACH-…` number, 12 `purchase_items` rows, logs a `PURCHASE_ORDER_CREATED` audit entry, and leaves stock levels, stock movements, supplier ledger, supplier balance, and catalog purchase prices unchanged

#### Scenario: Rejecting a bon without a supplier
- **WHEN** an authorized user submits a pre-reception bon without `supplierId`
- **THEN** the system rejects the request with HTTP 400 and does not fall back to `FRN-DIVERS`

#### Scenario: Rejecting archived products or invalid lines
- **WHEN** a bon contains an archived product, a non-integer or non-positive quantity, or a negative unit price
- **THEN** the system rejects the request with HTTP 400 naming the offending product and creates nothing

### Requirement: Editing Pre-Reception Bons
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to edit a bon whose status is `PENDING` or `CONFIRMED` (`PUT /api/purchases/:id/order`), replacing its supplier, notes, and full set of lines, recomputing the informational `total_amount`, without any stock, ledger, payment, or catalog-price effect. Editing SHALL keep the existing `ACH-…` number and current status.

#### Scenario: Adjusting a bon after the supplier quotes prices
- **WHEN** a user edits a `PENDING` bon, removes 3 lines the supplier cannot offer, changes quantities, and enters the supplier's quoted unit prices
- **THEN** the system replaces the bon's `purchase_items`, recomputes `total_amount`, keeps `status = 'PENDING'` and the same `ACH-…` number, logs a `PURCHASE_ORDER_MODIFIED` audit entry, and changes nothing in stock or the supplier ledger

#### Scenario: Changing the supplier of a confirmed bon
- **WHEN** a user edits a `CONFIRMED` bon and selects a different active supplier
- **THEN** the system updates the bon's supplier snapshot (id, name, phone) and keeps `status = 'CONFIRMED'`

#### Scenario: Rejecting order edits on received or cancelled bons
- **WHEN** a user calls `PUT /api/purchases/:id/order` on a bon whose status is `COMPLETED` or `CANCELLED`
- **THEN** the system rejects the request with HTTP 400

### Requirement: Confirming a Bon d'Achat
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to confirm a `PENDING` bon (`POST /api/purchases/:id/confirm`), optionally submitting reviewed supplier, notes, and lines in the same transaction, setting `status = 'CONFIRMED'` and `confirmed_at = NOW()`, without any stock, ledger, payment, or catalog-price effect.

#### Scenario: Confirming an agreed order with reviewed prices
- **WHEN** a user reviews a `PENDING` bon, removes overpriced lines, enters the supplier's quoted prices, and confirms the bon
- **THEN** the system persists the reviewed lines and supplier prices, sets `status = 'CONFIRMED'`, records `confirmed_at`, logs a `PURCHASE_ORDER_CONFIRMED` audit entry, and leaves stock and catalog prices unchanged until reception

#### Scenario: Rejecting confirmation from a non-pending state
- **WHEN** a user confirms a bon whose status is `CONFIRMED`, `COMPLETED`, or `CANCELLED`
- **THEN** the system rejects the request with HTTP 400

### Requirement: Receiving a Bon d'Achat
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to receive a bon whose status is `PENDING` or `CONFIRMED` (`POST /api/purchases/:id/receive`) by submitting the final supplier, real line quantities and unit prices (lines may be removed, added, or reduced to reflect partial deliveries), optional `supplierInvoiceNumber`, reception `purchaseDate`, notes, per-line `updateProductPrice`, payment condition, downpayment, payment method, and advance usage. Reception SHALL, in a single transaction that locks the bon row first, replace the bon's lines with the received lines and apply exactly the same stock increment, `PURCHASE` stock movements, catalog price updates, Account 401 ledger entries, cash payment and allocation, advance deduction (with opt-out), and `FRN-DIVERS` cash-only enforcement as direct purchase creation, then set `status = 'COMPLETED'`, `received_at = NOW()`, and the resulting `paid_amount`, `advance_deducted`, and `payment_status`. The bon SHALL keep its `ACH-…` number. Undelivered quantities SHALL NOT remain open after reception.

#### Scenario: Receiving a confirmed bon with a partial delivery
- **WHEN** a `CONFIRMED` bon ordered 10 units of Product A and 5 of Product B, and the user receives 8 of A at `1,250` DA and 5 of B at `400` DA on credit
- **THEN** the system stores the received lines (8 × A, 5 × B), increments stock by `+8` and `+5`, logs `PURCHASE` movements referencing the same `ACH-…` number, posts one `PURCHASE` credit of `12,000` DA to the supplier ledger, sets `status = 'COMPLETED'`, `payment_status = 'UNPAID'`, records `received_at`, logs a `PURCHASE_ORDER_RECEIVED` audit entry, and no backorder for the 2 missing units of A remains

#### Scenario: Automatic advance deduction at reception
- **WHEN** the supplier has an available advance of `5,000` DA from an earlier standalone payment and the user receives a bon totalling `12,000` DA with advance usage enabled
- **THEN** the system deducts `5,000` DA as `advance_deducted` and applies the chosen payment condition to the remaining `7,000` DA, exactly as for a direct purchase

#### Scenario: Concurrent or repeated reception is rejected
- **WHEN** a second reception request arrives for a bon that is already `COMPLETED` or `CANCELLED`
- **THEN** the system rejects it with HTTP 400 and applies no stock or ledger effect a second time

#### Scenario: Reception transaction failure rolls back completely
- **WHEN** any step of reception fails (for example an inactive supplier or an invalid line)
- **THEN** the bon remains in its previous status with its previous lines, and no stock, movement, ledger, payment, or catalog price change is persisted

### Requirement: Cancelling Pre-Reception Bons
The system SHALL allow only `ADMIN` and `MANAGER` users to cancel a bon whose status is `PENDING` or `CONFIRMED` via `POST /api/purchases/:id/cancel`, setting `status = 'CANCELLED'` and `payment_status = 'CANCELLED'` without any stock or ledger reversal.

#### Scenario: Cancelling a pending bon
- **WHEN** an `ADMIN` cancels a `PENDING` bon
- **THEN** the system marks it `CANCELLED`, writes no stock movement or supplier transaction, and logs a `PURCHASE_ORDER_CANCELLED` audit entry

#### Scenario: Blocking ACCOUNTANT from cancelling a bon
- **WHEN** an `ACCOUNTANT` attempts to cancel a `PENDING` or `CONFIRMED` bon
- **THEN** the system rejects the request with HTTP 403

### Requirement: State-Aware Bon d'Achat Printing and CSV Export
The system SHALL render the printable A4 Bon d'Achat and provide single-bon CSV export (`GET /api/purchases/:id/export/csv`) according to the bon's status, always showing the company header, supplier details, `ACH-…` number, and date on the A4 document.

#### Scenario: Printing a price request while pending
- **WHEN** a user prints a `PENDING` bon
- **THEN** the document is titled "Bon d'Achat — Demande de prix" and lists reference, designation, and quantity with an empty unit-price column for the supplier to fill, and shows no internal prices, subtotals, totals, amount in words, or payment summary

#### Scenario: Printing a confirmed order
- **WHEN** a user prints a `CONFIRMED` bon
- **THEN** the document is titled "Bon d'Achat — Commande confirmée" and shows reference, designation, quantity, unit price, subtotal, and grand total, without paid / advance / remaining amounts

#### Scenario: Exporting a pending or confirmed bon to CSV
- **WHEN** a user chooses "Exporter CSV" from the Exporter menu on a `PENDING` bon
- **THEN** the system downloads `demande_prix_<purchaseNumber>.csv` containing reference, designation, brand, unit, quantity, and a blank unit-price column; on a `CONFIRMED` bon it downloads `bon_achat_<purchaseNumber>.csv` including unit prices and subtotals

#### Scenario: Printing after reception
- **WHEN** a user prints a `COMPLETED` bon
- **THEN** the existing financial Bon d'Achat (with paid / advance / remaining summary) and the Bon de Réception are available unchanged

### Requirement: Purchases List Lifecycle Tabs and Actions
The purchases list SHALL provide status tabs "En attente" (`PENDING`), "Confirmés" (`CONFIRMED`), "Réceptionnés" (`COMPLETED`), "Annulés" (`CANCELLED`), and "Tous", with per-tab counts, and SHALL show actions according to status. Pre-reception bons SHALL display a neutral "—" instead of paid/remaining amounts and SHALL never appear under payment-status filters.

#### Scenario: Actions on a pending bon
- **WHEN** a user views a `PENDING` bon in the list
- **THEN** the available actions are Modifier, Exporter (dropdown with PDF / Imprimer and CSV), Confirmer (opening the price-comparison review screen), Réceptionner, and (for `ADMIN`/`MANAGER`) Annuler

#### Scenario: Actions on a confirmed bon
- **WHEN** a user views a `CONFIRMED` bon in the list
- **THEN** the available actions are Réceptionner (primary), Modifier, Exporter (dropdown with PDF / Imprimer and CSV), and (for `ADMIN`/`MANAGER`) Annuler

#### Scenario: Payment filter excludes pre-reception bons
- **WHEN** a user filters the purchases list by "Non payé (Crédit)"
- **THEN** no `PENDING` or `CONFIRMED` bon is listed

#### Scenario: CSV export labels lifecycle states
- **WHEN** a user exports purchases to CSV
- **THEN** the status column reads "En attente", "Confirmé", "Complété", or "Annulé" and the payment column reads "—" for pre-reception bons

### Requirement: Order and Reception Forms
The frontend SHALL provide an order form (create and edit) and a reception form for bons, built on the existing purchase form. The order form SHALL require supplier selection (no automatic default supplier), display each product's last purchase price alongside the editable supplier offered price with a live price-difference indicator, allow adding/removing lines, and hide the payment section and per-line catalog price update checkbox. The reception form SHALL be pre-filled from the bon's current lines, supplier, and notes, and SHALL show the full payment section, BL reference, reception date, and per-line catalog price update checkbox.

#### Scenario: Opening the reception form
- **WHEN** a user clicks Réceptionner on a `CONFIRMED` bon
- **THEN** the reception form opens with the bon's supplier and lines pre-filled, the payment section visible, and submitting it calls `POST /api/purchases/:id/receive`

#### Scenario: Order form hides financial inputs
- **WHEN** a user opens the order form to create or edit a bon
- **THEN** no payment condition, downpayment, payment method, advance toggle, or catalog price update checkbox is shown
