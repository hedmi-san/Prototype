## Context

The application serves a single-PC hardware/wholesale store counter running on Vue 3 + Pinia (frontend) and Express + PostgreSQL (backend). Currently:
- `CreateSaleView.vue` manages a single reactive cart, embeds an `AppProductCombobox` inside every line item row, pre-populates row 1 with `productStore.products[0]`, scrolls vertically to submit, and redirects to `/sales` on completion.
- `backend/src/db/schema.ts` enforces `CHECK(physical_quantity >= 0)` on `stock`, and both `POST /sales` and `PUT /sales/:id` throw HTTP 400 when `available < requested`.
- `InvoiceDocument.vue` renders a wide 6-column A4 Bon de Caisse printed via `window.print()` on the main window.

Store counter reality: one PC serves 5 to 20+ simultaneous customers whose orders are assembled incrementally by typing product names/references; physical shelf stock is frequently ahead of app stock due to delayed purchase entry; and cashiers print to A4, A5, 80mm thermal rolls, or arbitrary OS-configured paper sizes.

## Goals / Non-Goals

**Goals:**
- Achieve 0ms switching across 1–20+ concurrent open customer tickets on a single PC, surviving accidental page reloads (`localStorage`).
- Deliver a keyboard-first typing workflow (`🔍 Search → ↑/↓/Enter → [optional Qty] → back to Search`) with zero mouse clicks required to add items.
- Fit the entire POS workspace inside the active viewport (including 1366×768 laptops) with zero page scrolling to inspect totals, client balance, change due, or confirm.
- Support stay-in-POS completion (`Valider` and `Valider & Imprimer`) that advances immediately to the next open ticket and refreshes stock asynchronously.
- Support isolated printing across `80mm`, `A5`, `A4`, and `Auto` (any paper size) without hiding or flashing the POS workspace.
- Allow negative `stock.physical_quantity` on sale creation and sale edits so cashiers are never blocked by stale app stock, while protecting monetary inventory valuation from negative distortion.

**Non-Goals:**
- Multi-PC real-time ticket sharing or server-side `DRAFT` sales tables (store runs a single counter PC).
- On-screen touch numpad, discount (`Remise`) system, cash-drawer serial hardware triggers, or an in-POS recent-sales history drawer (`/sales` remains the source of truth for completed sales).
- Barcode hardware-specific protocol integration (typing/scanning into the always-focused search input works naturally via keyboard emulation).

## Decisions

### 1. Local Multi-Ticket State in Pinia (`pos.store.ts`) + `localStorage`
- **Choice**: Create a dedicated `usePosStore` holding `tickets: PosTicket[]`, `activeTicketId: string`, `nextTicketNumber: number`, and persisted preferences (`askQtyOnAdd`, `showMargin`, `printFormat`, `defaultPriceTier`). Sync serializable state to `localStorage` (`pos_tickets_v1`).
- **Alternatives considered**:
  - *Server-backed `DRAFT` sales*: Rejected because it adds network latency on every keystroke/tab switch, requires DB cleanup for abandoned drafts, and is unnecessary for a single-PC counter.
- **Details**:
  - Each `PosTicket` stores: `id`, `ticketNumber` (sequential display `#1, #2, ...`), `createdAt`, `priceTier`, `lineItems`, `employeeId`, `clientId`, `customerName`, `customerPhone`, `saleDate` (refreshed to current time if untouched or kept when edited), `paymentCondition`, `downpaymentAmount`, `paymentMethod`, `useAdvanceCredit`, `amountReceived` (for `Rendu monnaie`).
  - Ticket display label automatically resolves to: client name (if non-default client selected), else `customerName` (if typed), else `Passager`. Tab pill displays `#N · Label · Total`.
  - When the last ticket is closed or confirmed, a clean empty ticket (with `ticketNumber` reset to `1` if no tickets remain, or incremented if others remain) is created automatically with the default walk-in client pre-selected and **zero** pre-filled product rows.

