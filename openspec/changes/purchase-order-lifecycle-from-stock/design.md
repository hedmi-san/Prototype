## Context

- **Stock page** ([StockView.vue](../../../frontend/src/views/inventory/StockView.vue)) already supports multi-row selection across tabs and pages (`selectedStockIds: Set<number>`), a contextual selection bar with `[ Actions ▾ ]`, and `inventoryService.getStock({ ids })`. The selection is a component-local `ref`, so it is lost on navigation.
- **Purchases** are created in one shot by `POST /api/purchases` ([purchase.routes.ts](../../../backend/src/routes/purchase.routes.ts)): supplier lock → product validation → payment/advance computation → stock upsert + `PURCHASE` movements → `purchases`/`purchase_items` insert → catalog price updates → Account 401 ledger + cash payment + allocation → supplier balance update. `purchases.status` only holds `COMPLETED` / `CANCELLED`; `payment_status` is `NOT NULL DEFAULT 'PAID'`.
- Many queries treat `status != 'CANCELLED'` as "real purchase" (supplier stats, payment allocation guard, `PUT /:id`, `DELETE /:id` guard only blocks `COMPLETED`).
- Real-world workflow: price request to supplier → supplier quotes → adjust lines → confirm → shipment arrives → fill payment + receive. Suppliers overlap on products; no product↔supplier link is wanted.
- Stack: Express + PostgreSQL (`pg`, `runTransaction`), schema migrations are idempotent statements in `schema.ts`; Vue 3 + Pinia + vue-router frontend.

## Goals / Non-Goals

**Goals:**
- One-click "Créer un Bon d'Achat" from any stock selection, with a selection that survives navigation.
- Pre-reception lifecycle (`PENDING` → `CONFIRMED` → `COMPLETED`, or `CANCELLED`) on the existing `purchases` record with a single `ACH-…` number.
- Reception reuses the existing, proven create-purchase financial logic verbatim.
- No leakage of pre-reception bons into stock, ledger, allocations, stats, or payment filters.
- "En commande" visibility on the Stock page.

**Non-Goals:**
- Partial receptions / backorders (quantities are adjusted at reception; the bon closes).
- Product↔supplier linking, supplier price lists, or multi-supplier quote comparison.
- Payments attached to pre-reception bons (deposits use existing standalone supplier payments → advance).
- Emailing bons to suppliers; changes to the direct "Nouvel Achat" flow.

## Decisions

### D1. Same `purchases` table, new status values (vs. a separate `purchase_orders` table)
Add `PENDING` and `CONFIRMED` to `purchases.status`, plus nullable `confirmed_at` and `received_at` columns. Pre-reception rows use `payment_status = 'NOT_DUE'`, `paid_amount = 0`, `advance_deducted = 0`, `total_amount` = informational sum of lines.
- **Why:** one `ACH-…` number for life, one list, one document component, reception is a status transition rather than a copy. Existing rows are untouched (all `COMPLETED`/`CANCELLED`).
- **Alternative:** separate `purchase_orders` + `purchase_order_items` tables converted into a purchase at reception. Cleaner isolation but duplicates numbering, list, printing, and requires linking two records; rejected for scope.
- **Date semantics:** `created_at` = order date, `confirmed_at` = confirmation, `purchase_date` = reception date (set at reception, editable as today; ledger uses it), `received_at` = actual system time of reception.

### D2. Extract a shared reception helper from `POST /api/purchases`
Refactor steps 1–6 of the create transaction into `applyPurchaseReception(dbClient, ctx, input, { existingPurchaseId?, purchaseNumber })`:
- Direct create: generates a number, inserts the `purchases` row as `COMPLETED` (current behavior, byte-for-byte same effects).
- Receive: called with the locked bon's id and number; deletes the bon's old `purchase_items`, inserts the received lines, `UPDATE`s the `purchases` row (supplier snapshot, totals, paid, advance, payment status, `status = 'COMPLETED'`, `purchase_date`, `received_at`, BL ref, notes) instead of inserting.
- **Why:** guarantees reception and direct purchase can never diverge in stock/ledger/payment/FRN-DIVERS rules.
- Lock order inside receive: `purchases` row `FOR UPDATE` (status re-check) → supplier → products → stock (ascending `product_id`) — same order as create, preventing deadlocks and double reception.

