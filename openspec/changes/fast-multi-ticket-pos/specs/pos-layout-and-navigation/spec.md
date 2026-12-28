## MODIFIED Requirements

### Requirement: Sticky Cart Column in POS Interface
The Point of Sale (POS) interface (`CreateSaleView.vue`) SHALL render as a compact, full-viewport counter workspace (`height: calc(100vh - 60px)`) with a fixed top multi-ticket tab bar, a left product entry and internally scrollable cart workspace, and a compact right settlement dock so the cashier never has to scroll the main page to view totals, configure payment, or confirm a sale.

#### Scenario: Single-screen operation on laptop viewports without page scroll
- **WHEN** a cashier opens `/sales/new` on a standard desktop or laptop viewport (e.g., 1366×768 or 1920×1080)
- **THEN** the multi-ticket bar, fast product search strip, cart area, high-contrast live total, client & payment controls, and confirm/print buttons are all visible within the viewport without vertical page scrolling

#### Scenario: Multi-item cart exceeding available vertical space
- **WHEN** a cashier adds 8 or more product line items to an active ticket
- **THEN** the cart table scrolls internally (`overflow-y: auto`) within the left workspace while keeping the top multi-ticket bar, search strip, cart footer, and right settlement dock fixed in view

### Requirement: Persistent Running Cart Summary Footer
The POS product cart area SHALL display a persistent footer at the bottom of the cart panel showing the total line count, total quantity of units, cumulative cart currency total, and (when margin visibility is enabled) cumulative ticket margin.

#### Scenario: Immediate visual verification of cart total and margin
- **WHEN** line items are added, removed, or their quantities or prices are adjusted in the active ticket
- **THEN** the persistent cart summary footer immediately reflects the updated line count, total units, monetary total ("Cumul panier"), and total margin (when enabled) matching the settlement total in real time
