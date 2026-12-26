## Context

The application is a single-store commercial management platform built on Node.js / Express / TypeScript / PostgreSQL (`pg`) on the backend and Vue 3 / Pinia / Vite / TypeScript on the frontend, with French UI copy and a monochromatic print-ready design system.

Today, the outbound commercial cycle (`clients`, `sales`, `sale_items`, `client_transactions`, `client_payments`, `payment_allocations`, `client_refunds`, `factures`) is complete, including double-column accounting ledgers, automatic advance deduction, edit/cancel reconciliation, and A4 print documents. By contrast, inbound inventory replenishment relies solely on single-product `INITIAL_STOCK` receipts and manual stock adjustments (`inventory.routes.ts`), with no supplier registry, purchase invoices, accounts payable ledger, or purchase-price change workflow. Furthermore, both COGS queries in `backend/src/routes/report.routes.ts` (`GET /reports/dashboard` and `GET /reports/financial`) multiply `sale_items.quantity` by the live mutable `products.purchase_price`, meaning any update to a product's purchase price retroactively alters historical profit metrics.

## Goals / Non-Goals

**Goals:**
- Provide a full **Suppliers & Purchases** inbound module that mirrors the existing Clients & Sales architecture, UX patterns, and transactional safety.
- Enforce strict backend-only-bypass-proof invariants for the pre-seeded default walk-in supplier (`FRN-DIVERS`), limiting it strictly to `FULL_CASH` purchases with zero balance drift.
- Implement an immutable Account 401 supplier ledger supporting credit purchases, partial downpayments, standalone payments with purchase allocations, automatic advance deduction (with opt-out), supplier advance cash refunds, and manual adjustments (`ADMIN`/`MANAGER`).
- Support per-line opt-out catalog purchase price updates (`products.purchase_price`) during purchase creation and editing while snapshotting `sale_items.unit_purchase_price` so historical COGS and profit reports stay immutable.
- Provide full purchase edit and cancellation with atomic stock reconciliation (`PURCHASE`, `PURCHASE_EDIT`, `PURCHASE_CANCEL`) and negative-stock prevention (`physical_quantity >= 0`).
- Provide print-optimized A4 documents: **Bon d'Achat**, **Bon de Réception**, **Reçu de Versement Fournisseur**, **Extrait de Compte Fournisseur**, and **Bon de Décharge** (supplier advance refund).

**Non-Goals:**
- Two-step procurement workflow (Draft Purchase Orders / *Bons de Commande* separated from partial delivery receptions). Purchases immediately receive stock into inventory.
- Weighted Average Cost (CUMP/PUMP) or FIFO lot/batch tracking. Catalog cost uses Latest Purchase Price controlled by per-line checkboxes.
- Tax breakdown (HT / TVA / Timbre Fiscal) on supplier purchases; purchases use simple unit prices and line subtotals matching POS sales.
- Adding new supplier payable / purchase KPI cards to the Dashboard or Financial Reports pages (those reports only update their COGS query to read snapshotted `sale_items.unit_purchase_price`).
- Multi-warehouse scoping (the codebase is single-store).

## Decisions

