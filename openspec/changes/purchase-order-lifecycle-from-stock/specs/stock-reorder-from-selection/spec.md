## ADDED Requirements

### Requirement: Create Bon d'Achat from Stock Selection
The Stock page contextual selection bar SHALL display a primary button "Créer un Bon d'Achat (N)" next to the `[ Actions ▾ ]` menu whenever one or more stock rows are selected and the user has the `ADMIN`, `MANAGER`, or `ACCOUNTANT` role. Clicking it SHALL open the order form pre-filled with one line per selected product, each with quantity `1` and unit price pre-filled from the product's catalog purchase price, independent of the current tab, search, category filter, or page.

#### Scenario: Creating a bon from low-stock and out-of-stock items
- **WHEN** a user selects 7 rows in "Stock faible", switches to "En rupture", selects 5 more rows, and clicks "Créer un Bon d'Achat (12)"
- **THEN** the order form opens with exactly 12 lines (one per selected product), each with quantity `1` and the catalog purchase price, and no supplier pre-selected

#### Scenario: Selecting items from any page
- **WHEN** a user selects rows on page 1, navigates to page 3 and selects more rows
- **THEN** the selection count includes rows from both pages and all of them are carried into the order form

### Requirement: Persistent Stock Selection Across Navigation
The Stock page selection SHALL be held in a shared store persisted to `sessionStorage`, keyed by stock id and holding a product snapshot (product id, reference, name, catalog purchase price). The selection SHALL survive navigating to the order form and back, and page reloads within the same browser session. The selection SHALL be cleared only when the user explicitly clears it or after a Bon d'Achat created from it is saved successfully.

#### Scenario: Returning to the Stock page to add a forgotten item
- **WHEN** a user opens the order form from a 12-item selection, clicks Back without saving, and returns to the Stock page
- **THEN** the same 12 items are still selected and the user can add more before reopening the order form

#### Scenario: Selection cleared after saving
- **WHEN** a Bon d'Achat created from the stock selection is saved successfully
- **THEN** the stored selection is cleared and the Stock page shows no selected rows

#### Scenario: Large selections hand off without refetching
- **WHEN** a user creates a bon from a selection of 150 products
- **THEN** the order form builds all 150 lines from the stored snapshots without requesting the stock list and without truncation

### Requirement: "En commande" Quantity Indicator on Stock Page
The stock API SHALL return, for each stock row, `onOrderQuantity` equal to the sum of `purchase_items.quantity` for that product across bons with status `PENDING` or `CONFIRMED`, together with the pending and confirmed parts. The Stock page SHALL display a compact "+N en commande" indicator on rows where `onOrderQuantity > 0`, with a tooltip splitting the quantity between "En attente" and "Confirmé". Stock status classification (normal / faible / rupture) and valuation SHALL remain based on physical quantity only.

#### Scenario: Product with quantities on pending and confirmed bons
- **WHEN** Product A has 10 units on a `PENDING` bon and 20 units on a `CONFIRMED` bon
- **THEN** the Stock page row for Product A shows "+30 en commande" with a tooltip "En attente : 10 · Confirmé : 20"

#### Scenario: Received or cancelled bons no longer count
- **WHEN** the `CONFIRMED` bon is received and the `PENDING` bon is cancelled
- **THEN** Product A shows no "en commande" indicator

#### Scenario: Status tabs unaffected by pending orders
- **WHEN** Product A has physical quantity `0` and `30` units en commande
- **THEN** Product A still appears under "En rupture"
