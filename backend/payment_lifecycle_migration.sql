-- Payment Lifecycle Migration
-- Run once against your finlife database

-- 1. Add missing columns to payment_transactions
ALTER TABLE payment_transactions
  ADD COLUMN IF NOT EXISTS failure_reason   TEXT,
  ADD COLUMN IF NOT EXISTS retry_count      INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_retry_at    TIMESTAMP NULL,
  ADD COLUMN IF NOT EXISTS refund_id        VARCHAR(100),
  ADD COLUMN IF NOT EXISTS webhook_event_id VARCHAR(100),
  ADD COLUMN IF NOT EXISTS status_history   JSON,
  ADD COLUMN IF NOT EXISTS receipt          VARCHAR(100);

-- 2. Add missing columns to transactions
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS reference_id   VARCHAR(100);

-- 3. Index for fast webhook lookups
CREATE INDEX IF NOT EXISTS idx_pt_order ON payment_transactions (razorpay_order_id);
CREATE INDEX IF NOT EXISTS idx_pt_payment ON payment_transactions (razorpay_payment_id);
CREATE INDEX IF NOT EXISTS idx_pt_user_status ON payment_transactions (user_id, status);
