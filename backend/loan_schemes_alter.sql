USE finlife;

-- Add source and last_scraped_at columns to loan_schemes
ALTER TABLE loan_schemes
  ADD COLUMN IF NOT EXISTS source ENUM('scraped','manual') DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS last_scraped_at TIMESTAMP NULL;
