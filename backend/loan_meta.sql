USE finlife;

-- Table to store loan-related metadata (repo rate, last update, etc.)
CREATE TABLE IF NOT EXISTS loan_meta (
  id INT AUTO_INCREMENT PRIMARY KEY,
  meta_key VARCHAR(100) UNIQUE NOT NULL,
  meta_value TEXT,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
