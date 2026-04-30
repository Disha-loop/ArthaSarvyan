-- FINLIFE: Remittance Service Rates Table
-- Run once in MySQL Workbench

CREATE TABLE IF NOT EXISTS remittance_service_rates (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  service_name   VARCHAR(100) NOT NULL,
  currency_from  VARCHAR(10)  NOT NULL DEFAULT 'INR',
  currency_to    VARCHAR(10)  NOT NULL DEFAULT 'USD',
  exchange_rate  DECIMAL(12,6) NOT NULL,
  mid_market_rate DECIMAL(12,6) NOT NULL,
  fee_percent    DECIMAL(5,4) NOT NULL DEFAULT 0,
  flat_fee       DECIMAL(10,2) NOT NULL DEFAULT 0,
  last_updated   TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_service_pair (service_name, currency_from, currency_to),
  INDEX idx_currency_pair (currency_from, currency_to)
);

-- Seed with realistic INR→USD rates (mid-market ~83.50 as of 2025)
INSERT INTO remittance_service_rates
  (service_name, currency_from, currency_to, exchange_rate, mid_market_rate, fee_percent, flat_fee)
VALUES
  ('Wise',          'INR','USD', 83.08, 83.50, 0.0065, 149.00),
  ('Remitly',       'INR','USD', 82.67, 83.50, 0.0100, 199.00),
  ('Western Union', 'INR','USD', 81.44, 83.50, 0.0200, 349.00),
  ('PayPal',        'INR','USD', 80.58, 83.50, 0.0350, 399.00),
  ('Bank SWIFT',    'INR','USD', 80.16, 83.50, 0.0400, 499.00),
  ('Instarem',      'INR','USD', 82.99, 83.50, 0.0075, 175.00),
  ('BookMyForex',   'INR','USD', 83.15, 83.50, 0.0050, 199.00)
ON DUPLICATE KEY UPDATE
  exchange_rate   = VALUES(exchange_rate),
  mid_market_rate = VALUES(mid_market_rate),
  fee_percent     = VALUES(fee_percent),
  flat_fee        = VALUES(flat_fee),
  last_updated    = NOW();
