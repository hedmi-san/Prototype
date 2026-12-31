## 1. Database

- [x] 1.1 Add idempotent `ALTER TABLE purchases ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ` and `received_at TIMESTAMPTZ` to `backend/src/db/schema.ts`
- [x] 1.2 Add idempotent backfill `UPDATE purchases SET received_at = purchase_date WHERE status = 'COMPLETED' AND received_at IS NULL`
- [x] 1.3 Extend backend purchase types/mappers to expose `confirmedAt`, `receivedAt`, and the new `PENDING` / `CONFIRMED` / `NOT_DUE` values

## 2. Backend: shared reception helper

- [x] 2.1 Extract steps 1–6 of `POST /api/purchases` into `applyPurchaseReception(dbClient, user, input, { existingPurchaseId?, purchaseNumber })` without changing statement order, values, or FRN-DIVERS / advance rules
- [x] 2.2 Make the helper support "insert new COMPLETED row" (direct) and "replace items + update existing row to COMPLETED with `received_at`" (receive) modes
- [x] 2.3 Re-point `POST /api/purchases` to the helper and verify a direct purchase still produces identical stock, movements, ledger, payment, allocation, and audit entries

## 3. Backend: pre-reception endpoints

- [x] 3.1 `POST /api/purchases/orders`: require active supplier (no FRN-DIVERS fallback), validate lines (active product, positive integer qty, unit price ≥ 0), insert `PENDING` / `NOT_DUE` bon + items with `ACH-…` number, audit `PURCHASE_ORDER_CREATED`
- [x] 3.2 `PUT /api/purchases/:id/order`: lock bon, allow only `PENDING`/`CONFIRMED`, replace supplier snapshot, notes, items, recompute `total_amount`, audit `PURCHASE_ORDER_MODIFIED`
- [x] 3.3 `POST /api/purchases/:id/confirm`: allow only `PENDING`, set `CONFIRMED` + `confirmed_at`, audit `PURCHASE_ORDER_CONFIRMED`
- [x] 3.4 `POST /api/purchases/:id/receive`: lock bon `FOR UPDATE`, re-check `PENDING`/`CONFIRMED`, call the shared helper in receive mode, audit `PURCHASE_ORDER_RECEIVED` (plus existing price-update / advance opt-out audits)
- [x] 3.5 Extend `POST /api/purchases/:id/cancel`: for `PENDING`/`CONFIRMED` set `CANCELLED` status/payment status only (no stock/ledger writes), audit `PURCHASE_ORDER_CANCELLED`; keep existing reversal for `COMPLETED`
- [x] 3.6 Restrict `PUT /api/purchases/:id` to `COMPLETED` purchases (400 otherwise)
- [x] 3.7 Change `DELETE /api/purchases/:id` guard to reject any status other than `CANCELLED`
- [x] 3.8 Register `/orders` route before `/:id` routes and apply role guards (create/edit/confirm/receive: ADMIN, MANAGER, ACCOUNTANT; cancel/delete: ADMIN, MANAGER)

## 4. Backend: status-aware reads and cross-module guards

- [x] 4.1 `GET /api/purchases`: return per-status `counts` for tabs; ensure `paymentStatus` filters never return `NOT_DUE` rows
- [x] 4.2 `GET /api/purchases/export/csv`: label `PENDING` → "En attente", `CONFIRMED` → "Confirmé", payment column "—" for `NOT_DUE`
- [x] 4.3 `supplier.routes.ts` supplier stats: count only `status = 'COMPLETED'` for purchases count, totals, and open-purchase count
- [x] 4.4 `supplier-payment.routes.ts`: reject allocations to purchases whose `status !== 'COMPLETED'` with a clear 400 message
- [x] 4.5 `inventory.routes.ts` `GET /stock` (and `ids` lookup): join aggregated pending/confirmed quantities and expose `onOrderQuantity`, `onOrderPending`, `onOrderConfirmed`; keep status tabs and valuation on physical quantity
- [x] 4.6 Grep all remaining `purchases` reads (`status != 'CANCELLED'`, `payment_status`) and fix any other site that would count pre-reception bons

## 5. Frontend: types, services, routes

- [x] 5.1 `types/index.ts`: extend `PurchaseStatus` with `PENDING` | `CONFIRMED`, add `NOT_DUE` purchase payment status, `confirmedAt`, `receivedAt`; add `onOrderQuantity`, `onOrderPending`, `onOrderConfirmed` to `Stock`
- [x] 5.2 `purchase.service.ts`: add `createOrder`, `updateOrder`, `confirmOrder`, `receivePurchase`; expose list `counts`
- [x] 5.3 `router/index.ts`: add `purchases/orders/new`, `purchases/:id/order`, `purchases/:id/receive` routes using `CreatePurchaseView.vue` with `meta.mode` (`order` / `receive`); keep `purchases/new` as `direct`