### D3. Dedicated lightweight endpoints for pre-reception operations
| Endpoint | Allowed from | Roles | Effect |
|---|---|---|---|
| `POST /api/purchases/orders` | — | ADMIN, MANAGER, ACCOUNTANT | insert `PENDING` bon + items |
| `PUT /api/purchases/:id/order` | `PENDING`, `CONFIRMED` | ADMIN, MANAGER, ACCOUNTANT | replace supplier snapshot, notes, items; recompute total |
| `POST /api/purchases/:id/confirm` | `PENDING` | ADMIN, MANAGER, ACCOUNTANT | `CONFIRMED`, `confirmed_at` |
| `POST /api/purchases/:id/receive` | `PENDING`, `CONFIRMED` | ADMIN, MANAGER, ACCOUNTANT | D2 helper → `COMPLETED` |
| `POST /api/purchases/:id/cancel` | any non-cancelled | ADMIN, MANAGER | pre-reception: status only; completed: existing reversal |

- `PUT /api/purchases/:id` (full reconciliation edit) rejects non-`COMPLETED`. `DELETE /api/purchases/:id` changes its guard to `status !== 'CANCELLED'` → 400.
- Receiving directly from `PENDING` is allowed (supplier may ship without explicit confirmation); the UI makes Réceptionner primary only on `CONFIRMED`.
- Supplier is mandatory for orders (no `FRN-DIVERS` fallback); `FRN-DIVERS` cash-only rules apply at reception via the shared helper.
- **Alternative:** overload `POST /api/purchases` with a `status` flag. Rejected: mixes payment validation into a path that must have none, and makes role/guard logic harder to read.

### D4. Status-aware reads
- `GET /api/purchases` + CSV: existing `status` filter reused for tabs; add `counts` per status in the list response for tab badges; CSV labels `En attente` / `Confirmé`; payment column `—` for `NOT_DUE`.
- Supplier stats (`supplier.routes.ts`): `WHERE status = 'COMPLETED'` instead of `!= 'CANCELLED'`.
- Supplier payment allocation (`supplier-payment.routes.ts`): reject any allocation whose purchase `status !== 'COMPLETED'`.
- `SupplierPaymentModal.vue`: only offer purchases with `status === 'COMPLETED'` and `paymentStatus in (UNPAID, PARTIALLY_PAID)`.
- `SupplierProfileView.vue`, `PurchasesListView.vue`: badges for `PENDING` ("En attente", neutral) and `CONFIRMED` ("Confirmé", info).

### D5. "En commande" via aggregated subquery on `GET /api/inventory/stock`
Left join a grouped subquery:
`SELECT pi.product_id, SUM(CASE WHEN pu.status='PENDING' THEN pi.quantity ELSE 0 END) pending_qty, SUM(CASE WHEN pu.status='CONFIRMED' THEN pi.quantity ELSE 0 END) confirmed_qty FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id WHERE pu.status IN ('PENDING','CONFIRMED') GROUP BY pi.product_id`
and expose `onOrderQuantity`, `onOrderPending`, `onOrderConfirmed`. Existing `idx_purchases_status` and `idx_purchase_items_product_id` cover it. Status counts/tabs and valuation stay on `physical_quantity`.

### D6. Frontend selection store (Pinia + `sessionStorage`)
New `stockSelection.store.ts`: `items: Record<stockId, { stockId, productId, reference, name, purchasePrice }>`, actions `toggle(stock)`, `selectMany(stocks)`, `deselectMany(ids)`, `clear()`, getters `count`, `ids`, `products`. Hydrates from and writes to `sessionStorage` (`stock-selection-v1`). `StockView.vue` replaces `selectedStockIds` with the store (existing CSV/PDF selection actions keep using `ids`).
- **Why snapshots instead of ids:** the order form builds lines instantly for any selection size without `getStock({ limit: 500 })` and without URL length limits.
- **Alternative:** query-string ids — rejected (length limits, ugly, lost on Back in some flows).