### 1. Database Schema & Account 401 Ledger Sign Convention
Add 7 tables in `backend/src/db/schema.ts` mirroring the Clients & Sales tables:
- `suppliers`: `id`, `code` (UNIQUE, auto `FRN-0001`), `name` (NOT NULL), optional contact & fiscal fields (`phone`, `email`, `address`, `rc`, `nif`, `art`, `activite`, `nis`, `num_fiscal`), `opening_balance NUMERIC(14,2) DEFAULT 0`, `current_balance NUMERIC(14,2) DEFAULT 0`, `is_default BOOLEAN DEFAULT FALSE`, `active BOOLEAN DEFAULT TRUE`, `created_at`, `updated_at`. Add `pg_trgm` GIN index on `(name || ' ' || code || ' ' || COALESCE(phone, ''))`.
- `purchases`: `id`, `purchase_number` (UNIQUE, `ACH-XXXXXXXX`), `supplier_invoice_number VARCHAR(100)`, `user_id` (FK `users`), `supplier_id` (FK `suppliers`), `supplier_name VARCHAR(255)`, `supplier_phone VARCHAR(150)`, `total_amount`, `paid_amount`, `advance_deducted`, `payment_status` (`PAID` | `PARTIALLY_PAID` | `UNPAID` | `CANCELLED`), `status` (`COMPLETED` | `CANCELLED`), `notes TEXT`, `purchase_date TIMESTAMPTZ`, `created_at`, `updated_at`.
- `purchase_items`: `id`, `purchase_id` (FK `purchases` ON DELETE CASCADE), `product_id` (FK `products`), `quantity INTEGER CHECK(quantity > 0)`, `unit_price NUMERIC(14,2)`, `subtotal NUMERIC(14,2)`, `update_product_price BOOLEAN DEFAULT FALSE`.
- `supplier_transactions`: `id`, `supplier_id` (FK `suppliers` ON DELETE RESTRICT), `type` (`OPENING_BALANCE` | `PURCHASE` | `PAYMENT` | `CREDIT_NOTE` | `ADJUSTMENT` | `REFUND`), `reference_type`, `reference_id`, `debit NUMERIC(14,2) CHECK(debit >= 0)`, `credit NUMERIC(14,2) CHECK(credit >= 0)`, `running_balance NUMERIC(14,2)`, `description TEXT`, `transaction_date TIMESTAMPTZ`, `created_by` (FK `users`), `created_at`.
- `supplier_payments`: `id`, `payment_number` (UNIQUE, `FPAY-XXXXXXXX`), `supplier_id` (FK `suppliers` ON DELETE RESTRICT), `amount NUMERIC(14,2) CHECK(amount > 0)`, `payment_method` (`CASH` | `CHECK` | `BANK_TRANSFER` | `CARD`), `reference_number`, `payment_date TIMESTAMPTZ`, `notes`, `transaction_id` (FK `supplier_transactions`), `created_by`, `created_at`.
- `supplier_payment_allocations`: `id`, `payment_id` (FK `supplier_payments` ON DELETE CASCADE), `purchase_id` (FK `purchases` ON DELETE CASCADE), `allocated_amount NUMERIC(14,2) CHECK(allocated_amount > 0)`, `created_at`.
- `supplier_refunds`: `id`, `refund_number` (UNIQUE, `SREF-YYYYMMDD-XXXX`), `supplier_id` (FK `suppliers` ON DELETE RESTRICT), `amount NUMERIC(14,2) CHECK(amount > 0)`, `refund_method VARCHAR(50) DEFAULT 'CASH'`, `notes`, `transaction_id` (FK `supplier_transactions`), `created_by`, `created_at`.

**Sign convention (Account 401 — Fournisseurs):**
- `CREDIT` increases what the store owes the supplier (opening debt, purchase invoice, purchase edit increase, cash refund of an advance).
- `DEBIT` decreases what the store owes the supplier (supplier payment, purchase edit reduction, purchase cancellation, opening advance).
- Formula: `running_balance = previous_balance + credit - debit`.
- Interpretation: `current_balance > 0` = **Dette fournisseur** (we owe supplier); `current_balance < 0` = **Avance fournisseur** (prepaid credit we can deduct on future purchases or recover in cash); `current_balance = 0` = **Soldé**.
- *Alternative considered:* Reusing the client formula `debit - credit`. Rejected because Account 401 in Algerian/French accounting is a credit-normal liability account; putting purchases in `CREDIT` and payments in `DEBIT` produces legally familiar *Extraits de Compte Fournisseur* while preserving `> 0 = debt` / `< 0 = advance` parity with `clients` KPIs.

