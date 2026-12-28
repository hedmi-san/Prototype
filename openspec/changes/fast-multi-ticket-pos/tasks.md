## 1. Backend & Database: Negative Stock & Full Sale Response

- [x] 1.1 Update `backend/src/db/schema.ts` to remove `CHECK(physical_quantity >= 0)` from the `stock` table definition and add an idempotent startup migration block that drops any existing `CHECK` constraint on `stock.physical_quantity` via `pg_constraint`
- [x] 1.2 Update `POST /sales` in `backend/src/routes/sale.routes.ts` to upsert missing `stock` rows (`INSERT ... ON CONFLICT (product_id) DO NOTHING`), remove the hard `Stock insuffisant` rejection so `physical_quantity` can go negative, and return the complete persisted `Sale` object (including `items`, `clientCode`, `clientAddress`, `clientIsDefault`, `customerName`, `customerPhone`, `employeeName`) for immediate POS printing
- [x] 1.3 Update `PUT /sales/:id` in `backend/src/routes/sale.routes.ts` to remove the hard `Stock insuffisant` check so sale edits reconcile into negative `physical_quantity` consistently while preserving atomic `SALE_EDIT` movements
- [x] 1.4 Update valuation queries in `backend/src/routes/report.routes.ts` (dashboard stock valuation & `/stock-valuation`) and `backend/src/routes/inventory.routes.ts` (stock list, CSV export, `boxCount`) to floor negative `physical_quantity` at `0` for monetary totals and box counts while still returning the true signed `physicalQuantity`

## 2. Frontend Store: Multi-Ticket POS State & Persistence

- [x] 2.1 Create `frontend/src/stores/pos.store.ts` defining `PosTicket`, `PosLineItem`, `PosPrintFormat` (`'80mm' | 'A5' | 'A4' | 'auto'`), and persisted preferences (`askQtyOnAdd`, `showMargin`, `printFormat`, `defaultPriceTier`) backed by `localStorage` (`pos_tickets_v1`)
- [x] 2.2 Implement ticket lifecycle actions in `pos.store.ts`: `createTicket`, `switchTicket`, `nextTicket`, `prevTicket`, `closeTicket` (auto-spawning a clean Ticket `#1` when the last ticket closes), `addOrIncrementItem`, `updateItem`, `removeItem`, `applyGlobalPriceTier`, and `applyLinePriceTier`
- [x] 2.3 Add helper selectors in `pos.store.ts` for ticket display labels (`#N`, client name / invoice name / `Passager`), cross-tab open quantity per product, per-line & total margin computation, and `Rendu monnaie` computation

## 3. Frontend Printing: Isolated Multi-Format Print Engine

- [x] 3.1 Create `frontend/src/utils/posPrint.ts` implementing isolated hidden-iframe printing (`printPosSale(sale, options)`) with dynamic `@page` injection and clean `afterprint` teardown so open POS tabs are never hidden or reset
- [x] 3.2 Implement the `80mm` thermal receipt template (`@page { size: 80mm auto; margin: 2mm; }`, `~72mm` single-column stacked layout with company header, bon number, date, client, stacked item lines, total, paid, optional cash received & `Rendu`, solde, and barcode)
- [x] 3.3 Implement `A5` (`@page { size: A5 portrait; margin: 6mm; }`), `A4` (`@page { size: A4 portrait; margin: 10mm; }`), and `Auto` (fluid responsive layout without locked `@page` size) Bon de Caisse templates matching `InvoiceDocument.vue` content (including barcode, cartons, solde, and payment breakdown)

## 4. Frontend POS UI: Full-Viewport Multi-Ticket Workspace

- [x] 4.1 Create `frontend/src/components/sales/PosTicketBar.vue` with pinned `[+ Nouveau (F11)]`, horizontally scrollable compact tabs (wheel scroll, `◀`/`▶` overflow controls, `#N · Label · Total`, guarded close confirmation for non-empty tabs), and pinned `[📋 N ouverts ▾ (F9)]` searchable popover for jumping across 20+ open tickets
- [x] 4.2 Create `frontend/src/components/sales/PosQuickEntryBar.vue` with always-focused product search input (`Produit / Réf`), `Qté`, `Colis` (auto-computing `colis × boxSize`), global price tier toggle (`Gros / Détail / Réparateur`), `Saisir Qté (F2)` mode toggle, and collapsible live product results table (`↑/↓/Enter` keyboard loop)
- [x] 4.3 Redesign `frontend/src/views/sales/CreateSaleView.vue` into a full-viewport (`height: calc(100vh - 60px)`) zero-page-scroll layout integrating `PosTicketBar`, `PosQuickEntryBar`, internally scrollable cart table (inline qty, unit price with `G/D/R` mini-pills, non-blocking stock deficit badges, toggleable `Marge` column + `👁` toggle, and persistent footer with cumulative total & margin), and compact right settlement dock
- [x] 4.4 Implement the compact right settlement dock in `CreateSaleView.vue`: high-contrast ticket total banner, client selector with `Solde` & `Avance` toggle, collapsible/compact extra fields (employee, sale date, invoice name/phone), payment condition buttons (`Comptant / Crédit / Acompte`), `Rendu monnaie` (`Reçu → Rendu`) calculator, paper format selector (`80mm / A5 / A4 / Auto`), and `Valider (Ctrl+Enter)` + `Valider & Imprimer (F12)` actions
- [x] 4.5 Wire global POS keyboard shortcuts (`F2`, `F9`/`Alt+T`, `F11`/`Alt+N`, `F12`/`Alt+P`, `Ctrl+Enter`, `Alt+1..9`, `Alt+←`/`Alt+→`, `Escape`) with safe `preventDefault()` handling, stay-in-POS post-confirm transition (toast + close completed tab + activate next tab + silent background refresh of stock & clients), and clean zero-item initial ticket state

## 5. Verification & Build Checks

- [x] 5.1 Verify TypeScript compilation and production builds for both `backend` (`npm run build`) and `frontend` (`npm run build`)
- [x] 5.2 Verify end-to-end POS workflows: creating and switching across 10–20+ open tickets, reloading browser to verify `localStorage` recovery, keyboard-only typing & `F2` quantity entry, toggling `Marge` visibility, computing `Rendu monnaie`, confirming a sale exceeding recorded stock (confirming negative `physical_quantity` in DB and non-negative valuation in `/reports/stock-valuation`), and triggering `Valider & Imprimer` across `80mm`, `A5`, `A4`, and `Auto` formats while staying on the next open POS ticket
