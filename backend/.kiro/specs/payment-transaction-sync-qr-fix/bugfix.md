# Bugfix Requirements Document

## Introduction

Three bugs affect the FinLife payments feature:

1. **Transaction Sync Bug**: After a successful payment via the payments page, the transaction is saved to `payment_transactions` but does NOT appear in the dashboard's recent transactions list or spending pie chart. The `verifyPayment` function already contains code to insert into the `transactions` table, but the sync is failing silently — likely due to a schema mismatch (wrong column names or missing required fields).

2. **QR Endpoint Bug**: The `POST /api/payments/qr` endpoint in `paymentController.js` still generates a FinLife-branded receive QR (`finlife@upi`, name: `FINLIFE Payment`). This is incorrect — the payments page no longer uses this endpoint (it now correctly uses the device camera to scan the recipient's QR). The endpoint is orphaned and misleading; it should be removed. FinLife's own QR for receiving subscription payments is correctly handled separately via `GET /api/payments/finlife-qr` in `subscriptions.html`.

3. **P2P Transfer Transaction Missing**: When a user sends money to another user inside the app (P2P/user-to-user transfer), no entries are written to the `transactions` table. There is no P2P transfer function in `paymentController.js` at all — the feature is absent. As a result, neither the sender's debit nor the receiver's credit appears in transaction history, spending summaries, or the dashboard pie chart. The two sides of the transfer are not linked by a common `reference_id`, and no atomic DB transaction wraps both inserts to guarantee consistency.

---

## Bug Analysis

### Current Behavior (Defect)

**Bug 1 — Transaction Sync**

1.1 WHEN a user completes a payment via the payments page and `verifyPayment` is called THEN the system inserts into `payment_transactions` with status `captured` but the corresponding `INSERT INTO transactions` fails silently, leaving the `transactions` table unchanged

1.2 WHEN the dashboard loads after a payment THEN the system displays the recent transactions list and spending pie chart without the newly completed payment, because no row was written to the `transactions` table

1.3 WHEN `verifyPayment` encounters a DB error during the `transactions` insert THEN the system swallows the error and returns `{ success: true }` to the client, giving no indication that the sync failed

**Bug 2 — Orphaned QR Endpoint**

1.4 WHEN `POST /api/payments/qr` is called THEN the system generates a QR code pointing to `finlife@upi` with name `FINLIFE Payment`, which is a receive-money QR for FinLife itself — not a payment-to-recipient QR

1.5 WHEN the payments page QR tab is used THEN the system correctly opens the device camera to scan the recipient's QR (the `POST /api/payments/qr` endpoint is not called at all), making the endpoint dead code that no longer serves any frontend purpose

**Bug 3 — P2P Transfer Transaction Missing**

1.6 WHEN a user initiates a P2P transfer to another app user THEN the system has no handler for this action — no `transactions` row is created for the sender (debit) and no `transactions` row is created for the receiver (credit)

1.7 WHEN a P2P transfer completes THEN the system does not link the sender's debit and receiver's credit with a shared `reference_id`, making it impossible to correlate the two sides of the transfer

1.8 WHEN a P2P transfer partially fails (e.g., sender debit succeeds but receiver credit fails) THEN the system has no rollback mechanism, leaving the `transactions` table in an inconsistent state

1.9 WHEN the sender's dashboard loads after a P2P transfer THEN the system displays no debit entry for the transfer, because nothing was written to the `transactions` table

1.10 WHEN the receiver's dashboard loads after a P2P transfer THEN the system displays no credit entry for the transfer, because nothing was written to the `transactions` table

---

### Expected Behavior (Correct)

**Bug 1 — Transaction Sync**

2.1 WHEN a user completes a payment and `verifyPayment` succeeds THEN the system SHALL insert a corresponding row into the `transactions` table with correct column values matching the `transactions` schema (`user_id`, `transaction_date`, `amount`, `type`, `raw_description`, `decoded_description`, `category`, `payment_method`, `transaction_id_external`)

2.2 WHEN the dashboard loads after a payment THEN the system SHALL display the completed payment in the recent transactions list and SHALL reflect it in the spending pie chart, because the `transactions` table now contains the synced row

2.3 WHEN `verifyPayment` encounters a DB error during the `transactions` insert THEN the system SHALL log the error so it is visible in server logs, while still returning success for the payment itself (the payment capture is not rolled back)

**Bug 2 — Orphaned QR Endpoint**

2.4 WHEN the `POST /api/payments/qr` route is requested THEN the system SHALL return a `404` or `410 Gone` response (or the route SHALL be removed entirely), since the payments page no longer uses it and it generates a misleading FinLife-branded receive QR

2.5 WHEN a user navigates to the QR tab on the payments page THEN the system SHALL continue to open the device camera to scan the recipient's UPI QR code and process payment via Razorpay, with no dependency on `POST /api/payments/qr`

**Bug 3 — P2P Transfer Transaction Missing**

2.6 WHEN a user initiates a P2P transfer to another app user THEN the system SHALL create a `debit` entry in the `transactions` table for the sender with the correct `amount`, `type='debit'`, `category='transfer'`, `payment_method='upi'`, and a generated `reference_id`

2.7 WHEN a user initiates a P2P transfer to another app user THEN the system SHALL create a `credit` entry in the `transactions` table for the receiver with the correct `amount`, `type='credit'`, `category='transfer'`, `payment_method='upi'`, and the same `reference_id` as the sender's entry

2.8 WHEN both the sender debit and receiver credit inserts are required THEN the system SHALL wrap them in a single atomic DB transaction so that either both succeed or both are rolled back on failure

2.9 WHEN a P2P transfer is recorded THEN the system SHALL assign a common `reference_id` (e.g., a UUID or timestamp-based token) to both the sender's debit row and the receiver's credit row, linking the two sides of the transfer

2.10 WHEN a P2P transfer fails at any point THEN the system SHALL roll back all partial DB writes and return an appropriate error response to the caller

---

### Unchanged Behavior (Regression Prevention)

3.1 WHEN a payment is made and `verifyPayment` is called THEN the system SHALL CONTINUE TO update `payment_transactions` status to `captured` and return `{ success: true, payment_id }` to the client

3.2 WHEN the payments history tab is loaded THEN the system SHALL CONTINUE TO display all entries from `payment_transactions` correctly via `GET /api/payments/history`

3.3 WHEN a user visits the subscriptions page and selects a FinLife plan THEN the system SHALL CONTINUE TO display FinLife's own UPI QR via `GET /api/payments/finlife-qr` for subscription payment

3.4 WHEN the dashboard loads transactions for a given month THEN the system SHALL CONTINUE TO query the `transactions` table via `GET /api/transactions` and display all pre-existing transaction rows correctly

3.5 WHEN the spending pie chart loads THEN the system SHALL CONTINUE TO render category breakdowns from `GET /api/transactions/summary` for all transaction types (not just payments)

3.6 WHEN a user uses the UPI Validator, Autopay Manager, or Make Payment tabs THEN the system SHALL CONTINUE TO function independently of any QR endpoint changes

3.7 WHEN a user views their transaction history THEN the system SHALL CONTINUE TO display all pre-existing transactions (non-P2P) correctly, with no changes to existing `addTransaction`, `getTransactions`, `getSummary`, or `deleteTransaction` behaviour

3.8 WHEN a user's balance is updated as part of a P2P transfer THEN the system SHALL CONTINUE TO reflect correct balances for all other transaction types that do not involve P2P transfers

---

## Bug Condition Derivation

### Bug 1 — Transaction Sync

```pascal
FUNCTION isBugCondition_Sync(X)
  INPUT: X of type PaymentVerifyRequest
  OUTPUT: boolean

  RETURN X.razorpay_signature IS VALID
     AND payment_transactions row EXISTS for X.razorpay_order_id
     AND transactions table does NOT contain a row with transaction_id_external = X.razorpay_payment_id
END FUNCTION

// Property: Fix Checking — Sync to transactions table
FOR ALL X WHERE isBugCondition_Sync(X) DO
  result ← verifyPayment'(X)
  ASSERT transactions table CONTAINS row WHERE transaction_id_external = X.razorpay_payment_id
  ASSERT result.success = true
END FOR

// Property: Preservation Checking
FOR ALL X WHERE NOT isBugCondition_Sync(X) DO
  ASSERT verifyPayment(X) = verifyPayment'(X)
END FOR
```

### Bug 2 — Orphaned QR Endpoint

```pascal
FUNCTION isBugCondition_QR(X)
  INPUT: X of type APIRequest
  OUTPUT: boolean

  RETURN X.method = 'POST' AND X.path = '/api/payments/qr'
END FUNCTION

// Property: Fix Checking — Endpoint removed or repurposed
FOR ALL X WHERE isBugCondition_QR(X) DO
  result ← handleRequest'(X)
  ASSERT result.status IN (404, 410)
     OR route '/api/payments/qr' does NOT exist
END FOR

// Property: Preservation Checking — QR scanner flow unaffected
FOR ALL X WHERE NOT isBugCondition_QR(X) DO
  ASSERT handleRequest(X) = handleRequest'(X)
END FOR
```

### Bug 3 — P2P Transfer Transaction Missing

```pascal
FUNCTION isBugCondition_P2P(X)
  INPUT: X of type P2PTransferRequest
  OUTPUT: boolean

  RETURN X.sender_id IS VALID
     AND X.receiver_id IS VALID
     AND X.sender_id ≠ X.receiver_id
     AND X.amount > 0
     AND transactions table does NOT contain a debit row for X.sender_id linked to this transfer
     AND transactions table does NOT contain a credit row for X.receiver_id linked to this transfer
END FUNCTION

// Property: Fix Checking — Dual transaction entries created atomically
FOR ALL X WHERE isBugCondition_P2P(X) DO
  result ← transferP2P'(X)
  ASSERT transactions table CONTAINS debit row WHERE user_id = X.sender_id AND amount = X.amount AND type = 'debit' AND reference_id = result.reference_id
  ASSERT transactions table CONTAINS credit row WHERE user_id = X.receiver_id AND amount = X.amount AND type = 'credit' AND reference_id = result.reference_id
  ASSERT both rows share the same reference_id
  ASSERT result.success = true
END FOR

// Property: Atomicity — No partial writes on failure
FOR ALL X WHERE isBugCondition_P2P(X) AND transferP2P'(X) FAILS DO
  ASSERT transactions table does NOT contain a debit row for X.sender_id from this transfer
  ASSERT transactions table does NOT contain a credit row for X.receiver_id from this transfer
END FOR

// Property: Preservation Checking
FOR ALL X WHERE NOT isBugCondition_P2P(X) DO
  ASSERT transferP2P(X) = transferP2P'(X)
END FOR
```