### 2. Default Cash-Only Supplier (`FRN-DIVERS`) Backend Guards
Auto-seed `FRN-DIVERS` (`Fournisseur Divers / Comptant`, `is_default = TRUE`, `active = TRUE`, balances `0.0`) inside `initSchema()` with `ON CONFLICT (code) DO NOTHING`. Enforce invariants inside backend DB transactions (never trusting the UI):
- `POST /api/purchases`: If target supplier has `is_default = TRUE`:
  - Reject with HTTP 400 if `paymentCondition` is provided and not `'FULL_CASH'`.
  - Reject with HTTP 400 if `downpaymentAmount` is provided and differs from `totalAmount` (preventing underpayment/credit or overpayment/advance).
  - Never apply advance credit (`advance_deducted = 0`), force `cashPaid = totalAmount`, `paid_amount = totalAmount`, `payment_status = 'PAID'`.
  - Write paired ledger entries (`PURCHASE` credit `totalAmount`, followed by `PAYMENT` debit `totalAmount`) so `current_balance` remains `0.00`.
- `POST /api/supplier-payments`, `POST /api/suppliers/:id/adjustment`, `POST /api/suppliers/:id/refund`: Reject with HTTP 400 whenever `supplier.is_default === true`.
- `PUT /api/purchases/:id` on `FRN-DIVERS`: Keep `paid_amount = newTotal`, `payment_status = 'PAID'`, and write paired ledger entries for `deltaTotal` (if `deltaTotal < 0`: `CREDIT_NOTE` debit + `REFUND` credit; if `deltaTotal > 0`: `PURCHASE` credit + `PAYMENT` debit with linked `supplier_payments` + allocation) so `current_balance` stays `0.00`.
- `POST /api/purchases/:id/cancel` on `FRN-DIVERS`: Reverse stock, clear allocations, and write paired ledger entries (`CREDIT_NOTE` debit `totalAmount` + `REFUND` credit `totalAmount`) so `FRN-DIVERS.current_balance` stays `0.00`.

### 3. Per-Line Opt-Out Catalog Purchase Price Update
- In `CreatePurchaseView.vue` and the Purchase Edit flow, selecting a product pre-fills `unitPrice` with `product.purchasePrice`.
- Each line tracks `updateProductPrice: boolean`. Whenever the user edits `unitPrice` to differ from the product's catalog `purchasePrice`, the checkbox defaults to `true` (checked) and displays the delta (e.g. `1 000 DA → 1 150 DA`); the user can uncheck it per line for promo/emergency buys.
- Backend `POST /api/purchases` and `PUT /api/purchases/:id` accept `updateProductPrice` per line item. Inside the transaction, for every line where `updateProductPrice === true` and `unitPrice !== current_product_purchase_price`, the backend updates `products.purchase_price = unitPrice, updated_at = NOW()` and logs a `PRODUCT_PRICE_UPDATED` audit entry referencing the purchase number.
- If the same product appears multiple times in one purchase payload, lines are processed in order and the last checked line's price applies (or duplicate lines are merged cleanly in edit reconciliation while respecting whether any line for that product opted to update the price).
- Cancelling a purchase (`POST /api/purchases/:id/cancel`) does **not** roll back `products.purchase_price`, because newer purchases or manual edits may have superseded it.

### 4. Historical COGS Snapshot (`sale_items.unit_purchase_price`)
- Add `unit_purchase_price NUMERIC(14, 2) DEFAULT NULL` to `sale_items` via `ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS ...`.
- Run an idempotent backfill in `initSchema()`:
  ```sql
  UPDATE sale_items si
  SET unit_purchase_price = p.purchase_price
  FROM products p
  WHERE si.product_id = p.id AND si.unit_purchase_price IS NULL;
  ```
- In `POST /api/sales`, fetch `purchase_price` alongside `sale_price` from `products` and insert it into `sale_items.unit_purchase_price`.
- In `PUT /api/sales/:id`, before deleting and re-inserting `sale_items`, capture a map of existing `product_id -> unit_purchase_price` from the locked sale's prior items; reuse the preserved historical cost for products already on the sale, and snapshot current `products.purchase_price` only for newly added products.
- Update BOTH COGS queries in `backend/src/routes/report.routes.ts` (`GET /dashboard` and `GET /financial`) to `SUM(si.quantity * COALESCE(si.unit_purchase_price, p.purchase_price))`.
- *Alternative considered:* Joining `purchase_items` dynamically by date to infer cost at sale time. Rejected as complex, brittle for pre-existing stock without purchases, and slow; snapshotting on `sale_items` is O(1), exact, and standard ERP practice.

