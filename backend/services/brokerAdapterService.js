'use strict';
/**
 * FINLIFE — Broker Adapter Service
 *
 * Adapter pattern for multi-broker integration.
 * Each broker implements the same interface:
 *   { getHoldings(accountId), getQuote(symbol), getPortfolio(accountId) }
 *
 * In production: replace mock responses with real API calls:
 *   Zerodha: https://kite.zerodha.com/connect/login
 *   Groww:   https://groww.in/open-account
 *   Upstox:  https://upstox.com/developer/api-documentation
 */

const db    = require('../config/db');
const axios = require('axios');

// ─── Mock price data (realistic NSE prices) ───────────────────────────────────
const MOCK_PRICES = {
  'RELIANCE':   { price: 2891.50, change: 12.30,  change_pct: 0.43,  exchange: 'NSE' },
  'TCS':        { price: 3456.20, change: -23.10, change_pct: -0.66, exchange: 'NSE' },
  'HDFCBANK':   { price: 1612.80, change: 8.50,   change_pct: 0.53,  exchange: 'NSE' },
  'INFOSYS':    { price: 1683.40, change: -15.60, change_pct: -0.92, exchange: 'NSE' },
  'ICICIBANK':  { price: 1089.70, change: 5.20,   change_pct: 0.48,  exchange: 'NSE' },
  'WIPRO':      { price: 462.30,  change: 3.10,   change_pct: 0.67,  exchange: 'NSE' },
  'TATAMOTORS': { price: 924.60,  change: 18.90,  change_pct: 2.09,  exchange: 'NSE' },
  'SBIN':       { price: 812.40,  change: -4.30,  change_pct: -0.53, exchange: 'NSE' },
  'BAJFINANCE': { price: 6823.10, change: 45.60,  change_pct: 0.67,  exchange: 'NSE' },
  'AXISBANK':   { price: 1098.20, change: 7.80,   change_pct: 0.72,  exchange: 'NSE' },
  'NIFTY50':    { price: 22450.0, change: 120.5,  change_pct: 0.54,  exchange: 'NSE' },
  'SENSEX':     { price: 73800.0, change: 380.2,  change_pct: 0.52,  exchange: 'BSE' },
};

// ─── Mock holdings per broker account ────────────────────────────────────────
const MOCK_HOLDINGS = {
  zerodha: [
    { symbol: 'RELIANCE',   name: 'Reliance Industries', qty: 10, avg_price: 2400, exchange: 'NSE', investment_type: 'stock' },
    { symbol: 'TCS',        name: 'Tata Consultancy Services', qty: 5, avg_price: 3200, exchange: 'NSE', investment_type: 'stock' },
    { symbol: 'HDFCBANK',   name: 'HDFC Bank Ltd', qty: 20, avg_price: 1520, exchange: 'NSE', investment_type: 'stock' },
  ],
  groww: [
    { symbol: 'INFOSYS',    name: 'Infosys Ltd', qty: 15, avg_price: 1450, exchange: 'NSE', investment_type: 'stock' },
    { symbol: 'WIPRO',      name: 'Wipro Ltd', qty: 30, avg_price: 380, exchange: 'NSE', investment_type: 'stock' },
    { symbol: 'TATAMOTORS', name: 'Tata Motors Ltd', qty: 25, avg_price: 480, exchange: 'NSE', investment_type: 'stock' },
  ],
  upstox: [
    { symbol: 'ICICIBANK',  name: 'ICICI Bank Ltd', qty: 12, avg_price: 950, exchange: 'NSE', investment_type: 'stock' },
    { symbol: 'SBIN',       name: 'State Bank of India', qty: 40, avg_price: 650, exchange: 'NSE', investment_type: 'stock' },
    { symbol: 'BAJFINANCE', name: 'Bajaj Finance Ltd', qty: 3, avg_price: 6200, exchange: 'NSE', investment_type: 'stock' },
  ],
};

