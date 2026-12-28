## Why

The current Point of Sale page (`CreateSaleView.vue`) is built as a single-order, mouse-heavy form that requires per-row combobox interactions, vertical scrolling to confirm, and redirects back to `/sales` after every invoice. At a busy store counter serving 5 to 20+ simultaneous customers, cashiers cannot multitask across orders, cannot switch quickly between waiting clients, and get blocked whenever recorded app stock lags behind actual physical stock on the shelf.

## What Changes

- **Multi-Ticket POS Workspace (1–20+ Concurrent Orders)**: Introduce a Pinia + `localStorage`-backed multi-ticket POS store with a scalable top ticket bar (pinned `+ Nouveau (F11)`, horizontal scrollable ticket tabs with `#N`, client name, item count, and live total, `Alt+1..9` / `Alt+←/→` navigation, and a pinned `F9` searchable open-ticket switcher for jumping across 20+ open orders instantly).
- **Keyboard-First Fast Product Entry**: Replace per-row product comboboxes with a fixed, always-focused top search bar + live product results table (`↑/↓/Enter`), quantity & box (`Colis`) inputs, EasyCom-style `Saisir Qté (F2)` mode toggle, and automatic increment when adding an already-present product.
- **Compact No-Scroll Settlement Dock with Change & Margin**: Redesign the right column into a compact full-viewport settlement dock displaying a high-contrast total banner, client/solde/avance controls, payment condition buttons, a `Rendu monnaie` (cash tendered → change due) calculator, and a live `Marge` column + total margin in the cart with a 1-click hide/show privacy toggle.
- **Stay-in-POS Post-Confirm Flow**: Keep the cashier on `/sales/new` after confirming a sale, offering both **`Valider` (`Ctrl+Enter`)** and **`Valider & Imprimer` (`F12`)**, automatically closing the completed ticket, advancing to the next open ticket (or opening a fresh empty ticket), and refreshing stock silently in the background.
- **Multi-Format Isolated Printing (`80mm / A5 / A4 / Auto`)**: Add a remembered paper-format selector and isolated print frame supporting dedicated `80mm` thermal receipts, `A5` compact Bons de Caisse, `A4` full Bons de Caisse, and `Auto` responsive layout for any other paper size without disturbing open POS tabs.
- **Non-Blocking Negative Stock Allowance**: **BREAKING** (relaxes prior strict non-negative stock enforcement) — remove the PostgreSQL `CHECK (physical_quantity >= 0)` constraint on `stock` via an idempotent migration, upsert missing `stock` rows on sale creation, remove hard stock-insufficiency rejections in `POST /sales`, `PUT /sales/:id`, and `CreateSaleView.vue` (replacing them with non-blocking visual deficit warnings in the POS), and floor negative quantities at `0` in inventory valuation totals so missing purchases do not distort valuation KPIs.

## Capabilities

### New Capabilities
- `pos-multi-ticket-workflow`: Local multi-ticket POS session management (1–20+ concurrent tickets with persistence and fast switching), keyboard-first typing search & entry loop, live profit margin display with privacy toggle, cash change (`Rendu monnaie`) calculation, and stay-in-POS confirmation lifecycle.
- `pos-multi-format-printing`: Isolated multi-paper POS printing supporting `80mm` thermal receipt layout, `A5` and `A4` Bon de Caisse layouts, and `Auto` responsive paper printing triggered on demand from the POS without disrupting active tickets.

### Modified Capabilities
- `pos-layout-and-navigation`: Updates the `CreateSaleView.vue` POS layout requirements from a sticky left-column / scrolling right-column form to a full-viewport, no-scroll multi-ticket counter workspace while preserving the persistent cart footer and sticky global sidebar.
- `sale-stock-reconciliation`: Relaxes stock availability blocking during sale creation and sale edits so `stock.physical_quantity` can go negative when physical counter stock exceeds app stock, while maintaining atomic signed `stock_movements` logging and non-negative valuation aggregations.

## Impact

- **Frontend**:
  - New Pinia store: `frontend/src/stores/pos.store.ts` (multi-ticket state, `localStorage` persistence, preferences)
  - Major redesign: `frontend/src/views/sales/CreateSaleView.vue`
  - New POS components: ticket tab bar + `F9` open-ticket switcher, fast search/entry strip, thermal `80mm` receipt template, and isolated multi-format print helper (`frontend/src/utils/posPrint.ts`)
  - Updates to `frontend/src/components/sales/InvoiceDocument.vue` (or shared print template styles) for `A4`/`A5`/`Auto` sizing
  - Updates to `frontend/src/services/operations.service.ts` / `frontend/src/views/inventory/StockView.vue` (if needed to clearly style negative stock deficits)
- **Backend & Database**:
  - `backend/src/db/schema.ts`: drop `CHECK(physical_quantity >= 0)` on `stock` (both DDL and idempotent `ALTER TABLE` migration for existing databases)
  - `backend/src/routes/sale.routes.ts`: allow negative `physical_quantity` in `POST /sales` (with upsert if stock row missing) and `PUT /sales/:id`; return full sale details (including `items` and client metadata) from `POST /sales` so POS can print immediately with zero extra round-trip
  - `backend/src/routes/report.routes.ts` & `backend/src/routes/inventory.routes.ts`: floor negative `physical_quantity` at `0` in monetary valuation aggregations while returning the true signed `physicalQuantity` for visibility
- **Dependencies**: None (uses existing Vue 3, Pinia, TypeScript, and browser print APIs).
