-- Legacy System: Missing columns migration
-- Run this in MySQL Workbench or terminal
ALTER TABLE legacy_access_requests
  ADD COLUMN IF NOT EXISTS death_certificate_url VARCHAR(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS id_proof_url          VARCHAR(500) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS otp_code              VARCHAR(10)  DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS otp_expires_at        DATETIME     DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS otp_verified          TINYINT(1)   DEFAULT 0,
  ADD COLUMN IF NOT EXISTS admin_notes           TEXT         DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS verified_by_admin     TINYINT(1)   DEFAULT 0,
  ADD COLUMN IF NOT EXISTS verified_at           DATETIME     DEFAULT NULL;
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_checkin          DATETIME     DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS checkin_interval_days INT          DEFAULT 30,
  ADD COLUMN IF NOT EXISTS deadman_enabled       TINYINT(1)   DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deadman_warned        TINYINT(1)   DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_admin              TINYINT(1)   DEFAULT 0,
  ADD COLUMN IF NOT EXISTS emergency_note        TEXT         DEFAULT NULL;
CREATE TABLE IF NOT EXISTS legacy_access_requests (
  id                    INT AUTO_INCREMENT PRIMARY KEY,
  user_id               INT NOT NULL,
  requester_name        VARCHAR(100) NOT NULL,
  requester_email       VARCHAR(100) NOT NULL,
  relationship          VARCHAR(50),
  status                ENUM('pending','approved','rejected') DEFAULT 'pending',
  death_certificate_url VARCHAR(500) DEFAULT NULL,
  id_proof_url          VARCHAR(500) DEFAULT NULL,
  otp_code              VARCHAR(10)  DEFAULT NULL,
  otp_expires_at        DATETIME     DEFAULT NULL,
  otp_verified          TINYINT(1)   DEFAULT 0,
  admin_notes           TEXT         DEFAULT NULL,
  verified_by_admin     TINYINT(1)   DEFAULT 0,
  verified_at           DATETIME     DEFAULT NULL,
  created_at            TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Video Will columns (Personal Video/Audio Message feature)
-- Run each ALTER separately; ignore errors if columns already exist
ALTER TABLE users ADD COLUMN video_will          LONGTEXT     DEFAULT NULL;
ALTER TABLE users ADD COLUMN video_will_type     VARCHAR(50)  DEFAULT NULL;
ALTER TABLE users ADD COLUMN video_will_title    VARCHAR(200) DEFAULT NULL;
ALTER TABLE users ADD COLUMN video_will_duration INT          DEFAULT NULL;
ALTER TABLE users ADD COLUMN video_will_saved_at DATETIME     DEFAULT NULL;