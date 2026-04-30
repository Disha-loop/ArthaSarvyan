'use strict';
/**
 * FINLIFE — Remittance Execution Service (Mock)
 *
 * Simulates Wise / RazorpayX / Bank SWIFT transfer execution.
 * In production: replace mockProviderExecute() with real provider API calls.
 *
 * Transfer flow: initiated → compliance_check → processing → completed | failed
 *
 * RBI/FEMA rules enforced:
 *  - LRS limit: USD 250,000 per financial year per individual
 *  - Purpose code mandatory (RBI A2 form)
 *  - KYC must be verified before transfer
 */

const db    = require('../config/db');
const axios = require('axios');

// ─── RBI Purpose Codes (A2 Form) ─────────────────────────────────────────────
const PURPOSE_CODES = {
  'P0001': 'Advance payment against imports',
  'P0002': 'Payment towards imports — settlement of invoice',
  'P1001': 'Travel',
  'P1002': 'Business travel',
  'P1301': 'Education — fees to universities/colleges',
  'P1302': 'Education — other expenses',
  'P1401': 'Medical treatment abroad',
  'P1601': 'Maintenance of close relatives abroad',
  'P1602': 'Gift remittance',
  'P1603': 'Donation',
  'P1604': 'Employment and self-employment abroad',
  'S0001': 'Software services',
  'S0002': 'Hardware consultancy',
  'S1301': 'Subscription to foreign journals',
};

// ─── LRS annual limit ─────────────────────────────────────────────────────────
const LRS_LIMIT_USD = 250000;

// ─── Mock provider execution ──────────────────────────────────────────────────
const PROVIDER_CONFIGS = {
  'Wise':          { success_rate: 0.97, processing_ms: 500,  ref_prefix: 'WISE'  },
  'Remitly':       { success_rate: 0.95, processing_ms: 800,  ref_prefix: 'RMTLY' },
  'Western Union': { success_rate: 0.93, processing_ms: 1200, ref_prefix: 'WU'    },
  'Bank SWIFT':    { success_rate: 0.90, processing_ms: 2000, ref_prefix: 'SWIFT' },
  'Instarem':      { success_rate: 0.96, processing_ms: 600,  ref_prefix: 'INSTA' },
  'BookMyForex':   { success_rate: 0.95, processing_ms: 700,  ref_prefix: 'BMF'   },
};

const mockProviderExecute = async (provider, transfer) => {
  const cfg = PROVIDER_CONFIGS[provider] || { success_rate: 0.92, processing_ms: 1000, ref_prefix: 'TXN' };
  await new Promise(r => setTimeout(r, cfg.processing_ms));
  if (Math.random() > cfg.success_rate)
    return { success: false, error_code: 'PROVIDER_DECLINED', message: `${provider} declined the transfer. Please retry.` };
  const ref = `${cfg.ref_prefix}${Date.now()}${Math.floor(Math.random() * 9999).toString().padStart(4, '0')}`;
  return { success: true, provider_ref: ref, completed_at: new Date().toISOString() };
};

