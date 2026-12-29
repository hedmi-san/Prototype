## ADDED Requirements

### Requirement: Validate and Print Action (`Valider & Imprimer`, `F12`)
The Point of Sale interface SHALL provide a single-action `Valider & Imprimer` trigger (`F12` / `Alt+P`) that persists the active sale and immediately launches an isolated browser print dialog without leaving the POS, disrupting remaining open tickets, or requiring a separate paper-size picker in the POS UI.

#### Scenario: Confirming and printing a sale from a multi-ticket queue
- **WHEN** the cashier clicks `Valider & Imprimer` (or presses `F12`) on an active ticket while other tickets remain open
- **THEN** the backend `POST /sales` endpoint returns the complete persisted sale record (including line items and client metadata), the POS closes the completed ticket and activates the next open ticket, and opens the browser print dialog using an isolated hidden print frame so the cashier selects any target printer/paper size directly in print settings

### Requirement: Print-Driver-Adaptive Layouts for Any Paper Size
The POS print engine SHALL omit hard-coded `@page` paper dimensions and render a fluid print layout with responsive CSS media queries so the output adapts automatically to whatever paper size (`80mm`, `A5`, `A4`, Letter, or custom) is chosen in the user's print settings dialog.

#### Scenario: Printing on 80mm / 58mm thermal paper
- **WHEN** the cashier selects an `80mm` or `58mm` thermal paper size in the print settings dialog (printable width `<= 95mm`)
- **THEN** CSS `@media (max-width: 95mm)` activates a compact single-column stacked receipt layout containing company header, bon number, date, client name, stacked item lines (`name` + `qty × unitPrice = subtotal`), total, paid amount, optional cash received and change (`Rendu`), client balance, and barcode without horizontal clipping

#### Scenario: Printing on A5, A4, or custom sheet paper
- **WHEN** the cashier selects `A5`, `A4`, or any wider sheet paper size in the print settings dialog
- **THEN** the print frame renders the fluid Bon de Caisse table layout (automatically tightening typography and column widths for `A5` widths `<= 165mm`) with barcode, cartons, solde, and payment breakdown
