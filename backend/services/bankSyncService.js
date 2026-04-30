'use strict';
/**
 * Artha Sarvyan — Bank Account Aggregator Service (Mock)
 *
 * Simulates India's Account Aggregator (AA) framework.
 * In production: integrate with Finvu / OneMoney / Setu AA APIs.
 *
 * Each linked account gets periodic transaction sync.
 * Transactions are staged in upi_sync_staging for review,
 * or auto-approved if confidence is high.
 */

const db = require('../config/db');
const { decodeTransaction } = require('../utils/transactionService');
const { buildFingerprint }  = require('./upiSyncService');

// ─── Mock transaction data per bank ──────────────────────────────────────────
const generateMockTransactions = (bankName, accountId, days = 30) => {
  const txns = [];
  const now  = new Date();

  const MOCK_TEMPLATES = [
    { desc: 'SWGY/ORDER/8823',          amount: 450,   type: 'debit',  method: 'upi'         },
    { desc: 'SALARY/ACME CORP',         amount: 75000, type: 'credit', method: 'netbanking'  },
    { desc: 'NETFLIX/SUBSCRIPTION',     amount: 649,   type: 'debit',  method: 'auto_debit'  },
    { desc: 'UBER/TRIP/9921',           amount: 280,   type: 'debit',  method: 'upi'         },
    { desc: 'AMAZON/ORDER/B09XYZ',      amount: 1299,  type: 'debit',  method: 'credit_card' },
    { desc: 'HDFC/EMI/HOMELOAN',        amount: 15000, type: 'debit',  method: 'auto_debit'  },
    { desc: 'ELECTRICITY/BESCOM',       amount: 2200,  type: 'debit',  method: 'upi'         },
    { desc: 'ZOMATO/ORDER/7712',        amount: 380,   type: 'debit',  method: 'upi'         },
    { desc: 'GROWW/MF/SIP',            amount: 5000,  type: 'debit',  method: 'auto_debit'  },
    { desc: 'AIRTEL/RECHARGE',          amount: 599,   type: 'debit',  method: 'upi'         },
    { desc: 'TRANSFER/PHONEPE/RAHUL',   amount: 2000,  type: 'debit',  method: 'upi'         },
    { desc: 'FREELANCE/PAYMENT/CLIENT', amount: 25000, type: 'credit', method: 'netbanking'  },
  ];

  // Spread transactions across the last N days
  MOCK_TEMPLATES.forEach((t, i) => {
    const d = new Date(now);
    d.setDate(now.getDate() - Math.floor(Math.random() * days));
    const upiRef = `AA${Date.now()}${i}${Math.floor(Math.random() * 9999)}`;
    txns.push({
      ...t,
      transaction_date:        d.toISOString(),
      transaction_id_external: upiRef,
      bank_name:               bankName,
      account_id:              accountId,
    });
  });

  return txns;
};

// ─── Ensure tables ────────────────────────────────────────────────────────────
let _ready = false;
const ensureTables = async () => {
  if (_ready) return;

  await db.query(`
    CREATE TABLE IF NOT EXISTS linked_bank_accounts (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      bank_name       VARCHAR(100) NOT NULL,
      account_number  VARCHAR(300) NOT NULL,
      account_type    ENUM('savings','current','salary') DEFAULT 'savings',
      ifsc_code       VARCHAR(20)  DEFAULT NULL,
      aa_consent_id   VARCHAR(100) DEFAULT NULL,
      is_active       TINYINT(1)   NOT NULL DEFAULT 1,
      last_synced     TIMESTAMP NULL DEFAULT NULL,
      sync_frequency  ENUM('realtime','hourly','daily') DEFAULT 'daily',
      created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_lba_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS upi_accounts (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      user_id     INT NOT NULL,
      upi_id      VARCHAR(100) NOT NULL,
      app_name    ENUM('phonepe','gpay','paytm','bhim','other') DEFAULT 'other',
      is_active   TINYINT(1)   NOT NULL DEFAULT 1,
      last_synced TIMESTAMP NULL DEFAULT NULL,
      created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_upi (user_id, upi_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  _ready = true;
};

// ─── Sync transactions for a linked account ───────────────────────────────────
const syncAccount = async (userId, accountId, bankName, autoApproveThreshold = 80) => {
  const mockTxns = generateMockTransactions(bankName, accountId);
  let staged = 0, duplicates = 0, autoApproved = 0;

  for (const txn of mockTxns) {
    const { decoded, category, needs_review } = decodeTransaction(txn.desc);
    const confidence = needs_review ? 40 : 90;
    const fingerprint = buildFingerprint({
      transaction_id_external: txn.transaction_id_external,
      amount: txn.amount,
      transaction_date: txn.transaction_date,
      raw_description: txn.desc,
    });

    // Duplicate check in staging
    const [existStage] = await db.query(
      'SELECT id FROM upi_sync_staging WHERE user_id=? AND fingerprint=?',
      [userId, fingerprint]
    );
    // Duplicate check in main transactions
    const [existMain] = await db.query(
      'SELECT id FROM transactions WHERE user_id=? AND transaction_id_external=?',
      [userId, txn.transaction_id_external]
    );

    if (existStage.length || existMain.length) { duplicates++; continue; }

    // Auto-approve high-confidence transactions
    if (confidence >= autoApproveThreshold && !needs_review) {
      await db.query(
        `INSERT INTO transactions (user_id, transaction_date, amount, type, raw_description, decoded_description, category, payment_method, transaction_id_external, status, needs_review)
         VALUES (?,?,?,?,?,?,?,?,?,'success',0)`,
        [userId, txn.transaction_date, txn.amount, txn.type, txn.desc, decoded, category, txn.method, txn.transaction_id_external]
      ).catch(() => {});
      autoApproved++;
    } else {
      // Stage for manual review
      await db.query(
        `INSERT IGNORE INTO upi_sync_staging (user_id, amount, type, raw_description, decoded_description, category, payment_method, transaction_id_external, transaction_date, fingerprint, source, needs_review, status)
         VALUES (?,?,?,?,?,?,?,?,?,?,'bank_sync',?,?)`,
        [userId, txn.amount, txn.type, txn.desc, decoded, category, txn.method, txn.transaction_id_external, txn.transaction_date, fingerprint, needs_review ? 1 : 0, 'pending']
      ).catch(() => {});
      staged++;
    }
  }

  await db.query('UPDATE linked_bank_accounts SET last_synced=NOW() WHERE user_id=? AND id=?', [userId, accountId]).catch(() => {});
  return { staged, duplicates, auto_approved: autoApproved };
};

module.exports = { ensureTables, syncAccount, generateMockTransactions };
