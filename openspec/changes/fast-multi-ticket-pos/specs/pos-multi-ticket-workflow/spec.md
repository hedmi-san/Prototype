## ADDED Requirements

### Requirement: Multi-Ticket Concurrent POS Sessions
The Point of Sale interface SHALL support creating, holding, and switching between 1 to 20 or more simultaneous customer tickets locally in the browser with zero-latency state switching and persistence across page reloads.

#### Scenario: Opening and switching between multiple simultaneous customers
- **WHEN** a cashier builds a cart in Ticket `#1`, clicks `+ Nouveau` (or presses `F11` / `Alt+N`), adds items for a second customer in Ticket `#2`, and clicks Ticket `#1` (or presses `Alt+1` / `Alt+←`)
- **THEN** the POS immediately switches back to Ticket `#1` with all its line items, selected client, price tier, payment settings, and entered cash amount intact

#### Scenario: Scaling cleanly to 20 or more open tickets
- **WHEN** a cashier has 15 to 20+ open tickets simultaneously
- **THEN** the top ticket bar remains on a single row with a pinned `+ Nouveau` button, a horizontally scrollable compact tab strip showing `#N`, customer label (client name, invoice name, or `Passager`), and running total, and a pinned open-ticket counter button (`N ouverts`, shortcut `F9` / `Alt+T`) that opens a searchable switcher listing all open tickets for instant jump

#### Scenario: Persistence across browser reload
- **WHEN** the cashier has multiple open tickets with unsaved items and refreshes the browser tab
- **THEN** all open tickets, their contents, active tab selection, and POS preferences are restored from `localStorage` without data loss

#### Scenario: Guarded tab closure
- **WHEN** the cashier attempts to close a ticket tab that contains one or more product lines
- **THEN** the POS prompts for confirmation before discarding the ticket; closing an empty ticket discards it immediately, and closing the last remaining ticket automatically opens a fresh blank Ticket `#1`

### Requirement: Keyboard-First Product Search and Fast Entry Loop
The Point of Sale interface SHALL provide a fixed top search and entry strip with a live product results table so cashiers can add items purely by typing product names or references without per-row dropdowns.

#### Scenario: Typing product name or reference to add an item
- **WHEN** the cashier types one or more keywords into the top product search input
- **THEN** matching products appear immediately in a live results table displaying designation, reference, recorded stock, and active tier price, navigable via `ArrowUp`/`ArrowDown` and selectable via `Enter` or click

#### Scenario: Fast quantity entry mode toggle (`Saisir Qté`, `F2`)
- **WHEN** `Saisir Qté` mode is enabled and the cashier presses `Enter` on a search result
- **THEN** focus moves to the quantity input pre-selected so the cashier can type the quantity and press `Enter` to commit the line, after which the search input clears and automatically regains focus
- **WHEN** `Saisir Qté` mode is disabled and the cashier presses `Enter` on a search result
- **THEN** the POS immediately adds 1 unit of that product to the active ticket, clears the search input, and keeps focus in the search input

#### Scenario: Deduplicating repeated product additions
- **WHEN** the cashier adds a product that is already present in the active ticket
- **THEN** the POS increments the existing line's quantity by the added amount instead of creating a duplicate line item

#### Scenario: Box count (`Colis`) calculation
- **WHEN** the selected product defines a `boxSize > 0` and the cashier enters a number of boxes (`Colis`) in the entry strip
- **THEN** the quantity is automatically computed as `colis × boxSize`

#### Scenario: Clean initial state on new ticket
- **WHEN** a new ticket is created or the POS opens with no saved tickets
- **THEN** the cart starts empty (zero pre-filled product lines), the default walk-in client is selected, and focus is placed directly in the product search input

### Requirement: Live Margin Display with Privacy Toggle
The Point of Sale cart SHALL calculate and display per-line and total ticket profit margin using each product's `purchasePrice`, paired with a persistent hide/show privacy toggle.

#### Scenario: Viewing line and ticket margins
- **WHEN** margin visibility is enabled and the active ticket contains line items
- **THEN** each cart line displays its computed margin `(unitPrice - purchasePrice) × quantity` and the cart footer displays the cumulative ticket margin

#### Scenario: Hiding margin from customer view
- **WHEN** the cashier clicks the margin visibility toggle (`👁`)
- **THEN** the `Marge` column and footer total margin are immediately hidden across all tickets, and the preference persists in `localStorage`

### Requirement: Cash Change (`Rendu Monnaie`) Calculator
The Point of Sale settlement panel SHALL provide an informational cash-received input that calculates change due (`Rendu monnaie`) in real time for cash payments.

#### Scenario: Computing change for a cash payment
- **WHEN** the active ticket has an immediate cash amount due greater than 0 and `paymentMethod` is `CASH`, and the cashier enters an amount in `Reçu`
- **THEN** the panel immediately displays `Rendu` equal to `amountReceived - calculatedCashPaidAmount` (highlighted positively when `>= 0` and warned when `< 0`), without blocking sale confirmation if left blank

### Requirement: Non-Blocking Stock Deficit Indicators
The Point of Sale interface SHALL display recorded stock and potential deficits visually without ever blocking sale creation when physical counter stock exceeds recorded app stock.

#### Scenario: Selling beyond recorded app stock
- **WHEN** a line item's quantity exceeds the product's recorded `physicalQuantity` (or total quantity across open tabs exceeds recorded stock)
- **THEN** the POS displays a non-blocking visual warning badge indicating the recorded stock and projected deficit, and still allows confirming the sale

### Requirement: Stay-in-POS Confirmation Lifecycle
Confirming a sale SHALL keep the cashier inside `/sales/new` to serve the next customer immediately without redirecting to `/sales`.

#### Scenario: Confirming a sale with other waiting tickets open
- **WHEN** the cashier clicks `Valider` (or presses `Ctrl+Enter`) on Ticket `#2` while Ticket `#1` and Ticket `#3` are still open
- **THEN** the system persists the sale, shows a brief confirmation toast with the invoice number, closes Ticket `#2`, automatically activates the next open ticket, and refreshes stock and client balances silently in the background

#### Scenario: Confirming the only open ticket
- **WHEN** the cashier confirms the last remaining open ticket
- **THEN** the POS resets to a fresh empty Ticket `#1` with focus returned to the product search input, ready immediately for the next customer
