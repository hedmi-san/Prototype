## 1. Database Schema, Seeding & Historical COGS Snapshot

- [x] 1.1 Add tables `suppliers`, `purchases`, `purchase_items`, `supplier_transactions`, `supplier_payments`, `supplier_payment_allocations`, and `supplier_refunds` with constraints and btree/`pg_trgm` indexes in `backend/src/db/schema.ts`
- [x] 1.2 Seed default cash-only supplier `FRN-DIVERS` (`Fournisseur Divers / Comptant`, `is_default = TRUE`, `active = TRUE`, balances `0.0`) idempotently in `initSchema()` (`backend/src/db/schema.ts`)
- [x] 1.3 Add `unit_purchase_price NUMERIC(14, 2) DEFAULT NULL` to `sale_items` and run idempotent historical backfill from `products.purchase_price` in `backend/src/db/schema.ts`
- [x] 1.4 Update `POST /api/sales` and `PUT /api/sales/:id` in `backend/src/routes/sale.routes.ts` to snapshot `products.purchase_price` into `sale_items.unit_purchase_price` on creation and preserve existing line snapshots during sale edits (snapshotting current catalog cost only for newly added products)
- [x] 1.5 Update both COGS queries in `backend/src/routes/report.routes.ts` (`GET /dashboard` and `GET /financial`) to compute `SUM(si.quantity * COALESCE(si.unit_purchase_price, p.purchase_price))`
- [x] 1.6 Add supplier, supplier ledger/payment/refund, purchase, and movement types (`PURCHASE`, `PURCHASE_EDIT`, `PURCHASE_CANCEL`) to `backend/src/types/index.ts`

## 2. Backend Supplier & Supplier Payment APIs

- [x] 2.1 Create `backend/src/routes/supplier.routes.ts` implementing `GET /` (search, `balanceFilter`, `activeOnly`, pagination, `skipKpis`), `GET /kpis`, `GET /export/csv`, `GET /:id` (with purchase/payment stats), `POST /` (only `name` required, optional fiscal fields, auto `FRN-XXXX` code, opening balance ledger entry), and `PUT /:id`
- [x] 2.2 Implement supplier ledger and sub-resource endpoints in `backend/src/routes/supplier.routes.ts`: `GET /:id/statement` (Account 401 `credit - debit` running balance), `GET /:id/statement/csv`, `GET /:id/purchases`, and `GET /:id/payments`
- [x] 2.3 Implement `POST /:id/adjustment` (`ADMIN`/`MANAGER` only, mandatory description, rejects `FRN-DIVERS`) and `POST /:id/refund`, `GET /:id/refunds`, `GET /:id/refunds/:refundId` (`ADMIN`/`MANAGER`/`ACCOUNTANT`, rejects `FRN-DIVERS` or refund exceeding available advance) in `backend/src/routes/supplier.routes.ts`
- [x] 2.4 Create `backend/src/routes/supplier-payment.routes.ts` implementing `GET /`, `GET /:id`, and `POST /` (`ADMIN`/`MANAGER`/`ACCOUNTANT`) with `FOR UPDATE` locking, strict `FRN-DIVERS` rejection, optional purchase allocations validation, `FPAY-...` numbering, Account 401 `DEBIT` ledger entry, purchase `paid_amount`/`payment_status` updates, and audit logging

## 3. Backend Purchase Management API

- [x] 3.1 Create `backend/src/routes/purchase.routes.ts` implementing `GET /` (filters by `supplierId`, `paymentStatus`, `startDate`, `endDate`, `search`, pagination), `GET /export/csv`, and `GET /:id` (with supplier fiscal info and line items including `box_size` and `unit`)
- [x] 3.2 Implement `POST /api/purchases` (`ADMIN`/`MANAGER`/`ACCOUNTANT`) with atomic `FOR UPDATE` stock locking/upsert (`PURCHASE` movement `+qty`), simple unit price + subtotal calculation, strict `FRN-DIVERS` `FULL_CASH`-only/no-advance/no-overpayment enforcement, named supplier `FULL_CASH`/`CREDIT`/`PARTIAL_DOWNPAYMENT` + automatic advance deduction (`useAdvanceCredit` opt-out), Account 401 ledger + immediate payment allocation, and per-line `updateProductPrice` catalog price updates with `PRODUCT_PRICE_UPDATED` audit logging
- [x] 3.3 Implement `PUT /api/purchases/:id` (`ADMIN`/`MANAGER`/`ACCOUNTANT`) with deterministic `product_id` locking, signed stock delta reconciliation (`PURCHASE_EDIT` + negative-stock guard), per-line `updateProductPrice` handling, Account 401 supplier ledger reconciliation (`FRN-DIVERS` zero-balance paired entries vs named supplier delta entries), `paid_amount`/`advance_deducted`/`payment_status` recalculation, and LIFO trimming of excess `supplier_payment_allocations`
- [x] 3.4 Implement `POST /api/purchases/:id/cancel` and `DELETE /api/purchases/:id` (`ADMIN`/`MANAGER` only) enforcing negative-stock prevention across all lines (`PURCHASE_CANCEL`), compensating Account 401 ledger reversal (keeping `FRN-DIVERS` balance at `0` and leaving named supplier paid cash as advance credit), clearing `supplier_payment_allocations`, leaving `products.purchase_price` untouched, and blocking hard-delete unless `status === 'CANCELLED'`
- [x] 3.5 Mount `supplierRoutes`, `supplierPaymentRoutes`, and `purchaseRoutes` in `backend/src/app.ts` under both `/api/...` and non-`/api` aliases