// ─── Ensure tables ────────────────────────────────────────────────────────────
let _ready = false;
const ensureTables = async () => {
  if (_ready) return;

  await db.query(`
    CREATE TABLE IF NOT EXISTS international_beneficiaries (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      nickname        VARCHAR(100) NOT NULL,
      full_name       VARCHAR(200) NOT NULL,
      country         VARCHAR(100) NOT NULL,
      currency        VARCHAR(10)  NOT NULL DEFAULT 'USD',
      bank_name       VARCHAR(200) NOT NULL,
      account_number  VARCHAR(100) DEFAULT NULL,
      iban            VARCHAR(50)  DEFAULT NULL,
      swift_bic       VARCHAR(20)  NOT NULL,
      bank_address    TEXT DEFAULT NULL,
      routing_number  VARCHAR(30)  DEFAULT NULL,
      is_verified     TINYINT(1)   NOT NULL DEFAULT 1,
      is_active       TINYINT(1)   NOT NULL DEFAULT 1,
      created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ib_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS remittance_transactions (
      id                  INT AUTO_INCREMENT PRIMARY KEY,
      user_id             INT NOT NULL,
      beneficiary_id      INT DEFAULT NULL,
      provider            VARCHAR(100) NOT NULL,
      amount_inr          DECIMAL(15,2) NOT NULL,
      amount_foreign      DECIMAL(15,6) NOT NULL,
      currency_to         VARCHAR(10)   NOT NULL,
      exchange_rate       DECIMAL(12,6) NOT NULL,
      fees_inr            DECIMAL(10,2) NOT NULL DEFAULT 0,
      total_deducted_inr  DECIMAL(15,2) NOT NULL,
      purpose_code        VARCHAR(10)   NOT NULL,
      purpose_description VARCHAR(200)  DEFAULT NULL,
      receiver_name       VARCHAR(200)  NOT NULL,
      receiver_bank       VARCHAR(200)  NOT NULL,
      receiver_swift      VARCHAR(20)   NOT NULL,
      receiver_account    VARCHAR(100)  DEFAULT NULL,
      receiver_iban       VARCHAR(50)   DEFAULT NULL,
      status              ENUM('initiated','compliance_check','processing','completed','failed','cancelled') NOT NULL DEFAULT 'initiated',
      provider_ref        VARCHAR(100)  DEFAULT NULL,
      failure_reason      VARCHAR(300)  DEFAULT NULL,
      retry_count         INT NOT NULL DEFAULT 0,
      lrs_year            VARCHAR(10)   DEFAULT NULL,
      initiated_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      completed_at        TIMESTAMP NULL DEFAULT NULL,
      INDEX idx_rt_user   (user_id),
      INDEX idx_rt_status (status),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS exchange_rates (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      currency_from VARCHAR(10) NOT NULL,
      currency_to   VARCHAR(10) NOT NULL,
      rate          DECIMAL(12,6) NOT NULL,
      source        VARCHAR(50) DEFAULT 'exchangerate-api',
      fetched_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_pair (currency_from, currency_to),
      INDEX idx_er_pair (currency_from, currency_to)
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS rate_history (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      currency_from VARCHAR(10) NOT NULL,
      currency_to   VARCHAR(10) NOT NULL,
      rate          DECIMAL(12,6) NOT NULL,
      source        VARCHAR(50) DEFAULT 'exchangerate-api',
      recorded_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_rh_pair_time (currency_from, currency_to, recorded_at)
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS kyc_profiles (
      id                  INT AUTO_INCREMENT PRIMARY KEY,
      user_id             INT NOT NULL UNIQUE,
      full_name           VARCHAR(200) NOT NULL,
      pan_number          VARCHAR(20)  DEFAULT NULL,
      aadhaar_last4       VARCHAR(4)   DEFAULT NULL,
      passport_number     VARCHAR(30)  DEFAULT NULL,
      date_of_birth       DATE         DEFAULT NULL,
      address             TEXT         DEFAULT NULL,
      kyc_status          ENUM('pending','submitted','verified','rejected') NOT NULL DEFAULT 'pending',
      verification_note   TEXT DEFAULT NULL,
      pan_doc_path        VARCHAR(500) DEFAULT NULL,
      passport_doc_path   VARCHAR(500) DEFAULT NULL,
      address_doc_path    VARCHAR(500) DEFAULT NULL,
      submitted_at        TIMESTAMP NULL DEFAULT NULL,
      verified_at         TIMESTAMP NULL DEFAULT NULL,
      created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS compliance_checks (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      transfer_id     INT DEFAULT NULL,
      check_type      ENUM('kyc','lrs_limit','purpose_code','sanctions','all') NOT NULL,
      status          ENUM('passed','failed','pending') NOT NULL DEFAULT 'pending',
      details         JSON DEFAULT NULL,
      checked_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cc_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS user_lrs_limits (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      financial_year  VARCHAR(10) NOT NULL,
      used_usd        DECIMAL(15,2) NOT NULL DEFAULT 0,
      limit_usd       DECIMAL(15,2) NOT NULL DEFAULT 250000,
      last_updated    TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_fy (user_id, financial_year),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  // Ensure remittance_service_rates exists (used by initiateTransfer)
  await db.query(`
    CREATE TABLE IF NOT EXISTS remittance_service_rates (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      service_name    VARCHAR(100) NOT NULL,
      currency_from   VARCHAR(10)  NOT NULL DEFAULT 'INR',
      currency_to     VARCHAR(10)  NOT NULL DEFAULT 'USD',
      exchange_rate   DECIMAL(12,6) NOT NULL,
      mid_market_rate DECIMAL(12,6) NOT NULL,
      fee_percent     DECIMAL(5,4)  NOT NULL DEFAULT 0,
      flat_fee        DECIMAL(10,2) NOT NULL DEFAULT 0,
      last_updated    TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_service_pair (service_name, currency_from, currency_to),
      INDEX idx_currency_pair (currency_from, currency_to)
    )
  `).catch(() => {});

  // Seed default rates if empty
  const [cnt] = await db.query('SELECT COUNT(*) AS c FROM remittance_service_rates').catch(() => [[{ c: 1 }]]);
  if (parseInt(cnt[0]?.c || 0) === 0) {
    await db.query(`
      INSERT IGNORE INTO remittance_service_rates
        (service_name, currency_from, currency_to, exchange_rate, mid_market_rate, fee_percent, flat_fee)
      VALUES
        ('Wise',          'INR','USD', 83.08, 83.50, 0.0065, 149.00),
        ('Remitly',       'INR','USD', 82.67, 83.50, 0.0100, 199.00),
        ('Western Union', 'INR','USD', 81.44, 83.50, 0.0200, 349.00),
        ('PayPal',        'INR','USD', 80.58, 83.50, 0.0350, 399.00),
        ('Bank SWIFT',    'INR','USD', 80.16, 83.50, 0.0400, 499.00),
        ('Instarem',      'INR','USD', 82.99, 83.50, 0.0075, 175.00),
        ('BookMyForex',   'INR','USD', 83.15, 83.50, 0.0050, 199.00)
    `).catch(() => {});
  }

  _ready = true;
};

// ─── Get current financial year ───────────────────────────────────────────────
const getCurrentFY = () => {
  const now = new Date();
  const year = now.getFullYear();
  return now.getMonth() >= 3 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
};

// ─── Fetch and cache live exchange rate ───────────────────────────────────────
const getLiveRate = async (from, to) => {
  // Try DB cache first (< 30 min old)
  const [cached] = await db.query(
    `SELECT rate FROM exchange_rates WHERE currency_from=? AND currency_to=? AND fetched_at > DATE_SUB(NOW(), INTERVAL 30 MINUTE)`,
    [from, to]
  );
  if (cached.length) return parseFloat(cached[0].rate);

  // Fetch live
  let rate = null;
  try {
    const r = await axios.get(`https://api.exchangerate-api.com/v4/latest/${from}`, { timeout: 4000 });
    rate = r.data.rates[to] || null;
  } catch (_) {}

  if (rate) {
    // Upsert cache
    await db.query(
      `INSERT INTO exchange_rates (currency_from, currency_to, rate) VALUES (?,?,?) ON DUPLICATE KEY UPDATE rate=VALUES(rate), fetched_at=NOW()`,
      [from, to, rate]
    );
    // Store history
    await db.query('INSERT INTO rate_history (currency_from, currency_to, rate) VALUES (?,?,?)', [from, to, rate]).catch(() => {});
  }

  return rate;
};

