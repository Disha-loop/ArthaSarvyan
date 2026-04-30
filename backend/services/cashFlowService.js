'use strict';
/**
 * FINLIFE — Cash Flow Projection Service
 * Builds 30-day daily forecast and stores in cashflow_projections table.
 */

const db = require('../config/db');

// ─── Ensure Table ─────────────────────────────────────────────────────────────
let _tableReady = false;
const ensureTable = async () => {
  if (_tableReady) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS cashflow_projections (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      user_id          INT NOT NULL,
      projection_date  DATE NOT NULL,
      opening_balance  DECIMAL(15,2) NOT NULL DEFAULT 0,
      expected_income  DECIMAL(15,2) NOT NULL DEFAULT 0,
      expected_expense DECIMAL(15,2) NOT NULL DEFAULT 0,
      closing_balance  DECIMAL(15,2) NOT NULL DEFAULT 0,
      risk_level       ENUM('low','medium','high') NOT NULL DEFAULT 'low',
      warning_message  VARCHAR(500) DEFAULT NULL,
      created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_date (user_id, projection_date),
      INDEX idx_cf_user_date (user_id, projection_date),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  _tableReady = true;
};

// ─── Calculate Opening Balance ───────────────────────────────────────────────

/**
 * Derive current balance from transactions: total credits - total debits
 */
const getOpeningBalance = async (userId) => {
  const [rows] = await db.query(
    `SELECT 
       COALESCE(SUM(CASE WHEN type='credit' THEN amount ELSE 0 END), 0) AS total_credits,
       COALESCE(SUM(CASE WHEN type='debit'  THEN amount ELSE 0 END), 0) AS total_debits
     FROM transactions WHERE user_id = ? AND status = 'success'`,
    [userId]
  );
  const credits = parseFloat(rows[0]?.total_credits || 0);
  const debits  = parseFloat(rows[0]?.total_debits  || 0);
  return credits - debits;
};

// ─── Predict Income ───────────────────────────────────────────────────────────

/**
 * Returns array of { date, amount } for next 30 days.
 * Includes salary on salary_date.
 */
const predictIncome = async (userId, startDate) => {
  const [userRows] = await db.query(
    'SELECT monthly_income, salary_date FROM users WHERE id = ?', [userId]
  );
  const monthlyIncome = parseFloat(userRows[0]?.monthly_income || 0);
  const salaryDate    = parseInt(userRows[0]?.salary_date || 1);

  const income = [];
  const start = new Date(startDate);

  for (let i = 0; i < 30; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const dateStr = d.toISOString().split('T')[0];
    const day     = d.getDate();

    // Salary on salary_date
    const amt = day === salaryDate ? monthlyIncome : 0;
    income.push({ date: dateStr, amount: amt });
  }

  return income;
};

// ─── Predict Expenses ─────────────────────────────────────────────────────────

/**
 * Returns array of { date, amount } for next 30 days.
 * Includes:
 *  - Fixed: EMI, rent, utilities (from spending_patterns or transactions)
 *  - Subscriptions: from subscriptions.next_debit_date
 *  - Variable: daily average from spending_patterns
 */
const predictExpenses = async (userId, startDate) => {
  const start = new Date(startDate);
  const expenses = [];

  // 1. Get average daily variable spending from last 3 months
  const [spendRows] = await db.query(
    `SELECT COALESCE(AVG(total_spent), 0) AS avg_monthly
     FROM spending_patterns
     WHERE user_id = ? AND pattern_month >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)`,
    [userId]
  );
  const avgMonthly = parseFloat(spendRows[0]?.avg_monthly || 0);
  const dailyVariable = avgMonthly / 30;

  // 2. Get fixed monthly expenses (EMI, rent, utilities) — assume they hit on day 5
  const [fixedRows] = await db.query(
    `SELECT 
       COALESCE(AVG(CASE WHEN category='emi'       THEN amount ELSE 0 END), 0) AS emi,
       COALESCE(AVG(CASE WHEN category='rent'      THEN amount ELSE 0 END), 0) AS rent,
       COALESCE(AVG(CASE WHEN category='utilities' THEN amount ELSE 0 END), 0) AS utilities
     FROM transactions
     WHERE user_id = ? AND type='debit' AND status='success'
       AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
       AND category IN ('emi','rent','utilities')`,
    [userId]
  );
  const emi       = parseFloat(fixedRows[0]?.emi       || 0);
  const rent      = parseFloat(fixedRows[0]?.rent      || 0);
  const utilities = parseFloat(fixedRows[0]?.utilities || 0);

  // 3. Get active subscriptions with next_debit_date
  const [subRows] = await db.query(
    `SELECT service_name, amount, next_debit_date
     FROM subscriptions WHERE user_id = ? AND is_active = 1 AND next_debit_date IS NOT NULL`,
    [userId]
  );

  // Build 30-day expense array
  for (let i = 0; i < 30; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const dateStr = d.toISOString().split('T')[0];
    const day     = d.getDate();

    let dayExpense = dailyVariable;

    // Fixed expenses on day 5
    if (day === 5) {
      dayExpense += emi + rent + utilities;
    }

    // Subscriptions
    for (const sub of subRows) {
      const subDate = new Date(sub.next_debit_date).toISOString().split('T')[0];
      if (subDate === dateStr) {
        dayExpense += parseFloat(sub.amount);
      }
    }

    expenses.push({ date: dateStr, amount: dayExpense });
  }

  return expenses;
};

// ─── Build Projection ─────────────────────────────────────────────────────────

/**
 * Rebuild 30-day projection for a user.
 * Deletes old rows, inserts new ones.
 */
const rebuildProjection = async (userId) => {
  await ensureTable();

  const today = new Date().toISOString().split('T')[0];
  const openingBalance = await getOpeningBalance(userId);
  const incomeArr      = await predictIncome(userId, today);
  const expenseArr     = await predictExpenses(userId, today);

  // Delete old projections (keep only last 30 days)
  await db.query(
    'DELETE FROM cashflow_projections WHERE user_id = ? AND projection_date >= CURDATE()',
    [userId]
  );

  // Build daily rows
  const rows = [];
  let runningBalance = openingBalance;

  for (let i = 0; i < 30; i++) {
    const income  = incomeArr[i].amount;
    const expense = expenseArr[i].amount;
    const closing = runningBalance + income - expense;

    // Risk level
    let risk = 'low';
    let warning = null;
    if (closing < 0) {
      risk = 'high';
      warning = `Balance will go negative (₹${Math.abs(Math.round(closing)).toLocaleString('en-IN')})`;
    } else if (closing < 5000) {
      risk = 'medium';
      warning = `Low balance warning: ₹${Math.round(closing).toLocaleString('en-IN')}`;
    }

    rows.push([
      userId, incomeArr[i].date, runningBalance, income, expense, closing, risk, warning
    ]);

    runningBalance = closing;
  }

  if (rows.length > 0) {
    await db.query(
      `INSERT INTO cashflow_projections
         (user_id, projection_date, opening_balance, expected_income, expected_expense, closing_balance, risk_level, warning_message)
       VALUES ?`,
      [rows]
    );
  }

  return { rows_inserted: rows.length, opening_balance: openingBalance };
};

// ─── Non-blocking trigger ─────────────────────────────────────────────────────

const triggerRebuild = (userId) => {
  rebuildProjection(userId).catch(err =>
    console.error('[CashFlowService] rebuild failed for user', userId, ':', err.message)
  );
};

module.exports = { rebuildProjection, triggerRebuild, ensureTable };
