## ADDED Requirements

### Requirement: Multi-Format Paper Selection on POS
The Point of Sale interface SHALL provide a persistent paper format selector supporting `80mm`, `A5`, `A4`, and `Auto` (any paper size) for printing completed sales.

#### Scenario: Selecting and persisting preferred print format
- **WHEN** the cashier selects a paper format (`80mm`, `A5`, `A4`, or `Auto`) in the POS settlement dock
- **THEN** the chosen format is saved to `localStorage` and automatically pre-selected for subsequent sales and page reloads

### Requirement: Validate and Print Action (`Valider & Imprimer`, `F12`)
The Point of Sale interface SHALL provide a single-action `Valider & Imprimer` trigger (`F12` / `Alt+P`) that persists the active sale and immediately launches printing in the selected paper format without leaving the POS or disrupting remaining open tickets.

#### Scenario: Confirming and printing a sale from a multi-ticket queue
- **WHEN** the cashier clicks `Valider & Imprimer` (or presses `F12`) on an active ticket while other tickets remain open
- **THEN** the backend `POST /sales` endpoint returns the complete persisted sale record (including line items and client metadata), the POS closes the completed ticket and activates the next open ticket, and opens the browser print dialog using an isolated hidden print frame formatted to the selected paper size

### Requirement: Format-Specific Printable Layouts
The POS print engine SHALL render layout geometry tailored to the chosen paper size so receipts and invoices print legibly on thermal rolls, half-sheets, full sheets, or custom paper sizes.

#### Scenario: Printing on 80mm thermal paper
- **WHEN** the selected format is `80mm`
- **THEN** the print frame injects `@page { size: 80mm auto; margin: 2mm; }` and renders a compact single-column stacked receipt (`~72mm` printable width) containing company header, bon number, date, client name, stacked item lines (`name` + `qty × unitPrice = subtotal`), total, paid amount, optional cash received and change (`Rendu`), client balance, and barcode without horizontal clipping

#### Scenario: Printing on A5 paper
- **WHEN** the selected format is `A5`
- **THEN** the print frame injects `@page { size: A5 portrait; margin: 6mm; }` and renders a compact Bon de Caisse table scaled cleanly to A5 width

#### Scenario: Printing on A4 paper
- **WHEN** the selected format is `A4`
- **THEN** the print frame injects `@page { size: A4 portrait; margin: 10mm; }` and renders the full Bon de Caisse layout matching `InvoiceDocument`

#### Scenario: Printing on any other paper size (`Auto`)
- **WHEN** the selected format is `Auto`
- **THEN** the print frame omits a hard-coded `@page` paper dimension and renders a fluid responsive Bon de Caisse layout that adapts cleanly to whatever paper size is configured in the user's OS print dialog