### 5. Atomic Stock & Ledger Reconciliation for Purchase Edit & Cancel
- Lock target `stock` rows in ascending `product_id` order (`SELECT ... FROM stock WHERE product_id = $1 FOR UPDATE`) to prevent deadlocks across concurrent sales/purchases.
- **`POST /api/purchases`**: For each line, lock or insert `stock` row, increment `physical_quantity += quantity`, insert `stock_movements` (`movement_type = 'PURCHASE'`, `quantity_change = +quantity`, `reference = purchaseNumber`).
- **`PUT /api/purchases/:id`**:
  - Compute per-product `deltaStock = newQty - oldQty` against locked `purchase_items`.
  - Pre-validate ALL products where `deltaStock < 0`: if `stock.physical_quantity < Math.abs(deltaStock)`, abort and roll back with HTTP 400 naming the product, available stock, and required reduction.
  - Apply stock updates and log `PURCHASE_EDIT` with `[<purchaseNumber>-REV-<timestamp>]` in `notes`.
  - Reconcile supplier ledger for `deltaTotal = newTotal - oldTotal`: for named suppliers, `deltaTotal < 0` posts `CREDIT_NOTE` (`debit = |deltaTotal|`), `deltaTotal > 0` posts `PURCHASE` (`credit = deltaTotal`), updating `suppliers.current_balance = prevBal + deltaTotal`.
  - Cap `paid_amount = Math.min(currentPaid, newTotal)` and `advance_deducted = Math.min(currentAdvanceDeducted, newTotal)`; if total allocations for this purchase exceed `newPaid - newAdvanceDeducted`, trim allocations in reverse order (`id DESC`) so allocation totals never exceed cash paid on the purchase.
- **`POST /api/purchases/:id/cancel`**:
  - Lock purchase (`FOR UPDATE`) and reject if already `CANCELLED`.
  - Lock all `stock` rows for the purchase's items in `product_id ASC` order and pre-validate `physical_quantity >= item.quantity` for every product. If any product lacks stock (already sold), roll back with HTTP 400.
  - Deduct stock, insert `PURCHASE_CANCEL` (`quantity_change = -item.quantity`), post compensating ledger entry (named supplier: `CREDIT_NOTE` with `debit = total_amount`, leaving any previously paid cash as advance credit on the supplier balance; `FRN-DIVERS`: paired cancel + refund keeping balance 0), delete `supplier_payment_allocations`, and mark `status = 'CANCELLED'`, `payment_status = 'CANCELLED'`.

### 6. RBAC Matrix & API Surface
Mirror the Clients & Sales RBAC matrix:
- `ADMIN`, `MANAGER`, `ACCOUNTANT`:
  - `GET/POST/PUT /api/suppliers`, `GET /api/suppliers/kpis`, `GET /api/suppliers/export/csv`, `GET /api/suppliers/:id`, `GET /api/suppliers/:id/statement`, `GET /api/suppliers/:id/statement/csv`, `GET /api/suppliers/:id/purchases`, `GET /api/suppliers/:id/payments`, `GET/POST /api/suppliers/:id/refund` & `/:id/refunds`.
  - `GET/POST /api/supplier-payments`, `GET /api/supplier-payments/:id`.
  - `GET/POST/PUT /api/purchases`, `GET /api/purchases/export/csv`, `GET /api/purchases/:id`.
- `ADMIN`, `MANAGER` only:
  - `POST /api/suppliers/:id/adjustment` (manual balance adjustment with mandatory reason).
  - `POST /api/purchases/:id/cancel` (void/cancel purchase).
  - `DELETE /api/purchases/:id` (hard-delete only if already `CANCELLED`).

All new route modules mount under both `/api/<resource>` and `/<resource>` in `backend/src/app.ts` to match existing routing conventions.