### 2. Two-Layer Tab Navigation for 1–20+ Tickets
- **Choice**: Combine a pinned left `[+ Nouveau (F11)]` button, a horizontally scrollable compact tab strip in the center (supporting mouse wheel horizontal scroll, `◀`/`▶` overflow buttons, `Alt+1..9`, and `Alt+←`/`Alt+→`), and a pinned right `[📋 N ouverts ▾ (F9)]` quick-switcher popover with live filtering by `#`, client name, or amount.
- **Alternatives considered**:
  - *EasyCom-style Prev/Next only*: Too slow with 15–20 waiting customers (requires up to 19 clicks).
  - *Wrapping multi-row tabs*: Consumes too much vertical height at 1366×768 when 20 tickets are open.

### 3. Unified Fast Search Bar + Live Results Table
- **Choice**: Replace per-row `AppProductCombobox` with a single always-focused search strip at the top of the left workspace (`Produit / Réf`, `Qté`, `Colis`, `Tarif`, and `Saisir Qté (F2)` toggle).
  - Typing filters `productStore.products` client-side by multi-token substring match across `reference`, `name`, `brand`, and `categoryName` (matching existing combobox logic) and renders a compact live results table (up to 12 visible rows with `↑/↓` keyboard selection) immediately beneath the input.
  - When search is empty, the results panel collapses so the active cart table uses maximum vertical space.
  - Adding a product that already exists in the active ticket increments its `quantity` (rather than creating duplicate rows) and briefly highlights the row.
  - `Colis` (boxes): when a selected product has `boxSize > 0`, entering `Colis` computes `quantity = colis * boxSize` (and vice versa as an indicator).
  - If `Saisir Qté (F2)` is ON: pressing `Enter` on a search result selects the product and moves focus to `Qté` (pre-selected); pressing `Enter` in `Qté` commits the line and returns focus + clears `Produit`. If OFF: `Enter` immediately adds `qty = 1` and keeps focus in `Produit`.

### 4. Margin (`Marge`) & Cash Change (`Rendu monnaie`)
- **Choice**:
  - Per-line margin = `(unitPrice - product.purchasePrice) * quantity`. Ticket total margin = sum of line margins, displayed in the cart footer.
  - A 1-click eye toggle (`👁`) in the cart header/footer hides/shows both the `Marge` column and total margin (persisted in `localStorage`) so cashiers can shield cost/margin data when customers view the monitor.
  - `Rendu monnaie`: When `calculatedCashPaidAmount > 0` and `paymentMethod === 'CASH'`, an optional `Reçu (DA)` input computes `change = amountReceived - calculatedCashPaidAmount`. If `amountReceived` is blank, it does not block validation; when entered, it shows positive change in bold green or shortfall in amber/red.

### 5. Isolated Multi-Format Printing (`80mm / A5 / A4 / Auto`)
- **Choice**: Build a dedicated print utility (`frontend/src/utils/posPrint.ts`) that renders the completed `Sale` (plus optional `amountReceived` / `changeDue` for cash receipts) into a hidden, temporary `<iframe>` with dynamic `@page` CSS, triggers `iframe.contentWindow.print()`, and cleans up on `afterprint`.
  - **`80mm`**: Dedicated single-column stacked thermal receipt HTML (`@page { size: 80mm auto; margin: 2mm; }`, width `72mm` printable) showing company header, bon number, date, client, stacked item rows (`Name` + `Qty × UnitPrice = Subtotal`), totals, payment/change, client balance, and barcode.
  - **`A5`**: Compact Bon de Caisse layout matching `InvoiceDocument` structure tuned to `148mm` (`@page { size: A5 portrait; margin: 6mm; }`).
  - **`A4`**: Full Bon de Caisse layout matching `InvoiceDocument` (`@page { size: A4 portrait; margin: 10mm; }`).
  - **`Auto`**: Fluid/responsive Bon de Caisse layout with no fixed `@page size` constraint so any OS-configured paper size (58mm, Letter, custom roll/sheet) prints cleanly without clipping.
- **Backend support**: Enrich `POST /sales` response to return the full `Sale` payload (including `items`, `clientCode`, `clientAddress`, `customerName`, `customerPhone`, `clientIsDefault`, `employeeName`) so `Valider & Imprimer` prints immediately without a second HTTP round-trip.

