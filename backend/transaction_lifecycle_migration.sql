-- Transaction Lifecycle Migration
-- Run once against your finlife database.

-- 1. Add status column to transactions table
ALTER TABLE transactions
  ADD COLUMN status ENUM('pending','success','failed','refunded') NOT NULL DEFAULT 'success'
  AFTER notes;

-- 2. Add failure_reason for debugging failed transactions
ALTER TABLE transactions
  ADD COLUMN failure_reason VARCHAR(255) NULL
  AFTER status;

-- 3. Backfill: all existing rows are already completed payments → mark as success
UPDATE transactions SET status = 'success' WHERE status = 'success';

-- 4. Add failed_reason to payment_transactions for gateway failure tracking
ALTER TABLE payment_transactions
  ADD COLUMN failure_reason VARCHAR(255) NULL
  AFTER status;

-- 5. Index for fast status queries
CREATE INDEX idx_transactions_status ON transactions (status);
CREATE INDEX idx_transactions_user_status ON transactions (user_id, status);