// ─── Run compliance checks ────────────────────────────────────────────────────
const runComplianceCheck = async (userId, amountInr, currencyTo, purposeCode, transferId = null) => {
  await ensureTables();
  const results = { kyc: null, lrs: null, purpose: null, overall: 'passed', failures: [] };

  // 1. KYC check
  const [kyc] = await db.query('SELECT kyc_status FROM kyc_profiles WHERE user_id=?', [userId]);
  results.kyc = kyc[0]?.kyc_status || 'not_submitted';
  if (!kyc.length || kyc[0].kyc_status !== 'verified') {
    results.failures.push('KYC not verified. Submit PAN and passport to proceed.');
    results.overall = 'failed';
  }

  // 2. Purpose code check
  results.purpose = PURPOSE_CODES[purposeCode] ? 'valid' : 'invalid';
  if (!PURPOSE_CODES[purposeCode]) {
    results.failures.push(`Invalid purpose code: ${purposeCode}. Use a valid RBI A2 purpose code.`);
    results.overall = 'failed';
  }

  // 3. LRS limit check (convert INR to USD for comparison)
  const usdRate = await getLiveRate('INR', 'USD').catch(() => 0.012);
  const amountUsd = usdRate ? amountInr * usdRate : amountInr / 83;
  const fy = getCurrentFY();

  const [lrs] = await db.query(
    'SELECT used_usd, limit_usd FROM user_lrs_limits WHERE user_id=? AND financial_year=?',
    [userId, fy]
  );
  const usedUsd  = parseFloat(lrs[0]?.used_usd  || 0);
  const limitUsd = parseFloat(lrs[0]?.limit_usd || LRS_LIMIT_USD);
  const remaining = limitUsd - usedUsd;

  results.lrs = { used_usd: usedUsd, limit_usd: limitUsd, remaining_usd: remaining, this_transfer_usd: parseFloat(amountUsd.toFixed(2)), financial_year: fy };

  if (amountUsd > remaining) {
    results.failures.push(`LRS limit exceeded. Used: USD ${usedUsd.toFixed(0)}, Limit: USD ${limitUsd.toFixed(0)}, Remaining: USD ${remaining.toFixed(0)}, This transfer: USD ${amountUsd.toFixed(0)}.`);
    results.overall = 'failed';
  }

  // Log compliance check
  await db.query(
    'INSERT INTO compliance_checks (user_id, transfer_id, check_type, status, details) VALUES (?,?,?,?,?)',
    [userId, transferId, 'all', results.overall, JSON.stringify(results)]
  ).catch(() => {});

  return results;
};

