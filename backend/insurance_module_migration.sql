-- ═══════════════════════════════════════════════════════════════════════════
-- FINLIFE Insurance Module — Migration
-- Run once in MySQL Workbench
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Insurance Providers (IRDA-registered insurer directory) ───────────────
CREATE TABLE IF NOT EXISTS insurance_providers (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  provider_code    VARCHAR(20)  NOT NULL UNIQUE,   -- e.g. 'LIC', 'HDFC_LIFE'
  provider_name    VARCHAR(150) NOT NULL,
  irda_reg_number  VARCHAR(50)  DEFAULT NULL,
  provider_type    ENUM('life','health','general','composite') NOT NULL,
  api_endpoint     VARCHAR(300) DEFAULT NULL,       -- mock or real
  api_key_env      VARCHAR(100) DEFAULT NULL,       -- env var name for API key
  is_active        TINYINT(1)   NOT NULL DEFAULT 1,
  logo_url         VARCHAR(300) DEFAULT NULL,
  helpline         VARCHAR(30)  DEFAULT NULL,
  claim_email      VARCHAR(150) DEFAULT NULL,
  created_at       TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_prov_type (provider_type)
);

-- ── 2. Claims ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS claims (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  user_id             INT NOT NULL,
  policy_id           INT NOT NULL,
  claim_type          ENUM('health','life','vehicle','home','travel','other') NOT NULL,
  claim_reason        VARCHAR(300) NOT NULL,
  incident_date       DATE NOT NULL,
  claim_amount        DECIMAL(15,2) DEFAULT NULL,
  approved_amount     DECIMAL(15,2) DEFAULT NULL,
  status              ENUM('draft','submitted','under_review','approved','rejected','settled','withdrawn') NOT NULL DEFAULT 'draft',
  rejection_reason    TEXT DEFAULT NULL,
  insurer_claim_ref   VARCHAR(100) DEFAULT NULL,    -- reference from insurer
  hospital_name       VARCHAR(200) DEFAULT NULL,    -- for health claims
  hospital_address    TEXT DEFAULT NULL,
  treating_doctor     VARCHAR(150) DEFAULT NULL,
  notes               TEXT DEFAULT NULL,
  submitted_at        TIMESTAMP NULL DEFAULT NULL,
  settled_at          TIMESTAMP NULL DEFAULT NULL,
  created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_claim_user   (user_id),
  INDEX idx_claim_policy (policy_id),
  INDEX idx_claim_status (status),
  FOREIGN KEY (user_id)   REFERENCES users(id)              ON DELETE CASCADE,
  FOREIGN KEY (policy_id) REFERENCES insurance_policies(id) ON DELETE CASCADE
);

-- ── 3. Claim Documents ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS claim_documents (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  claim_id      INT NOT NULL,
  user_id       INT NOT NULL,
  doc_type      VARCHAR(100) NOT NULL,   -- 'death_certificate', 'hospital_bill', etc.
  doc_label     VARCHAR(200) NOT NULL,   -- human-readable label
  file_path     VARCHAR(500) DEFAULT NULL,
  file_name     VARCHAR(255) DEFAULT NULL,
  file_size     INT          DEFAULT NULL,
  mime_type     VARCHAR(100) DEFAULT NULL,
  is_required   TINYINT(1)   NOT NULL DEFAULT 1,
  is_uploaded   TINYINT(1)   NOT NULL DEFAULT 0,
  verified      TINYINT(1)   NOT NULL DEFAULT 0,
  uploaded_at   TIMESTAMP NULL DEFAULT NULL,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_cd_claim (claim_id),
  FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id)  REFERENCES users(id)  ON DELETE CASCADE
);

-- ── 4. Claim Status Logs ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS claim_status_logs (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  claim_id    INT NOT NULL,
  user_id     INT NOT NULL,
  old_status  VARCHAR(50) DEFAULT NULL,
  new_status  VARCHAR(50) NOT NULL,
  changed_by  ENUM('user','system','insurer','admin') NOT NULL DEFAULT 'system',
  note        TEXT DEFAULT NULL,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_csl_claim (claim_id),
  FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE
);

-- ── 5. Add renewal_status to insurance_policies ──────────────────────────────
ALTER TABLE insurance_policies
  ADD COLUMN IF NOT EXISTS renewal_status
    ENUM('active','expiring_soon','expired','renewed','cancelled')
    NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS renewal_reminder_sent TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS synced_from_provider  TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS provider_policy_id    VARCHAR(100) DEFAULT NULL;

-- ── 6. Seed insurance providers ──────────────────────────────────────────────
INSERT INTO insurance_providers
  (provider_code, provider_name, irda_reg_number, provider_type, helpline, claim_email)
VALUES
  ('LIC',          'Life Insurance Corporation of India',  '512',  'life',      '022-68276827',  'bo@licindia.com'),
  ('HDFC_LIFE',    'HDFC Life Insurance',                  '101',  'life',      '1800-266-9777', 'service@hdfclife.com'),
  ('ICICI_PRU',    'ICICI Prudential Life Insurance',      '105',  'life',      '1860-266-7766', 'lifeline@iciciprulife.com'),
  ('SBI_LIFE',     'SBI Life Insurance',                   '111',  'life',      '1800-267-9090', 'info@sbilife.co.in'),
  ('MAX_LIFE',     'Max Life Insurance',                   '104',  'life',      '1860-120-5577', 'service@maxlifeinsurance.com'),
  ('STAR_HEALTH',  'Star Health and Allied Insurance',     '129',  'health',    '1800-425-2255', 'support@starhealth.in'),
  ('NIVA_BUPA',    'Niva Bupa Health Insurance',           '145',  'health',    '1800-200-8888', 'care@nivabupa.com'),
  ('CARE_HEALTH',  'Care Health Insurance',                '148',  'health',    '1800-102-4488', 'care@careinsurance.com'),
  ('BAJAJ_ALLIANZ','Bajaj Allianz General Insurance',      '113',  'general',   '1800-209-5858', 'bagichelp@bajajallianz.co.in'),
  ('NEW_INDIA',    'New India Assurance',                  '190',  'general',   '1800-209-1415', 'ho@newindia.co.in')
ON DUPLICATE KEY UPDATE provider_name = VALUES(provider_name);