// ─── Broker adapters ──────────────────────────────────────────────────────────
const ADAPTERS = {
  zerodha: {
    name: 'Zerodha',
    getHoldings: async (accountId) => MOCK_HOLDINGS.zerodha,
    getQuote:    async (symbol)    => MOCK_PRICES[symbol.toUpperCase()] || null,
  },
  groww: {
    name: 'Groww',
    getHoldings: async (accountId) => MOCK_HOLDINGS.groww,
    getQuote:    async (symbol)    => MOCK_PRICES[symbol.toUpperCase()] || null,
  },
  upstox: {
    name: 'Upstox',
    getHoldings: async (accountId) => MOCK_HOLDINGS.upstox,
    getQuote:    async (symbol)    => MOCK_PRICES[symbol.toUpperCase()] || null,
  },
};

// ─── Get live price (try real API, fallback to mock) ─────────────────────────
const getLivePrice = async (symbol) => {
  // Try Yahoo Finance (free, no key needed)
  try {
    const r = await axios.get(
      `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}.NS`,
      { timeout: 3000, headers: { 'User-Agent': 'Mozilla/5.0' } }
    );
    const price = r.data?.chart?.result?.[0]?.meta?.regularMarketPrice;
    if (price) return { price, source: 'yahoo' };
  } catch (_) {}

  // Fallback to mock
  const mock = MOCK_PRICES[symbol.toUpperCase()];
  if (mock) return { ...mock, source: 'mock' };
  return null;
};

