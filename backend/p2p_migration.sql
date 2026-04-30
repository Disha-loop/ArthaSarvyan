-- Run this once to add the reference_id column to the transactions table.
-- It links the sender's debit row and receiver's credit row for P2P transfers.

ALTER TABLE transactions
  ADD COLUMN reference_id VARCHAR(64) NULL
  AFTER transaction_id_external;

-- Optional index for fast lookup of both sides of a transfer
CREATE INDEX idx_transactions_reference_id ON transactions (reference_id);
