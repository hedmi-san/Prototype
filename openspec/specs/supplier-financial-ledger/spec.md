# Supplier Financial Ledger Specification

## Purpose
Provides an immutable Account 401 double-column supplier financial ledger tracking payables, standalone supplier payments with purchase allocation, automatic advance deduction with opt-out, advance cash refunds, manual balance adjustments, and date-filtered statements of account.

## Requirements

### Requirement: Immutable Account 401 Supplier Ledger
The system SHALL maintain an append-only double-column ledger (`supplier_transactions`) for every financial event affecting a supplier account, using Account 401 semantics where `CREDIT` increases debt owed to the supplier, `DEBIT` decreases debt owed, and `running_balance = previous_balance + credit - debit`.

#### Scenario: Ledger sign semantics for debt and advance
- **WHEN** a purchase of `100,000 DA` on credit is posted for a supplier with balance `0`
- **THEN** the system records a `PURCHASE` transaction with `debit = 0`, `credit = 100,000`, `running_balance = +100,000`, and updates `suppliers.current_balance = +100,000` (debt owed to supplier)

#### Scenario: Overpayment creates an advance credit balance
- **WHEN** a payment of `120,000 DA` is posted for a supplier with balance `+100,000`
- **THEN** the system records a `PAYMENT` transaction with `debit = 120,000`, `credit = 0`, `running_balance = -20,000`, and updates `suppliers.current_balance = -20,000` (`20,000 DA` advance credit available)

### Requirement: Standalone Supplier Payments (Versements Fournisseurs) and Allocations
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to record standalone payments (`POST /api/supplier-payments`) for active named suppliers with payment method (`CASH`, `CHECK`, `BANK_TRANSFER`, `CARD`), optional reference number, notes, and optional allocation across one or more open purchases.

#### Scenario: Recording a supplier payment allocated to unpaid purchases
- **WHEN** an authorized user records a payment of `80,000 DA` for a named supplier and allocates `50,000 DA` to Purchase A and `30,000 DA` to Purchase B
- **THEN** the system locks the supplier and target purchases (`FOR UPDATE`), creates a `supplier_payments` record (`FPAY-...`), inserts a `DEBIT` entry in `supplier_transactions`, inserts `supplier_payment_allocations`, updates each purchase's `paid_amount` and `payment_status` (`PAID` or `PARTIALLY_PAID`), decreases `suppliers.current_balance` by `80,000`, and logs a `SUPPLIER_PAYMENT_RECORDED` audit entry

#### Scenario: Rejecting invalid allocations
- **WHEN** a payment allocation targets a cancelled purchase, a purchase belonging to another supplier, an amount exceeding the purchase's remaining balance, or allocations whose sum exceeds the payment amount
- **THEN** the transaction rolls back completely and returns HTTP 400 with a descriptive French error

#### Scenario: Unallocated payment builds advance or reduces general balance
- **WHEN** an authorized user records a payment without allocations (or with partial allocations totaling less than the payment amount)
- **THEN** the full payment amount is debited in `supplier_transactions`, decreasing `suppliers.current_balance` and creating an advance (`current_balance < 0`) if the payment exceeds existing debt

### Requirement: Automatic Supplier Advance Deduction with Opt-Out
The system SHALL automatically detect available advance credit (`current_balance < 0`) for active named suppliers during purchase creation and apply it toward the purchase total unless the user explicitly opts out.

#### Scenario: Automatic deduction of supplier advance on new purchase
- **WHEN** a named supplier has `current_balance = -25,000` (`25,000 DA` advance) and a purchase of `60,000 DA` is created with `useAdvanceCredit` omitted or `true` and `paymentCondition = 'CREDIT'`
- **THEN** the system sets `advance_deducted = 25,000`, `paid_amount = 25,000`, `payment_status = 'PARTIALLY_PAID'`, notes the advance imputation in `supplier_transactions`, and updates `suppliers.current_balance = +35,000`

#### Scenario: Opting out of advance deduction
- **WHEN** a named supplier has an available advance and a purchase is created with `useAdvanceCredit = false`
- **THEN** the system sets `advance_deducted = 0`, computes cash/credit payment against the full purchase total, and logs a `PURCHASE_ADVANCE_OPT_OUT` audit entry

### Requirement: Supplier Advance Cash Refunds (Remboursement d'Avance)
The system SHALL allow `ADMIN`, `MANAGER`, and `ACCOUNTANT` users to record cash refunds (`POST /api/suppliers/:id/refund`) when a named supplier holds a prepaid advance balance (`current_balance < 0`).

#### Scenario: Processing a supplier advance refund
- **WHEN** an authorized user records a refund of `15,000 DA` for a named supplier whose `current_balance` is `-20,000`
- **THEN** the system creates a `supplier_refunds` record (`SREF-YYYYMMDD-XXXX`), records a `REFUND` ledger entry with `debit = 0` and `credit = 15,000`, updates `suppliers.current_balance` to `-5,000`, and logs a `SUPPLIER_ADVANCE_REFUND` audit entry

#### Scenario: Rejecting refund exceeding available advance
- **WHEN** a user attempts to refund a supplier with `current_balance >= 0` or an amount greater than `ABS(current_balance)`
- **THEN** the system rejects the request with HTTP 400 and makes no balance change

### Requirement: Manual Supplier Balance Adjustments
The system SHALL allow only `ADMIN` and `MANAGER` users to post manual balance adjustments (`POST /api/suppliers/:id/adjustment`) for named suppliers with a mandatory non-empty justification.

#### Scenario: Recording an authorized manual adjustment
- **WHEN** an `ADMIN` or `MANAGER` submits a positive `amount`, `direction` (`DEBIT` to decrease debt or `CREDIT` to increase debt), and non-empty `description` for a named supplier
- **THEN** the system inserts an `ADJUSTMENT` transaction in `supplier_transactions`, updates `suppliers.current_balance`, and logs a `SUPPLIER_BALANCE_ADJUSTED` audit entry

#### Scenario: Blocking ACCOUNTANT from manual balance adjustments
- **WHEN** an `ACCOUNTANT` calls `POST /api/suppliers/:id/adjustment`
- **THEN** the system rejects the request with HTTP 403

### Requirement: Date-Filtered Statement of Account (Extrait de Compte Fournisseur)
The system SHALL provide a paginated, date-filtered statement of account (`GET /api/suppliers/:id/statement`) and CSV export (`GET /api/suppliers/:id/statement/csv`) computing period opening balance, period debit/credit totals, progressive running balances, and closing balance.

#### Scenario: Generating a date-filtered supplier statement
- **WHEN** a user requests a supplier's statement for `startDate` through `endDate`
- **THEN** the system computes `periodOpeningBalance = SUM(credit) - SUM(debit)` for all transactions prior to `startDate`, returns paginated transactions ordered chronologically with progressive `runningBalance`, period `totalDebit`, `totalCredit`, and `closingBalance = periodOpeningBalance + totalCredit - totalDebit`