// ─── Execute remittance ───────────────────────────────────────────────────────
const executeRemittance = async (transferId, userId) => {
  const [rows] = await db.query('SELECT * FROM remittance_transactions WHERE id=? AND user_id=?', [transferId, userId]);
  if (!rows.length) throw new Error('Transfer not found.');
  const t = rows[0];
  if (t.status !== 'initiated') throw new Error(`Transfer already ${t.status}.`);

  // Compliance check
  await db.query("UPDATE remittance_transactions SET status='compliance_check' WHERE id=?", [transferId]);
  const compliance = await runComplianceCheck(userId, t.amount_inr, t.currency_to, t.purpose_code, transferId);

  if (compliance.overall === 'failed') {
    await db.query(
      "UPDATE remittance_transactions SET status='failed', failure_reason=? WHERE id=?",
      [compliance.failures.join(' | '), transferId]
    );
    return { success: false, compliance_failed: true, failures: compliance.failures };
  }

  // Execute with provider
  await db.query("UPDATE remittance_transactions SET status='processing' WHERE id=?", [transferId]);
  let result = await mockProviderExecute(t.provider, t);

  if (!result.success && t.retry_count < 2) {
    await new Promise(r => setTimeout(r, 1000));
    result = await mockProviderExecute(t.provider, t);
    await db.query('UPDATE remittance_transactions SET retry_count=retry_count+1 WHERE id=?', [transferId]);
  }

  if (result.success) {
    await db.query(
      "UPDATE remittance_transactions SET status='completed', provider_ref=?, completed_at=NOW() WHERE id=?",
      [result.provider_ref, transferId]
    );
    // Update LRS usage
    const usdRate = await getLiveRate('INR', 'USD').catch(() => 0.012);
    const amountUsd = t.amount_inr * (usdRate || 0.012);
    const fy = getCurrentFY();
    await db.query(
      `INSERT INTO user_lrs_limits (user_id, financial_year, used_usd) VALUES (?,?,?)
       ON DUPLICATE KEY UPDATE used_usd=used_usd+VALUES(used_usd), last_updated=NOW()`,
      [userId, fy, amountUsd]
    ).catch(() => {});
    // Log to remittance_history with full FX transparency
    const midRate    = await getLiveRate('INR', 'USD').catch(() => null) || parseFloat(t.exchange_rate);
    const hiddenMarkupINR = parseFloat(((midRate - parseFloat(t.exchange_rate)) / midRate * parseFloat(t.amount_inr)).toFixed(2));
    const totalCost  = parseFloat(t.fees_inr) + (hiddenMarkupINR > 0 ? hiddenMarkupINR : 0);
    await db.query(
      `INSERT INTO remittance_history (user_id, transfer_date, amount_sent, currency_from, currency_to, amount_received, exchange_rate, mid_market_rate, service_used, fees_charged, hidden_markup, total_cost, receiver_name, receiver_bank, transfer_type)
       VALUES (?,NOW(),?,'INR',?,?,?,?,?,?,?,?,?,?,'international')`,
      [userId, t.amount_inr, t.currency_to, t.amount_foreign, t.exchange_rate, midRate, t.provider, t.fees_inr, hiddenMarkupINR, totalCost, t.receiver_name, t.receiver_bank]
    ).catch(() => {});
  } else {
    await db.query(
      "UPDATE remittance_transactions SET status='failed', failure_reason=? WHERE id=?",
      [result.message, transferId]
    );
  }

  return result;
};

module.exports = { ensureTables, getLiveRate, runComplianceCheck, executeRemittance, PURPOSE_CODES, LRS_LIMIT_USD, getCurrentFY };
