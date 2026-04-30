'use strict';
/**
 * FINLIFE — NSDL/CDSL Demat Service (Mock)
 * In production: integrate with NSDL/CDSL via registered DP.
 */

const db = require('../config/db');

const MOCK_HOLDINGS = {
  'IN300476': [
    { isin: 'INE009A01021', symbol: 'INFOSYS',   company: 'Infosys Ltd',         qty: 50,  avg_price: 1450, current_price: 1680, exchange: 'NSE' },
    { isin: 'INE040A01034', symbol: 'HDFCBANK',  company: 'HDFC Bank Ltd',       qty: 100, avg_price: 1520, current_price: 1610, exchange: 'NSE' },
    { isin: 'INE467B01029', symbol: 'TATAMOTORS',company: 'Tata Motors Ltd',     qty: 200, avg_price: 480,  current_price: 920,  exchange: 'NSE' },
  ],
  'IN302269': [
    { isin: 'INE002A01018', symbol: 'RELIANCE',  company: 'Reliance Industries', qty: 30,  avg_price: 2400, current_price: 2890, exchange: 'NSE' },
    { isin: 'INE062A01020', symbol: 'WIPRO',     company: 'Wipro Ltd',           qty: 75,  avg_price: 380,  current_price: 460,  exchange: 'NSE' },
  ],
};

let _ready = false;
const ensureTables = async () => {
  if (_ready) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS demat_accounts (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      user_id     INT NOT NULL,
      dp_id       VARCHAR(20)  NOT NULL,
      client_id   VARCHAR(20)  NOT NULL,
      depository  ENUM('NSDL','CDSL') NOT NULL,
      dp_name     VARCHAR(150) DEFAULT NULL,
      is_primary  TINYINT(1)   NOT NULL DEFAULT 0,
      is_verified TINYINT(1)   NOT NULL DEFAULT 1,
      linked_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_demat (user_id, dp_id, client_id),
      INDEX idx_da_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  await db.query(`
    CREATE TABLE IF NOT EXISTS demat_holdings (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      demat_account_id INT NOT NULL,
      user_id          INT NOT NULL,
      isin             VARCHAR(20)  NOT NULL,
      symbol           VARCHAR(20)  NOT NULL,
      company_name     VARCHAR(200) NOT NULL,
      quantity         INT NOT NULL DEFAULT 0,
      avg_price        DECIMAL(12,2) DEFAULT NULL,
      current_price    DECIMAL(12,2) DEFAULT NULL,
      exchange         VARCHAR(10)  DEFAULT 'NSE',
      last_synced      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_dh_account (demat_account_id),
      FOREIGN KEY (demat_account_id) REFERENCES demat_accounts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id)          REFERENCES users(id)           ON DELETE CASCADE
    )
  `).catch(() => {});
  await db.query(`
    CREATE TABLE IF NOT EXISTS demat_transfers (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      from_demat_id   INT NOT NULL,
      to_dp_id        VARCHAR(20)  NOT NULL,
      to_client_id    VARCHAR(20)  NOT NULL,
      to_account_name VARCHAR(150) NOT NULL,
      isin            VARCHAR(20)  NOT NULL,
      symbol          VARCHAR(20)  NOT NULL,
      quantity        INT NOT NULL,
      transfer_reason ENUM('gift','sale','nomination','off_market','other') NOT NULL DEFAULT 'off_market',
      status          ENUM('initiated','submitted','processing','completed','rejected','cancelled') NOT NULL DEFAULT 'initiated',
      dis_number      VARCHAR(50)  DEFAULT NULL,
      depository_ref  VARCHAR(100) DEFAULT NULL,
      rejection_reason VARCHAR(300) DEFAULT NULL,
      initiated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      completed_at    TIMESTAMP NULL DEFAULT NULL,
      INDEX idx_dt_user   (user_id),
      INDEX idx_dt_status (status),
      FOREIGN KEY (user_id)       REFERENCES users(id)          ON DELETE CASCADE,
      FOREIGN KEY (from_demat_id) REFERENCES demat_accounts(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  _ready = true;
};

const syncHoldings = async (dematAccountId, userId) => {
  const [accounts] = await db.query('SELECT * FROM demat_accounts WHERE id=? AND user_id=?', [dematAccountId, userId]);
  if (!accounts.length) throw new Error('Demat account not found.');
  const mockHoldings = MOCK_HOLDINGS[accounts[0].dp_id] || [];
  await db.query('DELETE FROM demat_holdings WHERE demat_account_id=?', [dematAccountId]);
  if (mockHoldings.length > 0) {
    const rows = mockHoldings.map(h => [dematAccountId, userId, h.isin, h.symbol, h.company, h.qty, h.avg_price, h.current_price, h.exchange]);
    await db.query(
      'INSERT INTO demat_holdings (demat_account_id, user_id, isin, symbol, company_name, quantity, avg_price, current_price, exchange) VALUES ?',
      [rows]
    );
  }
  return mockHoldings.length;
};

module.exports = { ensureTables, syncHoldings, MOCK_HOLDINGS };