## 4. Frontend Types, Services, Store & Navigation

- [x] 4.1 Add Supplier, SupplierDetail, SupplierTransaction, SupplierStatement, SupplierPayment, SupplierRefund, Purchase, PurchaseItem, and `PURCHASE`/`PURCHASE_EDIT`/`PURCHASE_CANCEL` `StockMovementType` definitions in `frontend/src/types/index.ts`
- [x] 4.2 Update `formatMovementType` in `frontend/src/utils/formatters.ts` and badge/filter options in `frontend/src/views/inventory/StockMovementsView.vue` to display and filter `PURCHASE`, `PURCHASE_EDIT`, and `PURCHASE_CANCEL` movements
- [x] 4.3 Create `frontend/src/services/supplier.service.ts`, `frontend/src/services/purchase.service.ts`, and `frontend/src/stores/supplier.store.ts` mirroring `client.service.ts`, `operations.service.ts`, and `client.store.ts`
- [x] 4.4 Register routes `/suppliers`, `/suppliers/:id`, `/purchases`, `/purchases/new` in `frontend/src/router/index.ts` and add `Achats & Réceptions` and `Fournisseurs` navigation items to `frontend/src/layouts/DashboardLayout.vue`

## 5. Frontend Suppliers & Supplier Ledger UI

- [x] 5.1 Build `frontend/src/components/common/AppSupplierCombobox.vue` (200ms debounced server search, pinned `FRN-DIVERS` at index 0, auto-hydration by `supplierId`)
- [x] 5.2 Build `frontend/src/components/suppliers/SupplierFormModal.vue` (only `name` required, optional RC/NIF/ART/NIS/Activité/Num Fiscal, optional opening balance on create), `SupplierPaymentModal.vue` (with unpaid purchase allocation UI), and `SupplierRefundModal.vue`
- [x] 5.3 Build `frontend/src/views/suppliers/SuppliersListView.vue` with KPI cards, balance filter tabs (`creditors`, `advance`, `settled`), URL-synced pagination (`skipKpis=true`), CSV export, and supplier creation/editing
- [x] 5.4 Build `frontend/src/views/suppliers/SupplierProfileView.vue` with balance summary banner, stats, tabs (*Extrait de Compte*, *Achats*, *Versements*, *Remboursements*), payment/adjustment (`ADMIN`/`MANAGER` only)/refund modals, CSV export, quick *Nouvel Achat* link, and print launcher for **Extrait de Compte Fournisseur**

## 6. Frontend Purchases & Printable A4 Documents

- [x] 6.1 Build `frontend/src/views/purchases/CreatePurchaseView.vue` mirroring `CreateSaleView.vue`: `AppSupplierCombobox`, external supplier invoice/BL input, purchase date, notes, product lines pre-filled with `product.purchasePrice`, editable unit price with cost-change delta badge and independent per-line `updateProductPrice` checkbox (auto-checked when price changes), payment conditions (`FULL_CASH` locked when `FRN-DIVERS` selected), and supplier advance credit deduction with opt-out toggle
- [x] 6.2 Build `frontend/src/views/purchases/PurchasesListView.vue` with period/supplier/payment-status/search filters, pagination, CSV export, purchase detail modal, purchase edit workflow (`PurchaseEditModal.vue` or inline edit with per-line `updateProductPrice`), and `ADMIN`/`MANAGER` cancel/delete confirmation actions
- [x] 6.3 Build monochromatic `@media print` A4 document components: `PurchaseOrderDocument.vue` (**Bon d'Achat**), `ReceptionSlipDocument.vue` (**Bon de Réception**, quantities/colisage & signatures without price clutter), `SupplierPaymentReceiptDocument.vue` (**Reçu de Versement Fournisseur** with amount in words via `numberToWords.ts`), and `SupplierRefundDocument.vue` (**Bon de Décharge**), and wire print triggers in `PurchasesListView.vue`, `CreatePurchaseView.vue`, and `SupplierProfileView.vue`

## 7. Verification & End-to-End Validation

- [x] 7.1 Run TypeScript compilation and production builds (`npm run build` in `backend` and `frontend`) and fix any type or bundling errors
- [x] 7.2 Verify database schema initialization, `FRN-DIVERS` seeding, and `sale_items.unit_purchase_price` backfill against PostgreSQL
- [x] 7.3 Validate backend invariants end-to-end: `FRN-DIVERS` strict rejection of credit/partial/advance/overpayment/payments/adjustments/refunds; Account 401 ledger math & advance opt-out; per-line `updateProductPrice` selective catalog updates; historical COGS immutability after purchase price change; negative-stock guard on purchase edit & cancel; and RBAC restrictions for `ACCOUNTANT` vs `ADMIN`/`MANAGER`
- [x] 7.4 Verify frontend workflows and print layouts for Bon d'Achat, Bon de Réception, Reçu de Versement Fournisseur, Extrait de Compte Fournisseur, and Bon de Décharge
