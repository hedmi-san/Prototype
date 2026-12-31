## ADDED Requirements

### Requirement: Pre-Reception Bons Excluded from Supplier Financials
The supplier ledger, payment allocation, and supplier statistics SHALL only consider received purchases (`status = 'COMPLETED'`). Pre-reception bons (`PENDING`, `CONFIRMED`) SHALL never create supplier transactions, never receive payment allocations, and never count toward supplier purchase totals, paid totals, or open-purchase counts. Deposits paid before delivery SHALL be recorded as standalone supplier payments without allocation (supplier advance) and deducted automatically at reception.

#### Scenario: Rejecting a payment allocation to a pending bon
- **WHEN** a user records a supplier payment with an allocation targeting a bon whose status is `PENDING` or `CONFIRMED`
- **THEN** the transaction rolls back and the system returns HTTP 400 stating that only received purchases can receive allocations

#### Scenario: Supplier payment modal hides pre-reception bons
- **WHEN** a user opens the supplier payment modal for a supplier that has 2 `CONFIRMED` bons and 1 `UNPAID` received purchase
- **THEN** only the received purchase is offered for allocation

#### Scenario: Supplier statistics ignore pre-reception bons
- **WHEN** a supplier has a `COMPLETED` purchase of `50,000` DA and a `CONFIRMED` bon of `30,000` DA
- **THEN** the supplier detail reports `purchasesCount = 1`, `totalPurchased = 50,000`, and the confirmed bon is not counted as an open purchase

#### Scenario: Deposit before delivery deducted at reception
- **WHEN** a user records an unallocated `10,000` DA payment to a supplier while a bon is `CONFIRMED`, then receives that bon for `25,000` DA with advance usage enabled
- **THEN** the supplier balance shows a `10,000` DA advance before reception, and at reception `advance_deducted = 10,000` and the remaining `15,000` DA follows the chosen payment condition
