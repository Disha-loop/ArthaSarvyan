-- Plan payments table for tracking UPI QR payments (manual verification)
CREATE TABLE IF NOT EXISTS plan_payments (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  user_id             INT NOT NULL,
  plan                ENUM('starter','plus','pro') NOT NULL,
  amount              DECIMAL(10,2) NOT NULL,
  payment_method      ENUM('razorpay','upi_qr') NOT NULL,
  razorpay_order_id   VARCHAR(100) NULL,
  razorpay_payment_id VARCHAR(100) NULL,
  utr_number          VARCHAR(100) NULL,
  status              ENUM('pending','verified','failed') DEFAULT 'pending',
  created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  verified_at         TIMESTAMP NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
