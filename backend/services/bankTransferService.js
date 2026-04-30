'use strict';
/**
 * Artha Sarvyan — Bank Transfer Service (Mock IMPS/NEFT/UPI/RTGS)
 * In production: replace mockExecuteTransfer() with real bank API calls.
 */

const db = require('../config/db');

const TRANSFER_MODES = {
  IMPS: { min: 1,      max: 200000,    fee: 5,   gst_rate: 0.18, instant: true,  available: '24x7'              },
  NEFT: { min: 1,      max: 10000000,  fee: 2.5, gst_rate: 0.18, instant: false, available: 'Mon-Sat 8am-7pm'   },
  UPI:  { min: 1,      max: 100000,    fee: 0,   gst_rate: 0,    instant: true,  available: '24x7'              },
  RTGS: { min: 200000, max: 100000000, fee: 25,  gst_rate: 0.18, instant: true,  available: 'Mon-Sat 8am-4:30pm'},
};

let _ready = false;
const ensureTables = async () => {
  if (_ready) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS beneficiaries (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      user_id        INT NOT NULL,
      nickname       VARCHAR(100) NOT NULL,
      account_name   VARCHAR(150) NOT NULL,
      account_number VARCHAR(300) NOT NULL,
      ifsc_code      VARCHAR(20)  NOT NULL,
      bank_name      VARCHAR(100) DEFAULT NULL,
      upi_id         VARCHAR(100) DEFAULT NULL,
      is_verified    TINYINT(1)   NOT NULL DEFAULT 1,
      is_active      TINYINT(1)   NOT NULL DEFAULT 1,
      created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ben_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  await db.query(`
    CREATE TABLE IF NOT EXISTS fund_transfers (
      id                INT AUTO_INCREMENT PRIMARY KEY,
      user_id           INT NOT NULL,
      beneficiary_id    INT DEFAULT NULL,
      from_account_id   INT DEFAULT NULL,
      transfer_mode     ENUM('IMPS','NEFT','UPI','RTGS') NOT NULL DEFAULT 'IMPS',
      amount            DECIMAL(15,2) NOT NULL,
      fee               DECIMAL(10,2) NOT NULL DEFAULT 0,
      gst               DECIMAL(10,2) NOT NULL DEFAULT 0,
      total_deducted    DECIMAL(15,2) NOT NULL,
      to_account_name   VARCHAR(150) NOT NULL,
      to_account_number VARCHAR(50)  NOT NULL,
      to_ifsc           VARCHAR(20)  NOT NULL,
      to_upi_id         VARCHAR(100) DEFAULT NULL,
      remarks           VARCHAR(300) DEFAULT NULL,
      status            ENUM('initiated','processing','success','failed','reversed') NOT NULL DEFAULT 'initiated',
      utr_number        VARCHAR(100) DEFAULT NULL,
      bank_ref          VARCHAR(100) DEFAULT NULL,
      failure_reason    VARCHAR(300) DEFAULT NULL,
      retry_count       INT NOT NULL DEFAULT 0,
      initiated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      processed_at      TIMESTAMP NULL DEFAULT NULL,
      INDEX idx_ft_user   (user_id),
      INDEX idx_ft_status (status),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  _ready = true;
};

const mockExecuteTransfer = async (transfer, attempt = 1) => {
  await new Promise(r => setTimeout(r, 100 + Math.random() * 200));
  if (Math.random() < 0.05 && attempt === 1)
    return { success: false, error_code: 'BANK_TIMEOUT', message: 'Bank gateway timeout. Retrying.' };
  const utr = `ARTHASARVYAN${Date.now()}${Math.floor(Math.random() * 10000).toString().padStart(4, '0')}`;
  return { success: true, utr_number: utr, bank_ref: `BNK${Date.now()}`, processed_at: new Date().toISOString() };
};

const executeTransfer = async (transferId, userId) => {
  const [rows] = await db.query('SELECT * FROM fund_transfers WHERE id=? AND user_id=?', [transferId, userId]);
  if (!rows.length) throw new Error('Transfer not found.');
  const transfer = rows[0];
  if (transfer.status !== 'initiated') throw new Error(`Transfer already ${transfer.status}.`);

  await db.query("UPDATE fund_transfers SET status='processing' WHERE id=?", [transferId]);

  let result = await mockExecuteTransfer(transfer, 1);
  if (!result.success) {
    await new Promise(r => setTimeout(r, 500));
    result = await mockExecuteTransfer(transfer, 2);
    await db.query('UPDATE fund_transfers SET retry_count=retry_count+1 WHERE id=?', [transferId]);
  }

  if (result.success) {
    await db.query(
      "UPDATE fund_transfers SET status='success', utr_number=?, bank_ref=?, processed_at=NOW() WHERE id=?",
      [result.utr_number, result.bank_ref, transferId]
    );
    await db.query(
      `INSERT INTO transactions (user_id, transaction_date, amount, type, decoded_description, category, payment_method, transaction_id_external, status)
       VALUES (?,NOW(),?,'debit',?,?,?,?,'success')`,
      [userId, transfer.total_deducted,
       `Fund Transfer to ${transfer.to_account_name} via ${transfer.transfer_mode}`,
       'transfer', transfer.transfer_mode.toLowerCase(), result.utr_number]
    ).catch(() => {});
  } else {
    await db.query(
      "UPDATE fund_transfers SET status='failed', failure_reason=? WHERE id=?",
      [result.message, transferId]
    );
  }
  return result;
};

module.exports = { ensureTables, executeTransfer, TRANSFER_MODES };