### 6. Allowing Negative `physical_quantity` in Database & Backend
- **Choice**:
  - In `backend/src/db/schema.ts`, remove `CHECK(physical_quantity >= 0)` from the `stock` table definition AND run an idempotent `DO $$ ... END $$` migration block that drops any existing `CHECK` constraint on `stock.physical_quantity` (looking it up dynamically in `pg_constraint` so auto-generated constraint names like `stock_physical_quantity_check` are reliably dropped).
  - In `POST /sales`: lock or upsert (`INSERT ... ON CONFLICT (product_id) DO NOTHING` then `SELECT ... FOR UPDATE`) the `stock` row per product, remove the `available < item.quantity` throw, and decrement `physical_quantity = physical_quantity - $1`.
  - In `PUT /sales/:id`: remove the `available < required` throw so sale edits can also reconcile cleanly into negative stock.
  - In `report.routes.ts` (dashboard KPIs + `/stock-valuation`) and `inventory.routes.ts` (stock list + CSV valuation): compute monetary valuations using `GREATEST(s.physical_quantity, 0) * p.purchase_price` (and `GREATEST(..., 0)` for `total_items`, `boxCount`, `valuation_sale`, `potential_margin`) while continuing to return the true signed `physical_quantity` (e.g., `-3`) so deficits stand out in red on `/inventory` and `/reports/stock-valuation`.
  - In the POS UI: display stock deficit warnings (e.g., `Stock: 2 u. → -3` in amber/red, including cross-tab open demand visibility as a soft hint) without blocking submission.

## Risks / Trade-offs

- **[Browser shortcut collisions (`F11`, `F12`, `F2`, `F9`)]** → Calling `event.preventDefault()` on window `keydown` inside `CreateSaleView` handles `F2`, `F9`, `F11`, `F12` in Chrome/Edge; however some OS/browser setups reserve `F11` (fullscreen) or `F12` (DevTools). Mitigation: bind safe secondary shortcuts (`Alt+N` for new ticket, `Ctrl+Enter` for validate, `Ctrl+P` / `Alt+P` for validate & print, `Alt+T` for ticket switcher, `Alt+←`/`Alt+→` for prev/next) alongside `F2/F9/F11/F12` and show tooltips on buttons.
- **[Browser popup/print dialog timing]** → Browser `window.print()` is synchronous/blocking while open; cleaning up the hidden iframe immediately could break printing in some browsers. Mitigation: attach cleanup to `afterprint` plus a safe fallback timeout (e.g., 60s), and update the POS ticket queue *before* opening the print dialog so the next customer tab is already active underneath.
- **[Negative stock accumulating silently if purchases are never entered]** → Mitigation: Keep `physical_quantity <= 0` counted under `Rupture / Déficit` in `inventory.routes.ts`, clearly highlight negative values (e.g. `-3 u.`) in `StockView.vue` and POS, and floor monetary valuations at `0` so negative rows never produce negative inventory asset values.
- **[Stale client balances or stock across long POS sessions]** → Mitigation: After every confirmed sale, silently refresh `storeStock` and `clientStore.clients` in the background (without blocking or resetting the next open tab) so client balances (`Solde` / `Avance`) and stock indicators stay current.

## Migration Plan

1. Database schema startup runs idempotent `DO $$` block in `backend/src/db/schema.ts` to drop the `stock` check constraint on `physical_quantity` without downtime or data loss.
2. Backend routes (`sale.routes.ts`, `inventory.routes.ts`, `report.routes.ts`) deploy backwards-compatibly (adding richer fields to `POST /sales` response does not break existing callers).
3. Frontend deploys `pos.store.ts`, print helper, and updated `CreateSaleView.vue`; existing users opening `/sales/new` immediately start with a clean Ticket `#1` stored under `localStorage` key `pos_tickets_v1`.
4. **Rollback**: Frontend can revert independently; if rolling back DB constraint, any negative `physical_quantity` rows must first be reconciled via inventory adjustments or purchase receipts before re-adding `CHECK(physical_quantity >= 0)`.
