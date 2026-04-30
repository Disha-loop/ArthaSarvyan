/**
 * cashFlowController.js
 * 
 * Endpoints:
 * - GET  /api/cashflow/projection       - 6-month forward projection
 * - GET  /api/cashflow/analysis         - Current month real-time burn rate analysis
 * - POST /api/cashflow/set-income       - Update monthly income
 * - POST /api/cashflow/what-if          - Simulate expense reduction scenarios
 */

const db = require('../config/db');

exports.getProjection = async (req, res) => {
  try {
    const [userRows] = await db.query('SELECT monthly_income, monthly_investment_target FROM users WHERE id=?', [req.user.id]);
    const u = userRows[0];
    const monthlyIncome = parseFloat(u.monthly_income || 0);
    const sipCommitment = parseFloat(u.monthly_investment_target || 0);

    // ── Expense baseline: last 4 months actual spending ──
    const [monthlySpend] = await db.query(
      `SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS month,
              SUM(amount) AS total
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 4 MONTH)
       GROUP BY month ORDER BY month ASC`,
      [req.user.id]
    );

    const spends = monthlySpend.map(r => parseFloat(r.total));
    const avgSpend = spends.length ? spends.reduce((a, b) => a + b, 0) / spends.length : monthlyIncome * 0.6;

    // Linear trend: difference between last and first month divided by count
    const trend = spends.length >= 2 ? (spends[spends.length - 1] - spends[0]) / (spends.length - 1) : 0;

    // ── Active subscriptions total ──
    const [subRows] = await db.query(
      `SELECT COALESCE(SUM(
         CASE billing_cycle
           WHEN 'yearly'    THEN amount / 12
           WHEN 'quarterly' THEN amount / 3
           ELSE amount
         END
       ), 0) AS monthly_total
       FROM subscriptions WHERE user_id=? AND is_active=1`,
      [req.user.id]
    );
    const subscriptionsMonthly = parseFloat(subRows[0].monthly_total || 0);

    // ── EMI: average of last 3 months ──
    const [emiRows] = await db.query(
      `SELECT COALESCE(AVG(monthly_emi), 0) AS avg_emi FROM (
         SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS mon,
                SUM(amount) AS monthly_emi
         FROM transactions
         WHERE user_id=? AND category='emi' AND type='debit' AND status='success'
           AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
         GROUP BY mon
       ) AS t`,
      [req.user.id]
    );
    const monthlyEMI = parseFloat(emiRows[0].avg_emi || 0);

    // ── Build 6-month projection ──
    const now = new Date();
    const months = [];

    for (let i = 1; i <= 6; i++) {
      const projDate = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const monthLabel = projDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
      const monthKey   = projDate.toISOString().slice(0, 7);

      // Projected expense grows with trend (capped at 90% of income)
      const projectedExpenses = Math.min(
        Math.max(0, avgSpend + trend * i),
        monthlyIncome * 0.9
      );

      const totalOutflow = projectedExpenses + subscriptionsMonthly + monthlyEMI + sipCommitment;
      const netCashFlow  = monthlyIncome - totalOutflow;
      const savingsRate  = monthlyIncome > 0 ? parseFloat(((netCashFlow / monthlyIncome) * 100).toFixed(1)) : 0;

      months.push({
        month: monthKey,
        month_label: monthLabel,
        income: Math.round(monthlyIncome),
        projected_expenses: Math.round(projectedExpenses),
        subscriptions: Math.round(subscriptionsMonthly),
        emi: Math.round(monthlyEMI),
        sip_investment: Math.round(sipCommitment),
        total_outflow: Math.round(totalOutflow),
        net_cash_flow: Math.round(netCashFlow),
        savings_rate_percent: savingsRate,
        status: netCashFlow >= 0 ? 'surplus' : 'deficit'
      });
    }

    // ── Summary ──
    const avgNetCashFlow = Math.round(months.reduce((s, m) => s + m.net_cash_flow, 0) / months.length);
    const deficitMonths  = months.filter(m => m.status === 'deficit').length;
    const totalProjectedSavings = months.reduce((s, m) => s + Math.max(0, m.net_cash_flow), 0);

    res.json({
      projection: months,
      summary: {
        monthly_income: Math.round(monthlyIncome),
        avg_monthly_expenses: Math.round(avgSpend),
        monthly_subscriptions: Math.round(subscriptionsMonthly),
        monthly_emi: Math.round(monthlyEMI),
        monthly_sip: Math.round(sipCommitment),
        avg_net_cash_flow: avgNetCashFlow,
        deficit_months: deficitMonths,
        total_projected_savings_6m: Math.round(totalProjectedSavings),
        expense_trend: trend > 0 ? 'increasing' : trend < 0 ? 'decreasing' : 'stable',
        expense_trend_amount: Math.round(Math.abs(trend))
      },
      historical_months: monthlySpend.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};


// ═══════════════════════════════════════════════════════════════════════════
// GET /api/cashflow/analysis
// Real-time cash flow analysis for CURRENT MONTH with daily burn rate
// ═══════════════════════════════════════════════════════════════════════════
exports.getAnalysis = async (req, res) => {
  try {
    const [userRows] = await db.query('SELECT monthly_income, monthly_investment_target FROM users WHERE id=?', [req.user.id]);
    const u = userRows[0];
    const monthlyIncome = parseFloat(u.monthly_income || 0);
    const sipCommitment = parseFloat(u.monthly_investment_target || 0);

    // ── Current month transactions ──
    const now = new Date();
    const currentMonth = now.toISOString().slice(0, 7);
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const daysPassed = now.getDate();
    const daysRemaining = daysInMonth - daysPassed;

    const [txnRows] = await db.query(
      `SELECT SUM(amount) AS total_spent
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND DATE_FORMAT(transaction_date, '%Y-%m') = ?`,
      [req.user.id, currentMonth]
    );
    const totalExpenses = parseFloat(txnRows[0].total_spent || 0);

    // ── Active subscriptions (monthly cost) ──
    const [subRows] = await db.query(
      `SELECT COALESCE(SUM(
         CASE billing_cycle
           WHEN 'yearly'    THEN amount / 12
           WHEN 'quarterly' THEN amount / 3
           ELSE amount
         END
       ), 0) AS monthly_total
       FROM subscriptions WHERE user_id=? AND is_active=1`,
      [req.user.id]
    );
    const subscriptionsMonthly = parseFloat(subRows[0].monthly_total || 0);

    // ── EMI this month ──
    const [emiRows] = await db.query(
      `SELECT COALESCE(SUM(amount), 0) AS emi_total
       FROM transactions
       WHERE user_id=? AND category='emi' AND type='debit' AND status='success'
         AND DATE_FORMAT(transaction_date, '%Y-%m') = ?`,
      [req.user.id, currentMonth]
    );
    const emiThisMonth = parseFloat(emiRows[0].emi_total || 0);

    // ── Core Calculations ──
    const dailySpend = daysPassed > 0 ? totalExpenses / daysPassed : 0;
    const remainingBalance = monthlyIncome - totalExpenses - subscriptionsMonthly - emiThisMonth - sipCommitment;
    const daysLeft = dailySpend > 0 ? Math.floor(remainingBalance / dailySpend) : 999;
    const projectedBalance = monthlyIncome - (dailySpend * daysInMonth) - subscriptionsMonthly - emiThisMonth - sipCommitment;
    
    // Expected daily spend (income / 30)
    const expectedDailySpend = monthlyIncome / 30;
    const burnRateRatio = expectedDailySpend > 0 ? dailySpend / expectedDailySpend : 0;

    // ── Smart Alerts ──
    const alerts = [];
    
    if (projectedBalance < 0) {
      alerts.push({
        type: 'danger',
        icon: '⚠️',
        title: 'Overspending Alert',
        message: `You're projected to overspend by ₹${Math.abs(Math.round(projectedBalance)).toLocaleString('en-IN')} this month. Reduce expenses immediately.`
      });
    }

    if (burnRateRatio > 1.2) {
      alerts.push({
        type: 'warning',
        icon: '🔥',
        title: 'High Burn Rate',
        message: `Your daily spending (₹${Math.round(dailySpend).toLocaleString('en-IN')}) is ${Math.round((burnRateRatio - 1) * 100)}% higher than expected. Slow down!`
      });
    }

    if (daysLeft < daysRemaining && daysLeft > 0) {
      alerts.push({
        type: 'danger',
        icon: '⏰',
        title: 'Money Running Out',
        message: `At current rate, you'll run out of money in ${daysLeft} days (${daysRemaining} days left in month).`
      });
    }

    if (projectedBalance > monthlyIncome * 0.2) {
      alerts.push({
        type: 'success',
        icon: '✅',
        title: 'Great Savings!',
        message: `You can save ₹${Math.round(projectedBalance).toLocaleString('en-IN')} this month. Keep it up!`
      });
    }

    if (alerts.length === 0 && projectedBalance >= 0) {
      alerts.push({
        type: 'info',
        icon: '💡',
        title: 'On Track',
        message: `Your spending is balanced. Projected savings: ₹${Math.round(projectedBalance).toLocaleString('en-IN')}`
      });
    }

    // ── Day-by-day balance projection (for line graph) ──
    const balanceOverTime = [];
    let runningBalance = monthlyIncome;
    
    for (let day = 1; day <= daysInMonth; day++) {
      if (day <= daysPassed) {
        // Actual data (simplified - using average daily spend)
        runningBalance -= dailySpend;
      } else {
        // Projected data
        runningBalance -= dailySpend;
      }
      
      balanceOverTime.push({
        day,
        balance: Math.round(runningBalance),
        type: day <= daysPassed ? 'actual' : 'projected'
      });
    }

    res.json({
      month: currentMonth,
      days_in_month: daysInMonth,
      days_passed: daysPassed,
      days_remaining: daysRemaining,
      
      // Core metrics
      monthly_income: Math.round(monthlyIncome),
      total_expenses: Math.round(totalExpenses),
      subscriptions: Math.round(subscriptionsMonthly),
      emi: Math.round(emiThisMonth),
      sip_investment: Math.round(sipCommitment),
      
      // Predictions
      daily_spend: Math.round(dailySpend),
      expected_daily_spend: Math.round(expectedDailySpend),
      burn_rate_ratio: parseFloat(burnRateRatio.toFixed(2)),
      remaining_balance: Math.round(remainingBalance),
      days_left: daysLeft > 999 ? null : daysLeft,
      projected_balance: Math.round(projectedBalance),
      
      // Alerts
      alerts,
      
      // Graph data
      balance_over_time: balanceOverTime,
      
      // Status
      status: projectedBalance >= 0 ? 'healthy' : 'overspending',
      health_score: Math.max(0, Math.min(100, 50 + (projectedBalance / monthlyIncome) * 100))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// POST /api/cashflow/set-income
// Update user's monthly income
// ═══════════════════════════════════════════════════════════════════════════
exports.setIncome = async (req, res) => {
  try {
    const { monthly_income } = req.body;
    
    if (!monthly_income || monthly_income < 0) {
      return res.status(400).json({ error: 'Valid monthly_income is required' });
    }

    await db.query(
      'UPDATE users SET monthly_income = ? WHERE id = ?',
      [monthly_income, req.user.id]
    );

    res.json({
      success: true,
      message: 'Monthly income updated successfully',
      monthly_income: parseFloat(monthly_income)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// POST /api/cashflow/what-if
// Simulate expense reduction scenarios
// ═══════════════════════════════════════════════════════════════════════════
exports.whatIf = async (req, res) => {
  try {
    const { category, reduction_percent } = req.body;
    
    if (!category || !reduction_percent || reduction_percent < 0 || reduction_percent > 100) {
      return res.status(400).json({ error: 'Valid category and reduction_percent (0-100) required' });
    }

    const [userRows] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const monthlyIncome = parseFloat(userRows[0].monthly_income || 0);

    const now = new Date();
    const currentMonth = now.toISOString().slice(0, 7);

    // ── Current spending in this category ──
    const [catRows] = await db.query(
      `SELECT COALESCE(SUM(amount), 0) AS category_spend
       FROM transactions
       WHERE user_id=? AND category=? AND type='debit' AND status='success'
         AND DATE_FORMAT(transaction_date, '%Y-%m') = ?`,
      [req.user.id, category, currentMonth]
    );
    const categorySpend = parseFloat(catRows[0].category_spend || 0);

    // ── Total spending this month ──
    const [totalRows] = await db.query(
      `SELECT COALESCE(SUM(amount), 0) AS total_spend
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND DATE_FORMAT(transaction_date, '%Y-%m') = ?`,
      [req.user.id, currentMonth]
    );
    const totalSpend = parseFloat(totalRows[0].total_spend || 0);

    // ── Simulation ──
    const reduction = categorySpend * (reduction_percent / 100);
    const newCategorySpend = categorySpend - reduction;
    const newTotalSpend = totalSpend - reduction;
    const newBalance = monthlyIncome - newTotalSpend;
    const currentBalance = monthlyIncome - totalSpend;
    const savingsGain = newBalance - currentBalance;

    // ── Annual projection ──
    const annualSavings = reduction * 12;

    res.json({
      scenario: `Reduce ${category} spending by ${reduction_percent}%`,
      category,
      reduction_percent,
      
      current: {
        category_spend: Math.round(categorySpend),
        total_spend: Math.round(totalSpend),
        balance: Math.round(currentBalance)
      },
      
      simulated: {
        category_spend: Math.round(newCategorySpend),
        total_spend: Math.round(newTotalSpend),
        balance: Math.round(newBalance),
        monthly_savings: Math.round(reduction),
        annual_savings: Math.round(annualSavings)
      },
      
      impact: {
        monthly_savings_gain: Math.round(savingsGain),
        annual_savings_gain: Math.round(annualSavings),
        improvement_percent: currentBalance !== 0 ? parseFloat(((savingsGain / Math.abs(currentBalance)) * 100).toFixed(1)) : 0
      },
      
      recommendation: savingsGain > 0 
        ? `✅ Reducing ${category} by ${reduction_percent}% will save you ₹${Math.round(reduction).toLocaleString('en-IN')}/month (₹${Math.round(annualSavings).toLocaleString('en-IN')}/year)`
        : `This category has minimal spending. Focus on larger expense categories.`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// GET /api/cashflow/forecast
// 30-day daily projection stored in cashflow_projections table
// ═══════════════════════════════════════════════════════════════════════════
exports.getForecast = async (req, res) => {
  try {
    const { rebuildProjection, ensureTable } = require('../services/cashFlowService');
    await ensureTable();
    const userId = req.user.id;

    // Rebuild to ensure fresh data
    await rebuildProjection(userId);

    const [rows] = await db.query(
      `SELECT projection_date, opening_balance, expected_income,
              expected_expense, closing_balance, risk_level, warning_message
       FROM cashflow_projections
       WHERE user_id = ? AND projection_date >= CURDATE()
       ORDER BY projection_date ASC
       LIMIT 30`,
      [userId]
    );

    const forecast = rows.map(r => ({
      date:             r.projection_date,
      opening_balance:  Math.round(parseFloat(r.opening_balance)),
      expected_income:  Math.round(parseFloat(r.expected_income)),
      expected_expense: Math.round(parseFloat(r.expected_expense)),
      closing_balance:  Math.round(parseFloat(r.closing_balance)),
      risk_level:       r.risk_level,
      warning:          r.warning_message,
    }));

    // Summary stats
    const highRiskDays   = forecast.filter(d => d.risk_level === 'high').length;
    const mediumRiskDays = forecast.filter(d => d.risk_level === 'medium').length;
    const lowestBalance  = Math.min(...forecast.map(d => d.closing_balance));
    const lowestDay      = forecast.find(d => d.closing_balance === lowestBalance);
    const totalIncome    = forecast.reduce((s, d) => s + d.expected_income, 0);
    const totalExpense   = forecast.reduce((s, d) => s + d.expected_expense, 0);

    res.json({
      forecast,
      summary: {
        days:              forecast.length,
        total_income:      Math.round(totalIncome),
        total_expense:     Math.round(totalExpense),
        net_flow:          Math.round(totalIncome - totalExpense),
        lowest_balance:    Math.round(lowestBalance),
        lowest_balance_date: lowestDay?.date || null,
        high_risk_days:    highRiskDays,
        medium_risk_days:  mediumRiskDays,
        overall_risk:      highRiskDays > 0 ? 'high' : mediumRiskDays > 0 ? 'medium' : 'low',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// GET /api/cashflow/summary
// Total expected income, expense, final projected balance
// ═══════════════════════════════════════════════════════════════════════════
exports.getSummary = async (req, res) => {
  try {
    const { ensureTable } = require('../services/cashFlowService');
    await ensureTable();
    const userId = req.user.id;

    const [userRows] = await db.query(
      'SELECT monthly_income, monthly_investment_target, salary_date FROM users WHERE id=?',
      [userId]
    );
    const u             = userRows[0];
    const monthlyIncome = parseFloat(u?.monthly_income || 0);
    const sipTarget     = parseFloat(u?.monthly_investment_target || 0);

    // Current month actuals
    const currentMonth = new Date().toISOString().slice(0, 7);
    const [actualRows] = await db.query(
      `SELECT
         COALESCE(SUM(CASE WHEN type='credit' THEN amount ELSE 0 END), 0) AS income,
         COALESCE(SUM(CASE WHEN type='debit'  THEN amount ELSE 0 END), 0) AS expense
       FROM transactions
       WHERE user_id=? AND status='success'
         AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
      [userId, currentMonth]
    );
    const actualIncome  = parseFloat(actualRows[0]?.income  || 0);
    const actualExpense = parseFloat(actualRows[0]?.expense || 0);

    // Subscriptions monthly cost
    const [subRows] = await db.query(
      `SELECT COALESCE(SUM(
         CASE billing_cycle
           WHEN 'yearly'    THEN amount/12
           WHEN 'quarterly' THEN amount/3
           ELSE amount END
       ), 0) AS monthly_total
       FROM subscriptions WHERE user_id=? AND is_active=1`,
      [userId]
    );
    const subMonthly = parseFloat(subRows[0]?.monthly_total || 0);

    // EMI this month
    const [emiRows] = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
       WHERE user_id=? AND category='emi' AND type='debit' AND status='success'
         AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
      [userId, currentMonth]
    );
    const emiMonthly = parseFloat(emiRows[0]?.total || 0);

    // 30-day projection totals from DB
    const [projRows] = await db.query(
      `SELECT
         COALESCE(SUM(expected_income),  0) AS proj_income,
         COALESCE(SUM(expected_expense), 0) AS proj_expense,
         MIN(closing_balance)               AS min_balance,
         MAX(closing_balance)               AS max_balance
       FROM cashflow_projections
       WHERE user_id=? AND projection_date >= CURDATE()`,
      [userId]
    );
    const projIncome  = parseFloat(projRows[0]?.proj_income  || 0);
    const projExpense = parseFloat(projRows[0]?.proj_expense || 0);
    const minBalance  = parseFloat(projRows[0]?.min_balance  || 0);

    const projectedSavings = monthlyIncome - actualExpense - subMonthly - emiMonthly - sipTarget;
    const savingsRate = monthlyIncome > 0
      ? parseFloat(((projectedSavings / monthlyIncome) * 100).toFixed(1)) : 0;

    res.json({
      current_month: currentMonth,
      income: {
        monthly_salary:  Math.round(monthlyIncome),
        actual_credited: Math.round(actualIncome),
        projected_30d:   Math.round(projIncome),
      },
      expense: {
        actual_this_month:    Math.round(actualExpense),
        subscriptions_monthly: Math.round(subMonthly),
        emi_this_month:       Math.round(emiMonthly),
        sip_commitment:       Math.round(sipTarget),
        total_committed:      Math.round(subMonthly + emiMonthly + sipTarget),
        projected_30d:        Math.round(projExpense),
      },
      balance: {
        projected_savings:    Math.round(projectedSavings),
        savings_rate_percent: savingsRate,
        min_balance_30d:      Math.round(minBalance),
        projected_net_30d:    Math.round(projIncome - projExpense),
      },
      status: projectedSavings >= 0 ? 'surplus' : 'deficit',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// GET /api/cashflow/alerts
// Risk warnings and actionable suggestions
// ═══════════════════════════════════════════════════════════════════════════
exports.getAlerts = async (req, res) => {
  try {
    const { ensureTable } = require('../services/cashFlowService');
    await ensureTable();
    const userId = req.user.id;

    const [userRows] = await db.query(
      'SELECT monthly_income, monthly_investment_target FROM users WHERE id=?', [userId]
    );
    const monthlyIncome = parseFloat(userRows[0]?.monthly_income || 0);
    const sipTarget     = parseFloat(userRows[0]?.monthly_investment_target || 0);

    const currentMonth = new Date().toISOString().slice(0, 7);
    const now          = new Date();
    const daysInMonth  = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const daysPassed   = now.getDate();

    // Actual spending this month
    const [spendRows] = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
      [userId, currentMonth]
    );
    const totalSpent = parseFloat(spendRows[0]?.total || 0);
    const dailyRate  = daysPassed > 0 ? totalSpent / daysPassed : 0;
    const projectedMonthEnd = dailyRate * daysInMonth;

    // Subscriptions
    const [subRows] = await db.query(
      `SELECT COALESCE(SUM(
         CASE billing_cycle WHEN 'yearly' THEN amount/12 WHEN 'quarterly' THEN amount/3 ELSE amount END
       ),0) AS monthly_total FROM subscriptions WHERE user_id=? AND is_active=1`,
      [userId]
    );
    const subMonthly = parseFloat(subRows[0]?.monthly_total || 0);

    // High-risk days from projection
    const [riskRows] = await db.query(
      `SELECT COUNT(*) AS high_days, MIN(closing_balance) AS min_bal,
              MIN(CASE WHEN closing_balance < 0 THEN projection_date END) AS first_negative_date
       FROM cashflow_projections
       WHERE user_id=? AND projection_date >= CURDATE() AND risk_level='high'`,
      [userId]
    );
    const highRiskDays    = parseInt(riskRows[0]?.high_days || 0);
    const minBalance      = parseFloat(riskRows[0]?.min_bal || 0);
    const firstNegDate    = riskRows[0]?.first_negative_date;

    // Category overspend
    const [catRows] = await db.query(
      `SELECT category, SUM(amount) AS total
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND DATE_FORMAT(transaction_date,'%Y-%m')=?
       GROUP BY category ORDER BY total DESC LIMIT 3`,
      [userId, currentMonth]
    );

    const alerts  = [];
    const insights = [];

    // ── Alert 1: Going negative ──
    if (firstNegDate) {
      const daysUntil = Math.ceil((new Date(firstNegDate) - now) / (1000 * 60 * 60 * 24));
      alerts.push({
        type: 'critical', icon: '🚨',
        title: 'Balance Will Go Negative',
        message: `Your balance is projected to go negative in ${daysUntil} day(s) (on ${firstNegDate}). Take action now.`,
      });
    }

    // ── Alert 2: High burn rate ──
    const expectedDaily = monthlyIncome / 30;
    if (dailyRate > expectedDaily * 1.3) {
      alerts.push({
        type: 'warning', icon: '🔥',
        title: 'High Burn Rate',
        message: `You're spending ₹${Math.round(dailyRate).toLocaleString('en-IN')}/day vs expected ₹${Math.round(expectedDaily).toLocaleString('en-IN')}/day. Projected month-end spend: ₹${Math.round(projectedMonthEnd).toLocaleString('en-IN')}.`,
      });
    }

    // ── Alert 3: Subscriptions too high ──
    if (subMonthly > monthlyIncome * 0.15) {
      alerts.push({
        type: 'warning', icon: '📱',
        title: 'Subscriptions Exceeding Safe Limit',
        message: `Your subscriptions cost ₹${Math.round(subMonthly).toLocaleString('en-IN')}/month — ${Math.round((subMonthly / monthlyIncome) * 100)}% of income. Recommended max: 15%.`,
      });
    }

    // ── Alert 4: Post-salary overspend ──
    const [postSalaryRows] = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND DAY(transaction_date) <= 5
         AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
      [userId, currentMonth]
    );
    const postSalarySpend = parseFloat(postSalaryRows[0]?.total || 0);
    if (postSalarySpend > monthlyIncome * 0.3 && daysPassed <= 7) {
      alerts.push({
        type: 'warning', icon: '💸',
        title: 'High Post-Salary Spending',
        message: `You spent ₹${Math.round(postSalarySpend).toLocaleString('en-IN')} in the first 5 days — ${Math.round((postSalarySpend / monthlyIncome) * 100)}% of your income. Slow down.`,
      });
    }

    // ── Insights ──
    const projectedSavings = monthlyIncome - projectedMonthEnd - subMonthly - sipTarget;

    if (projectedSavings > 0) {
      insights.push({
        type: 'positive', icon: '✅',
        title: 'On Track to Save',
        message: `You're projected to save ₹${Math.round(projectedSavings).toLocaleString('en-IN')} this month.`,
      });
    }

    if (subMonthly > 0) {
      insights.push({
        type: 'suggestion', icon: '💡',
        title: 'Subscription Optimization',
        message: `Cancelling unused subscriptions could save up to ₹${Math.round(subMonthly * 0.3).toLocaleString('en-IN')}/month.`,
      });
    }

    if (catRows.length > 0) {
      const topCat = catRows[0];
      insights.push({
        type: 'info', icon: '📊',
        title: `Top Spending: ${topCat.category}`,
        message: `₹${Math.round(parseFloat(topCat.total)).toLocaleString('en-IN')} spent on ${topCat.category} this month. Reducing by 20% saves ₹${Math.round(parseFloat(topCat.total) * 0.2).toLocaleString('en-IN')}.`,
      });
    }

    if (minBalance < 5000 && minBalance >= 0) {
      insights.push({
        type: 'caution', icon: '⚠️',
        title: 'Low Balance Ahead',
        message: `Your balance will drop to ₹${Math.round(minBalance).toLocaleString('en-IN')} in the next 30 days. Keep a buffer.`,
      });
    }

    res.json({
      alerts,
      insights,
      risk_summary: {
        overall_risk:    highRiskDays > 0 ? 'high' : alerts.length > 0 ? 'medium' : 'low',
        high_risk_days:  highRiskDays,
        min_balance_30d: Math.round(minBalance),
        daily_burn_rate: Math.round(dailyRate),
        projected_month_end_spend: Math.round(projectedMonthEnd),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// SIMULATION ENGINE — shared core logic
// ═══════════════════════════════════════════════════════════════════════════

const ensureSimTable = async () => {
  await db.query(`
    CREATE TABLE IF NOT EXISTS cashflow_simulations (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      user_id          INT NOT NULL,
      simulation_date  DATE NOT NULL,
      opening_balance  DECIMAL(15,2) NOT NULL DEFAULT 0,
      income           DECIMAL(15,2) NOT NULL DEFAULT 0,
      expenses         DECIMAL(15,2) NOT NULL DEFAULT 0,
      closing_balance  DECIMAL(15,2) NOT NULL DEFAULT 0,
      event_type       ENUM('salary','emi','subscription','variable_spend','other') NOT NULL DEFAULT 'variable_spend',
      event_label      VARCHAR(200) DEFAULT NULL,
      reference_id     INT DEFAULT NULL,
      risk_level       ENUM('low','medium','high') NOT NULL DEFAULT 'low',
      scenario_tag     VARCHAR(50) DEFAULT 'baseline',
      created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cs_user_date (user_id, simulation_date),
      INDEX idx_cs_scenario  (user_id, scenario_tag),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
};

/**
 * Core simulation builder.
 * Returns array of daily rows with event tagging.
 * Does NOT write to DB — caller decides whether to persist.
 *
 * @param {number} userId
 * @param {object} overrides  — scenario overrides
 *   spend_reduction_pct   : 0-100  (reduce variable spending by X%)
 *   cancel_subscriptions  : true   (remove all subscription costs)
 *   extra_sip             : number (add extra monthly investment)
 *   extra_income          : number (add extra monthly income)
 *   custom_daily_expense  : number (override daily variable spend)
 * @param {number} days       — simulation window (30/60/90)
 */
const buildSimulation = async (userId, overrides = {}, days = 30) => {
  // ── 1. Opening balance ──────────────────────────────────────────────────
  const [balRows] = await db.query(
    `SELECT
       COALESCE(SUM(CASE WHEN type='credit' THEN amount ELSE 0 END),0) AS credits,
       COALESCE(SUM(CASE WHEN type='debit'  THEN amount ELSE 0 END),0) AS debits
     FROM transactions WHERE user_id=? AND status='success'`,
    [userId]
  );
  const openingBalance = parseFloat(balRows[0]?.credits || 0) - parseFloat(balRows[0]?.debits || 0);

  // ── 2. User profile ─────────────────────────────────────────────────────
  const [userRows] = await db.query(
    'SELECT monthly_income, salary_date, monthly_investment_target FROM users WHERE id=?',
    [userId]
  );
  const u             = userRows[0] || {};
  const monthlyIncome = parseFloat(u.monthly_income || 0) + parseFloat(overrides.extra_income || 0);
  const salaryDay     = parseInt(u.salary_date || 1);
  const sipMonthly    = parseFloat(u.monthly_investment_target || 0) + parseFloat(overrides.extra_sip || 0);

  // ── 3. Average daily variable spend (from spending_patterns) ───────────
  const [spendRows] = await db.query(
    `SELECT COALESCE(AVG(total_spent),0) AS avg_monthly
     FROM spending_patterns
     WHERE user_id=? AND pattern_month >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)`,
    [userId]
  );
  let avgMonthly = parseFloat(spendRows[0]?.avg_monthly || 0);
  if (!avgMonthly) {
    // Fallback: last 3 months actual
    const [fallback] = await db.query(
      `SELECT COALESCE(AVG(monthly_total),0) AS avg FROM (
         SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS mon, SUM(amount) AS monthly_total
         FROM transactions WHERE user_id=? AND type='debit' AND status='success'
           AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
         GROUP BY mon
       ) t`,
      [userId]
    );
    avgMonthly = parseFloat(fallback[0]?.avg || monthlyIncome * 0.6);
  }

  // Apply spend reduction
  const spendReductionPct = parseFloat(overrides.spend_reduction_pct || 0) / 100;
  let dailyVariable = overrides.custom_daily_expense !== undefined
    ? parseFloat(overrides.custom_daily_expense)
    : (avgMonthly / 30) * (1 - spendReductionPct);

  // ── 4. Fixed expenses (EMI, rent, utilities) ────────────────────────────
  const [fixedRows] = await db.query(
    `SELECT
       COALESCE(AVG(CASE WHEN category='emi'       THEN amount ELSE 0 END),0) AS emi,
       COALESCE(AVG(CASE WHEN category='rent'      THEN amount ELSE 0 END),0) AS rent,
       COALESCE(AVG(CASE WHEN category='utilities' THEN amount ELSE 0 END),0) AS utilities
     FROM transactions
     WHERE user_id=? AND type='debit' AND status='success'
       AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
       AND category IN ('emi','rent','utilities')`,
    [userId]
  );
  const emi       = parseFloat(fixedRows[0]?.emi       || 0);
  const rent      = parseFloat(fixedRows[0]?.rent      || 0);
  const utilities = parseFloat(fixedRows[0]?.utilities || 0);

  // ── 5. Subscriptions ────────────────────────────────────────────────────
  const [subRows] = await db.query(
    `SELECT id, service_name, amount, next_debit_date, billing_cycle
     FROM subscriptions WHERE user_id=? AND is_active=1 AND next_debit_date IS NOT NULL`,
    [userId]
  );

  // ── 6. Build daily rows ─────────────────────────────────────────────────
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const simRows = [];
  let runningBalance = openingBalance;

  for (let i = 0; i < days; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const dateStr = d.toISOString().split('T')[0];
    const day     = d.getDate();

    // Collect all events for this day
    const events = [];

    // Salary
    if (day === salaryDay) {
      events.push({ type: 'salary', label: 'Monthly Salary', income: monthlyIncome, expense: 0, ref: null });
    }

    // SIP deduction on salary day + 1
    if (day === salaryDay + 1 && sipMonthly > 0) {
      events.push({ type: 'other', label: `SIP Investment`, income: 0, expense: sipMonthly, ref: null });
    }

    // Fixed expenses on day 5
    if (day === 5) {
      if (emi > 0)       events.push({ type: 'emi',   label: 'EMI Payment',        income: 0, expense: emi,       ref: null });
      if (rent > 0)      events.push({ type: 'other', label: 'Rent',               income: 0, expense: rent,      ref: null });
      if (utilities > 0) events.push({ type: 'other', label: 'Utilities',          income: 0, expense: utilities, ref: null });
    }

    // Subscriptions
    if (!overrides.cancel_subscriptions) {
      for (const sub of subRows) {
        const subDate = new Date(sub.next_debit_date).toISOString().split('T')[0];
        if (subDate === dateStr) {
          events.push({ type: 'subscription', label: sub.service_name, income: 0, expense: parseFloat(sub.amount), ref: sub.id });
        }
      }
    }

    // Variable daily spend (always present)
    events.push({ type: 'variable_spend', label: 'Daily Expenses', income: 0, expense: dailyVariable, ref: null });

    // Aggregate day totals
    const dayIncome  = events.reduce((s, e) => s + e.income,  0);
    const dayExpense = events.reduce((s, e) => s + e.expense, 0);
    const closing    = runningBalance + dayIncome - dayExpense;

    // Risk
    let risk = 'low';
    if (closing < 0)    risk = 'high';
    else if (closing < 5000) risk = 'medium';

    // Primary event label for this day
    const primaryEvent = events.find(e => e.type !== 'variable_spend') || events[0];

    simRows.push({
      simulation_date: dateStr,
      opening_balance: parseFloat(runningBalance.toFixed(2)),
      income:          parseFloat(dayIncome.toFixed(2)),
      expenses:        parseFloat(dayExpense.toFixed(2)),
      closing_balance: parseFloat(closing.toFixed(2)),
      event_type:      primaryEvent.type,
      event_label:     events.map(e => e.label).join(' + '),
      reference_id:    primaryEvent.ref,
      risk_level:      risk,
      events,          // full event breakdown (not stored in DB)
    });

    runningBalance = closing;
  }

  return { simRows, openingBalance, monthlyIncome, dailyVariable };
};

// ═══════════════════════════════════════════════════════════════════════════
// GET /api/cashflow/simulate?days=30
// Tagged daily simulation stored in cashflow_simulations
// ═══════════════════════════════════════════════════════════════════════════
exports.simulate = async (req, res) => {
  try {
    await ensureSimTable();
    const userId = req.user.id;
    const days   = Math.min(90, Math.max(7, parseInt(req.query.days || 30)));

    const { simRows, openingBalance } = await buildSimulation(userId, {}, days);

    // Persist to cashflow_simulations (replace today's baseline)
    await db.query(
      `DELETE FROM cashflow_simulations
       WHERE user_id=? AND scenario_tag='baseline' AND simulation_date >= CURDATE()`,
      [userId]
    );

    if (simRows.length > 0) {
      const dbRows = simRows.map(r => [
        userId, r.simulation_date, r.opening_balance, r.income,
        r.expenses, r.closing_balance, r.event_type,
        r.event_label, r.reference_id, r.risk_level, 'baseline',
      ]);
      await db.query(
        `INSERT INTO cashflow_simulations
           (user_id, simulation_date, opening_balance, income, expenses,
            closing_balance, event_type, event_label, reference_id, risk_level, scenario_tag)
         VALUES ?`,
        [dbRows]
      );
    }

    // Build response
    const timeline = simRows.map(r => ({
      date:            r.simulation_date,
      opening_balance: Math.round(r.opening_balance),
      income:          Math.round(r.income),
      expenses:        Math.round(r.expenses),
      closing_balance: Math.round(r.closing_balance),
      event_type:      r.event_type,
      event_label:     r.event_label,
      risk_level:      r.risk_level,
      events:          r.events.map(e => ({
        type:    e.type,
        label:   e.label,
        income:  Math.round(e.income),
        expense: Math.round(e.expense),
      })),
    }));

    const highRisk   = timeline.filter(d => d.risk_level === 'high').length;
    const medRisk    = timeline.filter(d => d.risk_level === 'medium').length;
    const minBal     = Math.min(...timeline.map(d => d.closing_balance));
    const minDay     = timeline.find(d => d.closing_balance === minBal);
    const totalInc   = timeline.reduce((s, d) => s + d.income, 0);
    const totalExp   = timeline.reduce((s, d) => s + d.expenses, 0);

    res.json({
      days,
      opening_balance: Math.round(openingBalance),
      timeline,
      summary: {
        total_income:        Math.round(totalInc),
        total_expenses:      Math.round(totalExp),
        net_flow:            Math.round(totalInc - totalExp),
        closing_balance:     Math.round(timeline[timeline.length - 1]?.closing_balance || 0),
        lowest_balance:      Math.round(minBal),
        lowest_balance_date: minDay?.date || null,
        high_risk_days:      highRisk,
        medium_risk_days:    medRisk,
        overall_risk:        highRisk > 0 ? 'high' : medRisk > 0 ? 'medium' : 'low',
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// POST /api/cashflow/scenario
// Multi-parameter scenario engine — compare against baseline
// Body: { days, spend_reduction_pct, cancel_subscriptions,
//         extra_sip, extra_income, custom_daily_expense, label }
// ═══════════════════════════════════════════════════════════════════════════
exports.runScenario = async (req, res) => {
  try {
    await ensureSimTable();
    const userId = req.user.id;
    const {
      days                 = 30,
      spend_reduction_pct  = 0,
      cancel_subscriptions = false,
      extra_sip            = 0,
      extra_income         = 0,
      custom_daily_expense,
      label                = 'scenario',
    } = req.body;

    const windowDays = Math.min(90, Math.max(7, parseInt(days)));

    // Run baseline (no overrides)
    const { simRows: baseRows } = await buildSimulation(userId, {}, windowDays);

    // Run scenario with overrides
    const { simRows: scenRows } = await buildSimulation(userId, {
      spend_reduction_pct:  parseFloat(spend_reduction_pct  || 0),
      cancel_subscriptions: !!cancel_subscriptions,
      extra_sip:            parseFloat(extra_sip            || 0),
      extra_income:         parseFloat(extra_income         || 0),
      custom_daily_expense: custom_daily_expense !== undefined ? parseFloat(custom_daily_expense) : undefined,
    }, windowDays);

    // Persist scenario rows
    const scenTag = label.replace(/[^a-z0-9_]/gi, '_').toLowerCase().slice(0, 50);
    await db.query(
      `DELETE FROM cashflow_simulations WHERE user_id=? AND scenario_tag=? AND simulation_date >= CURDATE()`,
      [userId, scenTag]
    );
    if (scenRows.length > 0) {
      const dbRows = scenRows.map(r => [
        userId, r.simulation_date, r.opening_balance, r.income,
        r.expenses, r.closing_balance, r.event_type,
        r.event_label, r.reference_id, r.risk_level, scenTag,
      ]);
      await db.query(
        `INSERT INTO cashflow_simulations
           (user_id, simulation_date, opening_balance, income, expenses,
            closing_balance, event_type, event_label, reference_id, risk_level, scenario_tag)
         VALUES ?`,
        [dbRows]
      );
    }

    // Comparison metrics
    const baseClose  = baseRows[baseRows.length - 1]?.closing_balance || 0;
    const scenClose  = scenRows[scenRows.length - 1]?.closing_balance || 0;
    const improvement = scenClose - baseClose;

    const baseMinBal = Math.min(...baseRows.map(r => r.closing_balance));
    const scenMinBal = Math.min(...scenRows.map(r => r.closing_balance));

    const baseHighRisk = baseRows.filter(r => r.risk_level === 'high').length;
    const scenHighRisk = scenRows.filter(r => r.risk_level === 'high').length;

    const baseTotalExp = baseRows.reduce((s, r) => s + r.expenses, 0);
    const scenTotalExp = scenRows.reduce((s, r) => s + r.expenses, 0);

    // Side-by-side timeline
    const comparison = baseRows.map((b, i) => {
      const s = scenRows[i];
      return {
        date:                    b.simulation_date,
        baseline_closing:        Math.round(b.closing_balance),
        scenario_closing:        Math.round(s?.closing_balance || 0),
        difference:              Math.round((s?.closing_balance || 0) - b.closing_balance),
        baseline_risk:           b.risk_level,
        scenario_risk:           s?.risk_level || 'low',
      };
    });

    res.json({
      scenario_label:    label,
      days:              windowDays,
      overrides_applied: {
        spend_reduction_pct:  parseFloat(spend_reduction_pct || 0),
        cancel_subscriptions: !!cancel_subscriptions,
        extra_sip:            parseFloat(extra_sip || 0),
        extra_income:         parseFloat(extra_income || 0),
      },
      baseline: {
        closing_balance:  Math.round(baseClose),
        min_balance:      Math.round(baseMinBal),
        total_expenses:   Math.round(baseTotalExp),
        high_risk_days:   baseHighRisk,
      },
      scenario: {
        closing_balance:  Math.round(scenClose),
        min_balance:      Math.round(scenMinBal),
        total_expenses:   Math.round(scenTotalExp),
        high_risk_days:   scenHighRisk,
      },
      impact: {
        balance_improvement:    Math.round(improvement),
        expense_reduction:      Math.round(baseTotalExp - scenTotalExp),
        risk_days_reduced:      baseHighRisk - scenHighRisk,
        min_balance_improvement: Math.round(scenMinBal - baseMinBal),
        verdict: improvement > 0
          ? `✅ This scenario improves your ${windowDays}-day balance by ₹${Math.round(improvement).toLocaleString('en-IN')}`
          : `⚠️ This scenario reduces your balance by ₹${Math.abs(Math.round(improvement)).toLocaleString('en-IN')}`,
      },
      comparison,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
