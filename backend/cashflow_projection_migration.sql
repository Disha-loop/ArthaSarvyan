-- FINLIFE: Cash Flow Projections Table
-- Run once in MySQL Workbench

CREATE TABLE IF NOT EXISTS cashflow_projections (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  user_id          INT NOT NULL,
  projection_date  DATE NOT NULL,
  opening_balance  DECIMAL(15,2) NOT NULL DEFAULT 0,
  expected_income  DECIMAL(15,2) NOT NULL DEFAULT 0,
  expected_expense DECIMAL(15,2) NOT NULL DEFAULT 0,
  closing_balance  DECIMAL(15,2) NOT NULL DEFAULT 0,
  risk_level       ENUM('low','medium','high') NOT NULL DEFAULT 'low',
  warning_message  VARCHAR(500) DEFAULT NULL,
  created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_date (user_id, projection_date),
  INDEX idx_cf_user_date (user_id, projection_date),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
