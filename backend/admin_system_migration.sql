-- ============================================================
-- Admin System Migration
-- Run this against your finlife database
-- ============================================================

-- 1. Ensure is_admin column exists on users
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_admin TINYINT(1) DEFAULT 0;

-- 2. Admin activity log table
CREATE TABLE IF NOT EXISTS admin_activity_log (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  admin_id    INT NOT NULL,
  action      VARCHAR(50) NOT NULL,
  details     TEXT,
  request_id  INT DEFAULT NULL,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 3. Add rejection reason column to access requests (if not exists)
ALTER TABLE legacy_access_requests
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT DEFAULT NULL;

-- 4. Verify the setup
SELECT 'Admin migration complete' AS status;
