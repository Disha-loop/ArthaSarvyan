/**
 * dashboardController.js
 * GET /api/dashboard/snapshot
 *
 * Single aggregated endpoint — no new DB tables.
 * Orchestrates existing data from:
 * - transactions (income, spent, safe balance, needs_review count)
 * - subscriptions (active count, monthly total)
 * - investments (total invested, current value, P&L)
 * - transactions[emi] (EMI burden)
 * - rewards (pending total)
 * - users (monthly_income, investment_target)
 */

const db = require('../config/db');

exports.getSnapshot = async (req, res) => {
  try {
    const userId = req.user.id;
    const month  = new Date().toISOString().slice(0, 7);

    const [
      userRows,
      incomeRows,
      spentRows,
      byCategoryRows,
      subRows,
      investRows,
      emiRows,
      rewardRows,
      needsReviewRows,
      upcomingSubRows
    ] = await Promise.all([
      // User profile
      db.query('SELECT monthly_income, monthly_investment_target, full_name, risk_profile FROM users WHERE id=?', [userId]),

      // This month income
      db.query(
        `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
         WHERE user_id=? AND type='credit' AND status='success'
           AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
        [userId, month]
      ),

      // This month spending
      db.query(
        `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
         WHERE user_id=? AND type='debit' AND status='success'
           AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
        [userId, month]
      ),

      // Spending by category this month
      db.query(
        `SELECT category, SUM(amount) AS total FROM transactions
         WHERE user_id=? AND type='debit' AND status='success'
           AND DATE_FORMAT(transaction_date,'%Y-%m')=?
         GROUP BY category ORDER BY total DESC LIMIT 5`,
        [userId, month]
      ),

      // Active subscriptions
      db.query(
        `SELECT COUNT(*) AS count,
                COALESCE(SUM(CASE billing_cycle
                  WHEN 'yearly'    THEN amount/12
                  WHEN 'quarterly' THEN amount/3
                  ELSE amount END), 0) AS monthly_total
         FROM subscriptions WHERE user_id=? AND is_active=1`,
        [userId]
      ),

      // Investment portfolio (all active)
      db.query(
        `SELECT COALESCE(SUM(amount_invested),0) AS total_invested,
                COALESCE(SUM(current_value),0)   AS total_current_value,
                COALESCE(SUM(profit_loss),0)      AS total_pl,
                COUNT(*) AS holdings_count
         FROM investments WHERE user_id=? AND status != 'cancelled'`,
        [userId]
      ),

      // EMI burden this month
      db.query(
        `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
         WHERE user_id=? AND category='emi' AND type='debit' AND status='success'
           AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
        [userId, month]
      ),

      // Pending rewards
      db.query(
        `SELECT COALESCE(SUM(amount),0) AS total, COUNT(*) AS count
         FROM rewards WHERE user_id=? AND status='pending'`,
        [userId]
      ),

      // Transactions needing review (unknown merchants)
      db.query(
        `SELECT COUNT(*) AS count FROM transactions
         WHERE user_id=? AND needs_review=1`,
        [userId]
      ).catch(() => [[{ count: 0 }]]),

      // Upcoming subscription debits in next 7 days
      db.query(
        `SELECT service_name, amount, next_debit_date FROM subscriptions
         WHERE user_id=? AND is_active=1
           AND next_debit_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)
         ORDER BY next_debit_date ASC`,
        [userId]
      )
    ]);

    const u              = userRows[0][0];
    const monthlyIncome  = parseFloat(u.monthly_income || 0);
    const investTarget   = parseFloat(u.monthly_investment_target || 0);
    const totalIncome    = parseFloat(incomeRows[0][0].total);
    const totalSpent     = parseFloat(spentRows[0][0].total);
    const emergencyFund  = monthlyIncome * 0.10;
    const safeBalance    = Math.max(0, monthlyIncome - totalSpent - emergencyFund);
    const subMonthly     = parseFloat(subRows[0][0].monthly_total);
    const emiTotal       = parseFloat(emiRows[0][0].total);
    const totalInvested  = parseFloat(investRows[0][0].total_invested);
    const currentValue   = parseFloat(investRows[0][0].total_current_value);
    const portfolioPL    = parseFloat(investRows[0][0].total_pl);
    const pendingRewards = parseFloat(rewardRows[0][0].total);
    const needsReview    = parseInt(needsReviewRows[0][0].count || 0);
    const emiRatio       = monthlyIncome > 0 ? parseFloat(((emiTotal / monthlyIncome) * 100).toFixed(1)) : 0;
    const savingsRate    = monthlyIncome > 0 ? parseFloat((((monthlyIncome - totalSpent) / monthlyIncome) * 100).toFixed(1)) : 0;

    res.json({
      user: {
        name: u.full_name,
        risk_profile: u.risk_profile,
        monthly_income: Math.round(monthlyIncome),
        investment_target: Math.round(investTarget)
      },
      month,
      transactions: {
        total_income: Math.round(totalIncome),
        monthly_income: Math.round(monthlyIncome),
        total_spent: Math.round(totalSpent),
        safe_balance: Math.round(safeBalance),
        savings_rate_percent: savingsRate,
        by_category: byCategoryRows[0],
        needs_review_count: needsReview
      },
      subscriptions: {
        active_count: subRows[0][0].count,
        monthly_total: Math.round(subMonthly),
        upcoming_7_days: upcomingSubRows[0]
      },
      investments: {
        total_invested: Math.round(totalInvested),
        current_value: Math.round(currentValue),
        profit_loss: Math.round(portfolioPL),
        profit_loss_percent: totalInvested > 0 ? parseFloat(((portfolioPL / totalInvested) * 100).toFixed(2)) : 0,
        holdings_count: investRows[0][0].holdings_count
      },
      loans: {
        monthly_emi: Math.round(emiTotal),
        emi_burden_percent: emiRatio,
        emi_stress: emiRatio < 30 ? 'safe' : emiRatio < 50 ? 'moderate' : 'dangerous'
      },
      rewards: {
        pending_total: Math.round(pendingRewards),
        pending_count: rewardRows[0][0].count
      },
      health_indicators: {
        overall: safeBalance > 0 && emiRatio < 40 && savingsRate > 10 ? 'good' : safeBalance > 0 ? 'moderate' : 'poor',
        savings_rate: savingsRate >= 20 ? 'excellent' : savingsRate >= 10 ? 'good' : savingsRate >= 0 ? 'fair' : 'poor',
        emi_stress: emiRatio < 30 ? 'safe' : emiRatio < 50 ? 'moderate' : 'dangerous',
        investment_discipline: totalInvested >= investTarget * 0.9 ? 'on_track' : 'behind'
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
