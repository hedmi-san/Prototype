# Supplier Management Specification

## Purpose
Provides a central supplier registry for managing commercial vendor accounts, optional fiscal identifiers, pre-seeded cash-only default supplier (`FRN-DIVERS`) backend enforcement, scalable pagination, trigram typeahead search, supplier profiles, and CSV export.

## Requirements

### Requirement: Supplier Registry and Optional Fiscal Metadata
The system SHALL provide a central supplier registry storing supplier accounts with unique codes, contact details, optional fiscal identifiers, opening/current balances, and activity status. Only the supplier `name` SHALL be required when creating a supplier; fiscal fields (`rc`, `nif`, `art`, `nis`, `activite`, `numFiscal`) and contact fields (`phone`, `email`, `address`) SHALL be optional.

#### Scenario: Registering a new supplier with minimal fields
- **WHEN** an authorized user (`ADMIN`, `MANAGER`, or `ACCOUNTANT`) creates a supplier providing only a non-empty `name`
- **THEN** the system auto-generates a unique code in format `FRN-XXXX`, stores the supplier as active with `opening_balance = 0` and `current_balance = 0`, and returns HTTP 201

#### Scenario: Registering a supplier with opening balance and fiscal info
- **WHEN** an authorized user creates a supplier with a custom code, optional fiscal identifiers (`rc`, `nif`, `art`, `nis`, `activite`, `numFiscal`), and a non-zero `openingBalance`
- **THEN** the system stores the supplier with `current_balance = opening_balance`, records an immutable `OPENING_BALANCE` entry in `supplier_transactions`, and logs a `SUPPLIER_CREATED` audit entry

#### Scenario: Rejecting missing name or duplicate supplier code
- **WHEN** a user submits a supplier creation request with a blank `name` or a `code` that already exists
- **THEN** the system rejects the request with HTTP 400 and a descriptive French validation error

#### Scenario: Updating supplier master information
- **WHEN** an authorized user updates a supplier's contact details, optional fiscal fields, or active status via `PUT /api/suppliers/:id`
- **THEN** the system updates the record without modifying `opening_balance` or `current_balance` directly and logs a `SUPPLIER_UPDATED` audit entry

### Requirement: Default Cash-Only Supplier (FRN-DIVERS) with Backend Enforcement
The system SHALL maintain a pre-seeded default supplier record (`FRN-DIVERS`, `Fournisseur Divers / Comptant`, `is_default = TRUE`) for quick cash restocks and SHALL strictly enforce cash-only, zero-balance invariants on the backend.

#### Scenario: Automatic seeding of FRN-DIVERS
- **WHEN** the database schema is initialized or migrated
- **THEN** the system ensures a default supplier with code `FRN-DIVERS`, name `Fournisseur Divers / Comptant`, `is_default = TRUE`, `active = TRUE`, and `current_balance = 0` exists

#### Scenario: Rejecting non-cash purchases for FRN-DIVERS
- **WHEN** a client submits `POST /api/purchases` targeting `FRN-DIVERS` with `paymentCondition` set to `CREDIT` or `PARTIAL_DOWNPAYMENT`, or with a downpayment amount that creates debt, advance, or overpayment
- **THEN** the backend rejects the request with HTTP 400 stating that purchases from `Fournisseur Divers / Comptant` must be settled strictly in full cash (`FULL_CASH`)

#### Scenario: Rejecting standalone payments, adjustments, and refunds for FRN-DIVERS
- **WHEN** a client submits `POST /api/supplier-payments`, `POST /api/suppliers/:id/adjustment`, or `POST /api/suppliers/:id/refund` targeting `FRN-DIVERS`
- **THEN** the backend rejects the request with HTTP 400 and preserves `FRN-DIVERS.current_balance = 0`

### Requirement: Supplier Directory Pagination, KPIs, Typeahead Search, and CSV Export
The system SHALL provide paginated browsing, balance filtering, global KPI aggregation with optional skipping (`skipKpis=true`), server-side trigram typeahead search with `FRN-DIVERS` pinned first, supplier profile statistics, and CSV export.

#### Scenario: Filtering and paginating the supplier directory
- **WHEN** a user lists suppliers with `search`, `balanceFilter` (`creditors` for `current_balance > 0`, `advance` for `current_balance < 0`, `settled` for `current_balance = 0`), `page`, `limit`, and optional `skipKpis=true`
- **THEN** the system returns the paginated slice ordered with `is_default DESC, current_balance DESC, name ASC`, computes KPI totals (`totalSuppliers`, `totalCreditors`, `totalDebt`, `totalAdvance`) only when `skipKpis` is not `true`, and synchronizes filters to the browser URL

#### Scenario: Debounced supplier selector with pinned FRN-DIVERS
- **WHEN** a user opens or searches the supplier combobox in purchase forms
- **THEN** the combobox debounces input by 200ms, queries the backend using trigram-indexed search across `name`, `code`, and `phone`, permanently pins `FRN-DIVERS` at index 0, and hydrates any pre-selected `supplierId` by ID if outside the current search window

#### Scenario: Viewing supplier profile summary and exporting directory CSV
- **WHEN** a user opens `/suppliers/:id` or requests `GET /api/suppliers/export/csv`
- **THEN** the profile displays current balance status (debt owed, advance available, or settled), total purchased, total paid, and open unpaid purchase count; CSV export downloads a UTF-8 CSV of matching suppliers
