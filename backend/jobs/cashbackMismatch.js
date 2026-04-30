'use strict';
/**
 * Cashback Mismatch Job
 * Runs daily at 09:30 — flags overdue pending cashback records
 * and ensures the required tables exist.
 */
const db  = require('../config/db');
const log = require('./logger');

const ensureTables = async () => {
  await db.query(`
    CREATE TABLE IF NOT EXISTS cashback_offers (
      id                    INT AUTO_INCREMENT PRIMARY KEY,
      offer_title           VARCHAR(200) NOT NULL,
      cashback_percent      DECIMAL(5,2) NOT NULL DEFAULT 0,
      max_cashback          DECIMAL(10,2) DEFAULT NULL,
      min_transaction       DECIMAL(10,2) DEFAULT NULL,
      applicable_merchants  TEXT DEFAULT NULL,
      conditions            JSON DEFAULT NULL,
      plain_english_summary TEXT DEFAULT NULL,
      valid_from            DATE NOT NULL,
      valid_until           DATE NOT NULL,
      is_active             TINYINT(1) NOT NULL DEFAULT 1,
      created_at            TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS user_cashback_tracking (
      id                INT AUTO_INCREMENT PRIMARY KEY,
      user_id           INT NOT NULL,
      offer_id          INT NOT NULL,
      transaction_id    INT NOT NULL,
      expected_cashback DECIMAL(10,2) NOT NULL,
      actual_cashback   DECIMAL(10,2) DEFAULT NULL,
      expected_by       DATE DEFAULT NULL,
      status            ENUM('pending','received','underpaid','not_received') NOT NULL DEFAULT 'pending',
      notified          TINYINT(1) NOT NULL DEFAULT 0,
      created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_uct_user   (user_id),
      INDEX idx_uct_txn    (transaction_id),
      INDEX idx_uct_status (status)
    )
  `).catch(() => {});
};

exports.run = async () => {
  await ensureTables();

  // Find pending records past their expected_by date
  const [overdue] = await db.query(`
    SELECT uct.id, uct.user_id, uct.transaction_id, uct.expected_cashback, uct.expected_by,
           o.offer_title
    FROM user_cashback_tracking uct
    LEFT JOIN cashback_offers o ON o.id = uct.offer_id
    WHERE uct.status = 'pending'
      AND uct.expected_by IS NOT NULL
      AND uct.expected_by < CURDATE()
      AND uct.notified = 0
  `).catch(() => [[]]);

  if (!overdue.length) {
    log.info('CashbackMismatch', 'No overdue cashback records found.');
    return;
  }

  for (const row of overdue) {
    // Create a notification for the user
    await db.query(
      `INSERT INTO notifications (user_id, title, message, type, priority)
       VALUES (?, ?, ?, 'cashback', 'high')`,
      [
        row.user_id,
        '⚠️ Cashback Not Received',
        `Your cashback of ₹${parseFloat(row.expected_cashback).toLocaleString('en-IN')} for "${row.offer_title || 'offer'}" (Txn #${row.transaction_id}) was expected by ${row.expected_by} but hasn't been credited. Please check with your bank.`,
      ]
    ).catch(() => {});

    // Mark as notified so we don't spam
    await db.query(
      'UPDATE user_cashback_tracking SET notified=1 WHERE id=?',
      [row.id]
    ).catch(() => {});
  }

  log.info('CashbackMismatch', `Flagged ${overdue.length} overdue cashback record(s).`);
};
