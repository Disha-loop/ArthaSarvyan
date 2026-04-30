-- Fraud Scoring Migration
-- Run once against your finlife database

-- 1. Add location columns to transactions table
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS latitude  DECIMAL(10,8) NULL,
  ADD COLUMN IF NOT EXISTS longitude DECIMAL(11,8) NULL;

-- 2. Fraud scores table — stores per-transaction fraud scores
CREATE TABLE IF NOT EXISTS fraud_scores (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  transaction_id    INT NOT NULL,
  user_id           INT NOT NULL,
  score             INT NOT NULL DEFAULT 0,
  risk_level        ENUM('low','medium','high') DEFAULT 'low',
  flags             JSON,
  signals           JSON,
  impossible_travel BOOLEAN DEFAULT FALSE,
  created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_txn (transaction_id),
  FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_risk (user_id, risk_level),
  INDEX idx_impossible (impossible_travel)
);

-- 3. Fraud alerts table — actionable alerts for users
CREATE TABLE IF NOT EXISTS fraud_alerts (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  user_id        INT NOT NULL,
  transaction_id INT,
  alert_type     VARCHAR(50) NOT NULL,
  message        TEXT NOT NULL,
  score          INT DEFAULT 0,
  is_read        BOOLEAN DEFAULT FALSE,
  is_resolved    BOOLEAN DEFAULT FALSE,
  created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_alerts (user_id, is_read)
);