// ─── Ensure tables ────────────────────────────────────────────────────────────
let _ready = false;
const ensureTables = async () => {
  if (_ready) return;

  await db.query(`
    CREATE TABLE IF NOT EXISTS broker_accounts (
      id           INT AUTO_INCREMENT PRIMARY KEY,
      user_id      INT NOT NULL,
      broker       ENUM('zerodha','groww','upstox','angel','other') NOT NULL,
      account_id   VARCHAR(100) NOT NULL,
      display_name VARCHAR(100) DEFAULT NULL,
      is_active    TINYINT(1)   NOT NULL DEFAULT 1,
      last_synced  TIMESTAMP NULL DEFAULT NULL,
      created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_broker_account (user_id, broker, account_id),
      INDEX idx_ba_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS market_prices (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      symbol      VARCHAR(20)  NOT NULL UNIQUE,
      price       DECIMAL(12,2) NOT NULL,
      change_amt  DECIMAL(10,2) DEFAULT 0,
      change_pct  DECIMAL(8,4)  DEFAULT 0,
      exchange    VARCHAR(10)   DEFAULT 'NSE',
      source      VARCHAR(50)   DEFAULT 'mock',
      updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_mp_symbol (symbol)
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS portfolio_targets (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL UNIQUE,
      equity_pct      DECIMAL(5,2) NOT NULL DEFAULT 60,
      debt_pct        DECIMAL(5,2) NOT NULL DEFAULT 25,
      gold_pct        DECIMAL(5,2) NOT NULL DEFAULT 10,
      cash_pct        DECIMAL(5,2) NOT NULL DEFAULT 5,
      rebalance_threshold DECIMAL(5,2) NOT NULL DEFAULT 5,
      updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS rebalancing_alerts (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      asset_class     VARCHAR(50) NOT NULL,
      current_pct     DECIMAL(8,4) NOT NULL,
      target_pct      DECIMAL(8,4) NOT NULL,
      drift_pct       DECIMAL(8,4) NOT NULL,
      action          ENUM('buy','sell','hold') NOT NULL,
      suggested_amount DECIMAL(15,2) DEFAULT NULL,
      status          ENUM('active','dismissed','executed') NOT NULL DEFAULT 'active',
      created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ra_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS mutual_funds (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      scheme_code VARCHAR(20)  NOT NULL UNIQUE,
      scheme_name VARCHAR(300) NOT NULL,
      fund_house  VARCHAR(200) DEFAULT NULL,
      category    VARCHAR(100) DEFAULT NULL,
      nav         DECIMAL(12,4) DEFAULT NULL,
      nav_date    DATE DEFAULT NULL,
      updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_mf_code (scheme_code)
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS nav_history (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      scheme_code VARCHAR(20)  NOT NULL,
      nav         DECIMAL(12,4) NOT NULL,
      nav_date    DATE NOT NULL,
      UNIQUE KEY uq_nav_date (scheme_code, nav_date),
      INDEX idx_nh_code_date (scheme_code, nav_date)
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS tax_lots (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      investment_id   INT NOT NULL,
      symbol          VARCHAR(20)  NOT NULL,
      asset_name      VARCHAR(200) NOT NULL,
      investment_type VARCHAR(50)  NOT NULL,
      quantity        DECIMAL(12,4) NOT NULL,
      buy_price       DECIMAL(12,2) NOT NULL,
      buy_date        DATE NOT NULL,
      current_price   DECIMAL(12,2) DEFAULT NULL,
      unrealized_pl   DECIMAL(15,2) GENERATED ALWAYS AS (quantity * (current_price - buy_price)) STORED,
      holding_days    INT GENERATED ALWAYS AS (DATEDIFF(CURDATE(), buy_date)) STORED,
      tax_type        ENUM('STCG','LTCG') GENERATED ALWAYS AS (CASE WHEN DATEDIFF(CURDATE(), buy_date) >= 365 THEN 'LTCG' ELSE 'STCG' END) STORED,
      INDEX idx_tl_user (user_id),
      FOREIGN KEY (user_id)       REFERENCES users(id)       ON DELETE CASCADE,
      FOREIGN KEY (investment_id) REFERENCES investments(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS harvesting_opportunities (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      tax_lot_id      INT NOT NULL,
      symbol          VARCHAR(20)  NOT NULL,
      asset_name      VARCHAR(200) NOT NULL,
      unrealized_loss DECIMAL(15,2) NOT NULL,
      tax_type        ENUM('STCG','LTCG') NOT NULL,
      tax_rate        DECIMAL(5,2) NOT NULL,
      tax_saving      DECIMAL(15,2) NOT NULL,
      wash_sale_safe  TINYINT(1)   NOT NULL DEFAULT 1,
      status          ENUM('identified','actioned','dismissed') NOT NULL DEFAULT 'identified',
      identified_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ho_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  _ready = true;
};

// ─── Sync holdings from broker ────────────────────────────────────────────────
const syncBrokerHoldings = async (userId, broker, accountId) => {
  const adapter = ADAPTERS[broker.toLowerCase()];
  if (!adapter) throw new Error(`Unsupported broker: ${broker}. Supported: ${Object.keys(ADAPTERS).join(', ')}`);

  const holdings = await adapter.getHoldings(accountId);
  let synced = 0;

  for (const h of holdings) {
    const livePrice = await adapter.getQuote(h.symbol);
    const currentPrice = livePrice?.price || h.avg_price;
    const currentValue = h.qty * currentPrice;
    const profitLoss = currentValue - h.qty * h.avg_price;
    const plPct = h.avg_price > 0 ? ((currentPrice - h.avg_price) / h.avg_price) * 100 : 0;

    // Upsert into investments table
    const [existing] = await db.query(
      'SELECT id FROM investments WHERE user_id=? AND asset_symbol=? AND platform_name=? AND status="active"',
      [userId, h.symbol, adapter.name]
    );

    if (existing.length) {
      await db.query(
        'UPDATE investments SET current_price=?, current_value=?, profit_loss=?, profit_loss_percent=? WHERE id=?',
        [currentPrice, currentValue, profitLoss, plPct, existing[0].id]
      );
    } else {
      await db.query(
        `INSERT INTO investments (user_id, investment_date, investment_type, platform_name, asset_name, asset_symbol, quantity, buy_price, current_price, amount_invested, current_value, profit_loss, profit_loss_percent, status)
         VALUES (?,CURDATE(),?,?,?,?,?,?,?,?,?,?,?,'active')`,
        [userId, h.investment_type, adapter.name, h.name, h.symbol, h.qty, h.avg_price, currentPrice, h.qty * h.avg_price, currentValue, profitLoss, plPct]
      );
    }

    // Update market_prices cache
    if (livePrice) {
      await db.query(
        `INSERT INTO market_prices (symbol, price, change_amt, change_pct, exchange, source) VALUES (?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE price=VALUES(price), change_amt=VALUES(change_amt), change_pct=VALUES(change_pct), updated_at=NOW()`,
        [h.symbol, livePrice.price, livePrice.change || 0, livePrice.change_pct || 0, h.exchange, livePrice.source || 'mock']
      ).catch(() => {});
    }
    synced++;
  }

  await db.query('UPDATE broker_accounts SET last_synced=NOW() WHERE user_id=? AND broker=?', [userId, broker]);
  return synced;
};

module.exports = { ensureTables, syncBrokerHoldings, getLivePrice, ADAPTERS, MOCK_PRICES };