### D7. One purchase form, three modes
Extend `CreatePurchaseView.vue` with a `mode` derived from route meta: `direct` (existing `/purchases/new`), `order` (`/purchases/orders/new` and `/purchases/:id/order`), `receive` (`/purchases/:id/receive`).
- `order`: supplier required with no auto-default, lines (product, qty, unit price), notes; hides payment sidebar, BL ref, date, and "MàJ prix" column. On create, seeds lines from `stockSelection.products` (qty `1`, price = catalog purchase price); on successful save clears the store and routes to the purchases list "En attente" tab.
- `receive`: loads the bon via `GET /api/purchases/:id`, pre-fills supplier/lines/notes, shows everything the direct mode shows, submits to `/receive`, then shows the existing success card with print buttons.
- Line-table markup and the `PurchaseLine` helpers may be extracted into a `PurchaseLinesTable.vue` component if the view grows unwieldy; behavior is unchanged.
- **Alternative:** separate `PurchaseOrderFormView.vue` + `ReceivePurchaseView.vue`. More files duplicating the line editor; rejected.

### D8. State-aware `PurchaseOrderDocument.vue`
Single component switching on `purchase.status`: `PENDING` → "Demande de prix" (ref, designation, qty, blank unit-price column, no totals/words/payment); `CONFIRMED` → "Commande confirmée" (prices, subtotals, total, words; no paid/remaining); `COMPLETED`/`CANCELLED` → current output. `ReceptionSlipDocument.vue` is only offered for `COMPLETED`.

## Risks / Trade-offs

- **[Missed `!= 'CANCELLED'` query treats bons as real purchases]** → Grep all `purchases` reads during implementation (tasks list every known site); add a verification task that creates a pending bon and checks supplier stats, allocation, list filters, and dashboard figures.
- **[Refactoring the create transaction regresses direct purchases]** → Extract without changing statement order or values; verify a direct purchase end-to-end (stock, movements, ledger, payment, FRN-DIVERS) before and after.
- **[Double reception under concurrency]** → `SELECT … FOR UPDATE` on the bon and re-check status inside the transaction before any effect.
- **[Stale price snapshot in the selection store]** → Prices are only defaults on a `PENDING` bon that is expected to be edited with supplier quotes; reception re-validates products server-side.
- **[`sessionStorage` selection survives too long]** → Scoped to the browser tab session; explicit ✕ clear remains; store cleared after save.
- **[Product hard-delete preview counts pending bon lines]** → Acceptable: a product referenced by any bon cannot be hard-deleted (archive instead); cancelling and deleting the bon frees it.
- **[`total_amount` on pre-reception rows could be summed by reports]** → Reports use sales and ledger tables, not `purchases.total_amount`; supplier stats are fixed in D4.

## Migration Plan

1. Deploy schema statements (`ALTER TABLE purchases ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ`, `… received_at TIMESTAMPTZ`); backfill `received_at = purchase_date` for existing `COMPLETED` rows (optional, idempotent `WHERE received_at IS NULL`).
2. Deploy backend (new endpoints + guards); existing clients keep working because existing endpoints behave identically for `COMPLETED`/`CANCELLED` rows.
3. Deploy frontend.
4. **Rollback:** frontend first, then backend. Any `PENDING`/`CONFIRMED` rows created meanwhile should be cancelled before rolling back the backend so old guards (`!= 'CANCELLED'`) do not count them; new columns can stay.

## Open Questions

- None blocking. Role mapping (create/edit/confirm/receive = ADMIN, MANAGER, ACCOUNTANT; cancel = ADMIN, MANAGER) follows existing purchase rules and can be adjusted later without schema impact.