## 6. Frontend: stock selection and "Créer un Bon d'Achat"

- [x] 6.1 Create `stores/stockSelection.store.ts` (Pinia) holding product snapshots keyed by stock id, persisted to `sessionStorage`, with `toggle`, `selectMany`, `deselectMany`, `clear`, `count`, `ids`, `products`
- [x] 6.2 Refactor `StockView.vue` selection (row checkbox, page master checkbox, count, ✕ clear, CSV/PDF selection actions) to use the store so selections persist across tabs, pages, navigation, and reload
- [x] 6.3 Add primary "Créer un Bon d'Achat (N)" button on the selection bar next to `[ Actions ▾ ]` (visible to ADMIN, MANAGER, ACCOUNTANT) routing to `/purchases/orders/new`
- [x] 6.4 Show "+N en commande" indicator on stock rows with `onOrderQuantity > 0`, with tooltip "En attente : X · Confirmé : Y"

## 7. Frontend: order and reception forms

- [x] 7.1 Add `mode` handling to `CreatePurchaseView.vue` (title, subtitle, back target, submit label per mode)
- [x] 7.2 Order mode: supplier required with no auto-default, hide payment sidebar / BL ref / date / "MàJ prix" column; on create seed lines from the selection store (qty `1`, catalog purchase price); on edit load the bon via `getPurchaseById`
- [x] 7.3 Order mode submit: call `createOrder` / `updateOrder`, clear the selection store only after a successful create, route to purchases list on the "En attente" tab
- [x] 7.4 Receive mode: load bon, pre-fill supplier / lines / notes, show full payment sidebar, BL ref, reception date, and "MàJ prix" checkboxes; submit to `receivePurchase` and show existing success card with print actions
- [x] 7.5 Optionally extract the line editor into `components/purchases/PurchaseLinesTable.vue` if needed to keep the view manageable (no behavior change for direct mode)

## 8. Frontend: purchases list, documents, suppliers

- [x] 8.1 `PurchasesListView.vue`: status tabs (Tous / En attente / Confirmés / Réceptionnés / Annulés) with counts; "—" for paid/remaining on pre-reception rows; status badges
- [x] 8.2 `PurchasesListView.vue`: state-dependent actions — PENDING: Modifier, Imprimer, Confirmer, Réceptionner, Annuler; CONFIRMED: Réceptionner (primary), Modifier, Imprimer, Annuler; COMPLETED: existing actions; confirm dialogs for Confirmer and Annuler
- [x] 8.3 `PurchaseOrderDocument.vue`: state-aware variants — "Demande de prix" (no prices, blank unit-price column, no totals/words/payment), "Commande confirmée" (prices + total, no payment block), existing financial layout for COMPLETED
- [x] 8.4 Only offer `ReceptionSlipDocument` for COMPLETED purchases (list, detail modal)
- [x] 8.5 `SupplierPaymentModal.vue`: only offer COMPLETED purchases with `UNPAID`/`PARTIALLY_PAID` for allocation
- [x] 8.6 `SupplierProfileView.vue`: badges for En attente / Confirmé in the purchases history

## 9. Verification

- [x] 9.1 Select items across "Stock faible" and "En rupture" on multiple pages, create a bon, go Back before saving and confirm the selection is intact; save and confirm the selection clears
- [x] 9.2 Verify a PENDING bon causes no change to stock, stock movements, supplier ledger, supplier balance, catalog prices, supplier stats, or payment allocation options
- [x] 9.3 Edit a PENDING bon (remove lines, set quoted prices), confirm it, print both document variants and check contents
- [x] 9.4 Receive a CONFIRMED bon with a partial quantity, credit terms, an available advance, and one catalog price update; verify stock, movements, ledger, advance deduction, payment status, and audit entries match a direct purchase
- [x] 9.5 Attempt double reception, receiving a cancelled bon, `PUT /:id` on a pending bon, deleting a pending bon, and ACCOUNTANT cancellation; verify each is rejected
- [x] 9.6 Verify "en commande" indicator updates on create, confirm, receive, and cancel; verify direct "Nouvel Achat" flow is unchanged
- [x] 9.7 Run frontend type-check / build and backend build with no errors