### 7. Frontend Architecture & Print Documents
- **Stores & Services**: `supplier.service.ts`, `purchase.service.ts`, `supplier.store.ts` mirroring `client.service.ts`, `operations.service.ts`, and `client.store.ts`.
- **Views & Routes**:
  - `/suppliers` → `SuppliersListView.vue` (KPI cards, balance filters `creditors`/`advance`/`settled`, URL-synced pagination with `skipKpis=true`, CSV export, create/edit modal).
  - `/suppliers/:id` → `SupplierProfileView.vue` (balance banner, KPI stats, tabs for *Extrait de Compte*, *Achats*, *Versements*, *Remboursements*, modals for payment/adjustment/refund, quick *Nouvel Achat* action).
  - `/purchases` → `PurchasesListView.vue` (date/supplier/payment-status/search filters, pagination, CSV export, view/edit/cancel actions, print launchers for Bon d'Achat and Bon de Réception).
  - `/purchases/new` → `CreatePurchaseView.vue` (mirrors `CreateSaleView.vue`: pinned `FRN-DIVERS` combobox, external invoice/BL number, purchase date, product combobox with pre-filled `purchasePrice`, editable unit price + price-delta badge + per-line `updateProductPrice` checkbox, payment condition radio/selector, advance credit deduction + opt-out toggle).
- **Reusable Components & Print Templates** (monochromatic `@media print` A4 styling):
  - `AppSupplierCombobox.vue` (200ms debounced server search, pinned `FRN-DIVERS` at index 0, auto-hydration by ID).
  - `SupplierFormModal.vue`, `SupplierPaymentModal.vue`, `SupplierRefundModal.vue`, `PurchaseEditModal.vue` (or dedicated edit flow).
  - `PurchaseOrderDocument.vue` (**Bon d'Achat** — company header, supplier info, internal & external ref, line items with prices/subtotals, payment summary).
  - `ReceptionSlipDocument.vue` (**Bon de Réception** — company header, supplier info, BL ref, received items with ref/designation/unit/colisage/qty received, no prices, storekeeper & delivery signature blocks).
  - `SupplierPaymentReceiptDocument.vue` (**Reçu de Versement Fournisseur** — receipt number, payment method & ref, amount in figures & words via `numberToWords.ts`, allocated purchases, balance before/after, signatures).
  - `SupplierRefundDocument.vue` (**Bon de Décharge — Remboursement d'Avance Fournisseur**) + embedded print view for **Extrait de Compte Fournisseur** in `SupplierProfileView.vue`.

## Risks / Trade-offs

- **[Stock already sold blocks purchase edit/cancel]** → Enforced intentionally via `FOR UPDATE` locks and `physical_quantity >= 0` check; return a clear French message naming the product, remaining stock, and shortage so the manager knows to adjust or keep the purchase.
- **[Same product added on multiple lines in one purchase]** → Normalize/aggregate quantities by `product_id` during stock locking and edit delta computation (`Map<number, number>`), while preserving individual `purchase_items` rows and applying the `updateProductPrice` update cleanly.
- **[Purchase edit shrinks total below existing payment allocations]** → Trim `supplier_payment_allocations` for that purchase in `id DESC` order so `SUM(allocated_amount)` never exceeds the purchase's `paid_amount - advance_deducted`, while the supplier's ledger balance accurately retains the overpaid cash as reduced debt or advance credit.
- **[`sale_items.unit_purchase_price` backfill uses today's `products.purchase_price`]** → Acceptable one-time baseline for historical sales recorded before this feature existed; all future sales capture exact cost at sale time.
- **[Large surface area across backend + frontend]** → Structured into clear vertical phases in `tasks.md` (schema/COGS → supplier API → purchase API → frontend suppliers → frontend purchases & print docs → verification).

## Migration Plan

1. All DDL (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, backfill `UPDATE`, `FRN-DIVERS` seed `INSERT ... ON CONFLICT DO NOTHING`, and `CREATE INDEX IF NOT EXISTS`) runs idempotently inside `initSchema()` in `backend/src/db/schema.ts` on server startup.
2. No destructive schema changes; existing tables remain backward-compatible.
3. Rollback, if ever needed prior to recording production purchases, simply requires reverting the application code (new tables and nullable `sale_items.unit_purchase_price` column do not break older code).
