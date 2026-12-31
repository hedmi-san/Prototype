## Why

Restocking currently means opening "Nouvel Achat" and re-typing every low-stock / out-of-stock product one combobox line at a time, even though the Stock page already shows exactly which products need ordering. On top of that, a purchase today immediately increments stock and posts the supplier ledger, which does not match the real procurement workflow: we first send a Bon d'Achat to the supplier as a price request, adjust it after the supplier quotes, confirm it, and only record payment and stock when the shipment actually arrives.

## What Changes

- Add a primary **"Créer un Bon d'Achat (N)"** button on the Stock page contextual selection bar (next to `[ Actions ▾ ]`) that opens a pre-filled order form with one line per selected product (quantity defaulting to `1`, unit price pre-filled from the catalog purchase price as an internal reference).
- Move the Stock page selection into a persistent store (Pinia + `sessionStorage`) so selections made across tabs/pages survive navigating to the order form and back, and are cleared only after the Bon d'Achat is saved.
- Introduce a **pre-reception purchase lifecycle** on the existing `purchases` record, keeping a single `ACH-…` number for life:
  - `PENDING` (**En attente** — price request sent to supplier): editable, no stock / ledger / payment / catalog-price effect.
  - `CONFIRMED` (**Confirmé** — agreed with supplier, awaiting delivery): still editable, still no financial or stock effect.
  - `COMPLETED` (**Réceptionné**): reached through a new **Réceptionner** action where real quantities/prices, BL reference, reception date, payment section and per-line catalog price updates are entered; applies exactly today's stock + Account 401 ledger + payment + advance-deduction logic.
  - `CANCELLED` (**Annulé**): cancelling a `PENDING`/`CONFIRMED` bon reverses nothing because nothing was applied.
- Partial deliveries are handled by editing quantities at reception; the bon then closes (no backorders).
- State-aware printing of the Bon d'Achat: **Demande de prix** (no prices, blank unit-price column for the supplier, no totals/payment) while `PENDING`; **Commande confirmée** (prices + total, no payment block) while `CONFIRMED`; the existing financial Bon d'Achat and Bon de Réception once `COMPLETED`.
- Purchases list gains status tabs (En attente / Confirmés / Réceptionnés / Annulés) and state-dependent actions (Modifier, Confirmer, Réceptionner, Imprimer, Annuler).
- The Stock page shows an **"En commande"** quantity per product (sum of lines on `PENDING` + `CONFIRMED` bons) to prevent double-ordering.
- Pre-reception bons are excluded from supplier stats, open-purchase counts, supplier payment allocations, and payment-status filters (they carry a neutral `payment_status = 'NOT_DUE'`).
- The direct purchase flow ("Nouvel Achat", immediate reception) is kept unchanged.
- Deposits paid before delivery continue to use the existing standalone supplier payment → advance → automatic deduction at reception; no payment is ever recorded on a pre-reception bon.

## Capabilities

### New Capabilities
- `purchase-order-lifecycle`: Pre-reception Bon d'Achat states (`PENDING`, `CONFIRMED`), their creation/edit/confirm/receive/cancel transitions, single-number lifecycle, state-aware printing, purchases list status tabs, and the `NOT_DUE` neutral payment status.
- `stock-reorder-from-selection`: Stock page "Créer un Bon d'Achat" shortcut, persistent cross-page/cross-navigation selection with handoff to the order form, and the per-product "En commande" indicator.

### Modified Capabilities
- `purchase-management`: Full purchase modification with stock/ledger reconciliation and the deletion guard now apply only to `COMPLETED` purchases; non-cancelled pre-reception bons use the lightweight order edit path instead.
- `supplier-financial-ledger`: Supplier payment allocations and supplier purchase statistics/open-purchase counts must only consider `COMPLETED` purchases, never pre-reception bons.

## Impact

- **Database** (`backend/src/db/schema.ts`): new nullable `purchases.confirmed_at` and `purchases.received_at` columns (idempotent `ALTER TABLE … ADD COLUMN IF NOT EXISTS`); new allowed values for `purchases.status` (`PENDING`, `CONFIRMED`) and `purchases.payment_status` (`NOT_DUE`); existing rows remain `COMPLETED`/`CANCELLED`.
- **Backend API** (`backend/src/routes/purchase.routes.ts`): new `POST /api/purchases/orders`, `PUT /api/purchases/:id/order`, `POST /api/purchases/:id/confirm`, `POST /api/purchases/:id/receive`; `POST /api/purchases/:id/cancel`, `PUT /api/purchases/:id`, `DELETE /api/purchases/:id`, list/CSV export become status-aware; reception logic extracted from `POST /api/purchases` into a shared helper.
- **Backend cross-module**: `supplier.routes.ts` (supplier stats), `supplier-payment.routes.ts` (allocation guard), `inventory.routes.ts` (`onOrderQuantity` on stock rows).
- **Frontend**: `StockView.vue`, new Pinia store for stock selection, `CreatePurchaseView.vue` (order / edit-order / receive modes), `PurchasesListView.vue`, `PurchaseOrderDocument.vue` (state-aware variants), `SupplierProfileView.vue` + `SupplierPaymentModal.vue` (badges / exclusion), `purchase.service.ts`, `operations.service.ts`, `types/index.ts`, `router/index.ts`.
- **Roles**: create / edit / confirm / receive follow existing purchase creation roles (`ADMIN`, `MANAGER`, `ACCOUNTANT`); cancel stays `ADMIN`, `MANAGER`.
- No new external dependencies.
