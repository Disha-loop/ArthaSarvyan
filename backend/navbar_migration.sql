-- Navbar Feature Migration
-- Run once against your finlife database

-- 1. Login sessions table
CREATE TABLE IF NOT EXISTS login_sessions (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT NOT NULL,
  ip_address  VARCHAR(45),
  user_agent  TEXT,
  latitude    DECIMAL(10,8),
  longitude   DECIMAL(11,8),
  city        VARCHAR(100),
  logged_in_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_login_user (user_id, logged_in_at)
);

-- 2. OTP table for forgot password
CREATE TABLE IF NOT EXISTS password_reset_otps (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT NOT NULL,
  otp        VARCHAR(6) NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  used       BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 3. Support tickets table
CREATE TABLE IF NOT EXISTS support_tickets (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT,
  name        VARCHAR(100),
  email       VARCHAR(150),
  subject     VARCHAR(200),
  message     TEXT NOT NULL,
  status      ENUM('open','in_progress','resolved') DEFAULT 'open',
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- 4. Add profile_picture column if not exists
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_picture TEXT;
