'use strict';
/**
 * FINLIFE — Financial Decision Engine
 *
 * Pulls from all data sources, generates ranked decisions,
 * stores in financial_decisions table.
 *
 * Decision types:
 *  save_money | reduce_spending | cancel_subscription |
 *  invest_more | tax_saving | fraud_alert_action
 */

const db = require('../config/db');

// ─── Ensure Table ─────────────────────────────────────────────────────────────
let _tableReady = false;
const ensureTable = async () => {
  if (_tableReady) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS financial_decisions (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      user_id          INT NOT NULL,
      decision_type    ENUM(
        'save_money','reduce_spending','cancel_subscription',
        'invest_more','tax_saving','fraud_alert_action'
      ) NOT NULL,
      title            VARCHAR(200) NOT NULL,
      description      TEXT NOT NULL,
      impact_amount    DECIMAL(15,2) NOT NULL DEFAULT 0,
      confidence_score INT NOT NULL DEFAULT 50,
      priority_score   DECIMAL(15,4) NOT NULL DEFAULT 0,
      urgency          ENUM('low','medium','high','critical') NOT NULL DEFAULT 'medium',
      status           ENUM('suggested','accepted','rejected','auto_executed') NOT NULL DEFAULT 'suggested',
      auto_executable  TINYINT(1) NOT NULL DEFAULT 0,
      reference_type   VARCHAR(50) DEFAULT NULL,
      reference_id     INT DEFAULT NULL,
      created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_fd_user_status (user_id, status),
      INDEX idx_fd_user_type   (user_id, decision_type),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  _tableReady = true;
};

// ─── Priority Score Formula ───────────────────────────────────────────────────
// priority = impact_amount × (confidence/100) × urgency_multiplier
const URGENCY_WEIGHT = { critical: 4, high: 3, medium: 2, low: 1 };
const calcPriority = (impact, confidence, urgency) =>
  impact * (confidence / 100) * (URGENCY_WEIGHT[urgency] || 1);

// ─── Helper: insert or skip duplicate decision ────────────────────────────────
const insertDecision = async (userId, d) => {
  // Skip if same title already suggested today (dedup)
  const [existing] = await db.query(
    `SELECT id FROM financial_decisions
     WHERE user_id=? AND title=? AND status='suggested'
       AND DATE(created_at)=CURDATE()`,
    [userId, d.title]
  );
  if (existing.length) return null;

  const priority = calcPriority(d.impact_amount, d.confidence_score, d.urgency);
  const [result] = await db.query(
    `INSERT INTO financial_decisions
       (user_id, decision_type, title, description, impact_amount,
        confidence_score, priority_score, urgency, status,
        auto_executable, reference_type, reference_id)
     VALUES (?,?,?,?,?,?,?,?,'suggested',?,?,?)`,
    [userId, d.decision_type, d.title, d.description,
     d.impact_amount, d.confidence_score, priority, d.urgency,
     d.auto_executable ? 1 : 0,
     d.reference_type || null, d.reference_id || null]
  );
  return result.insertId;
};

// ─── MODULE A: Spending Optimization ─────────────────────────────────────────
const analyzeSpending = async (userId, income) => {
  const decisions = [];
  const month = new Date().toISOString().slice(0, 7);

  // Category spending this month
  const [catRows] = await db.query(
    `SELECT category, SUM(amount) AS total
     FROM transactions
     WHERE user_id=? AND type='debit' AND status='success'
       AND DATE_FORMAT(transaction_date,'%Y-%m')=?
     GROUP BY category ORDER BY total DESC`,
    [userId, month]
  );

  // Last 3-month averages per category
  const [avgRows] = await db.query(
    `SELECT category, AVG(monthly_total) AS avg_monthly FROM (
       SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS mon,
              category, SUM(amount) AS monthly_total
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
       GROUP BY mon, category
     ) t GROUP BY category`,
    [userId]
  );
  const avgMap = {};
  avgRows.forEach(r => { avgMap[r.category] = parseFloat(r.avg_monthly); });

  for (const row of catRows) {
    const current = parseFloat(row.total);
    const avg     = avgMap[row.category] || current;
    const spike   = avg > 0 ? (current - avg) / avg : 0;

    // Spike > 40% above average
    if (spike > 0.4 && current > 1000) {
      const excess = Math.round(current - avg);
      decisions.push({
        decision_type: 'reduce_spending',
        title: `Reduce ${row.category} spending`,
        description: `Your ${row.category} spending (₹${Math.round(current).toLocaleString('en-IN')}) is ${Math.round(spike * 100)}% above your 3-month average (₹${Math.round(avg).toLocaleString('en-IN')}). Cutting back saves ₹${excess.toLocaleString('en-IN')} this month.`,
        impact_amount: excess,
        confidence_score: 80,
        urgency: spike > 1 ? 'high' : 'medium',
        auto_executable: false,
        reference_type: 'category',
      });
    }

    // Food > 25% of income
    if (row.category === 'food' && income > 0 && current > income * 0.25) {
      const saving = Math.round(current * 0.2);
      decisions.push({
        decision_type: 'reduce_spending',
        title: 'Cut food delivery expenses',
        description: `Food spending ₹${Math.round(current).toLocaleString('en-IN')} is ${Math.round((current/income)*100)}% of income. Cooking at home 3 days/week could save ₹${saving.toLocaleString('en-IN')}/month.`,
        impact_amount: saving,
        confidence_score: 75,
        urgency: 'medium',
        auto_executable: false,
      });
    }

    // Shopping > 20% of income
    if (row.category === 'shopping' && income > 0 && current > income * 0.20) {
      const saving = Math.round(current * 0.25);
      decisions.push({
        decision_type: 'save_money',
        title: 'Apply 24-hour rule for shopping',
        description: `Shopping spend ₹${Math.round(current).toLocaleString('en-IN')} this month. Waiting 24 hours before non-essential purchases typically reduces impulse buys by 25% — saving ₹${saving.toLocaleString('en-IN')}.`,
        impact_amount: saving,
        confidence_score: 70,
        urgency: 'medium',
        auto_executable: false,
      });
    }
  }

  // Post-salary overspend (first 5 days)
  const [postSalary] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
     WHERE user_id=? AND type='debit' AND status='success'
       AND DAY(transaction_date) <= 5
       AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
    [userId, month]
  );
  const postSpend = parseFloat(postSalary[0]?.total || 0);
  if (income > 0 && postSpend > income * 0.35 && new Date().getDate() <= 10) {
    decisions.push({
      decision_type: 'save_money',
      title: 'High post-salary spending detected',
      description: `You spent ₹${Math.round(postSpend).toLocaleString('en-IN')} in the first 5 days — ${Math.round((postSpend/income)*100)}% of income. Set a daily limit of ₹${Math.round(income/30).toLocaleString('en-IN')} for the rest of the month.`,
      impact_amount: Math.round(postSpend * 0.3),
      confidence_score: 85,
      urgency: 'high',
      auto_executable: false,
    });
  }

  return decisions;
};

// ─── MODULE B: Subscription Optimization ─────────────────────────────────────
const analyzeSubscriptions = async (userId, income) => {
  const decisions = [];
  const today = new Date();

  const [subs] = await db.query(
    'SELECT * FROM subscriptions WHERE user_id=? AND is_active=1',
    [userId]
  );

  let totalMonthly = 0;
  for (const sub of subs) {
    const monthly = sub.billing_cycle === 'yearly'    ? parseFloat(sub.amount) / 12
                  : sub.billing_cycle === 'quarterly' ? parseFloat(sub.amount) / 3
                  : parseFloat(sub.amount);
    totalMonthly += monthly;

    const lastUsed   = sub.last_used_date ? new Date(sub.last_used_date) : null;
    const daysUnused = lastUsed ? Math.floor((today - lastUsed) / 86400000) : 999;

    // Unused > 30 days → cancel
    if (daysUnused > 30) {
      decisions.push({
        decision_type: 'cancel_subscription',
        title: `Cancel ${sub.service_name}`,
        description: `${sub.service_name} hasn't been used in ${daysUnused === 999 ? 'a long time' : daysUnused + ' days'} and costs ₹${Math.round(monthly).toLocaleString('en-IN')}/month. Cancelling saves ₹${Math.round(monthly * 12).toLocaleString('en-IN')}/year.`,
        impact_amount: Math.round(monthly * 12),
        confidence_score: daysUnused > 60 ? 90 : 75,
        urgency: daysUnused > 60 ? 'high' : 'medium',
        auto_executable: true,
        reference_type: 'subscription',
        reference_id: sub.id,
      });
    }
    // Unused 14-30 days → pause
    else if (daysUnused > 14 && daysUnused <= 30) {
      decisions.push({
        decision_type: 'cancel_subscription',
        title: `Pause ${sub.service_name} for 1 month`,
        description: `${sub.service_name} hasn't been used in ${daysUnused} days. Pausing for 1 month saves ₹${Math.round(monthly).toLocaleString('en-IN')}.`,
        impact_amount: Math.round(monthly),
        confidence_score: 65,
        urgency: 'low',
        auto_executable: false,
        reference_type: 'subscription',
        reference_id: sub.id,
      });
    }
  }

  // Total subscriptions > 15% of income
  if (income > 0 && totalMonthly > income * 0.15) {
    decisions.push({
      decision_type: 'reduce_spending',
      title: 'Subscriptions exceed safe limit',
      description: `Your subscriptions cost ₹${Math.round(totalMonthly).toLocaleString('en-IN')}/month — ${Math.round((totalMonthly/income)*100)}% of income (recommended max: 15%). Review and cancel at least 1-2 services.`,
      impact_amount: Math.round(totalMonthly - income * 0.10),
      confidence_score: 85,
      urgency: 'high',
      auto_executable: false,
    });
  }

  return decisions;
};

// ─── MODULE C: Cash Flow Protection ──────────────────────────────────────────
const analyzeCashFlow = async (userId, income) => {
  const decisions = [];

  // Check cashflow_projections for upcoming negative balance
  const [riskRows] = await db.query(
    `SELECT MIN(closing_balance) AS min_bal,
            MIN(CASE WHEN closing_balance < 0 THEN projection_date END) AS first_neg,
            COUNT(CASE WHEN risk_level='high' THEN 1 END) AS high_days
     FROM cashflow_projections
     WHERE user_id=? AND projection_date >= CURDATE()`,
    [userId]
  ).catch(() => [[{}]]);

  const minBal   = parseFloat(riskRows[0]?.min_bal || 0);
  const firstNeg = riskRows[0]?.first_neg;
  const highDays = parseInt(riskRows[0]?.high_days || 0);

  if (firstNeg) {
    const daysUntil = Math.ceil((new Date(firstNeg) - new Date()) / (1000 * 60 * 60 * 24));
    decisions.push({
      decision_type: 'save_money',
      title: `Balance goes negative in ${daysUntil} day(s)`,
      description: `Your projected balance will go negative on ${firstNeg}. Delay non-essential spending and avoid large purchases until your next salary.`,
      impact_amount: Math.abs(minBal),
      confidence_score: 90,
      urgency: daysUntil <= 3 ? 'critical' : 'high',
      auto_executable: false,
    });
  } else if (minBal < 5000 && minBal >= 0) {
    decisions.push({
      decision_type: 'save_money',
      title: 'Low balance warning in next 30 days',
      description: `Your balance will drop to ₹${Math.round(minBal).toLocaleString('en-IN')} in the next 30 days. Reduce discretionary spending this week to maintain a buffer.`,
      impact_amount: Math.round(5000 - minBal),
      confidence_score: 80,
      urgency: 'medium',
      auto_executable: false,
    });
  }

  return decisions;
};

// ─── MODULE D: Tax Optimization ──────────────────────────────────────────────
const analyzeTax = async (userId, income) => {
  const decisions = [];

  // Pull from tax_profiles if exists
  const [taxRows] = await db.query(
    `SELECT regime, total_deductions, estimated_tax, taxable_income
     FROM tax_profiles WHERE user_id=? ORDER BY last_updated DESC LIMIT 1`,
    [userId]
  ).catch(() => [[]]);

  const annualIncome = income * 12;
  const marginalRate = annualIncome > 1000000 ? 0.30 : annualIncome > 500000 ? 0.20 : 0.05;

  // Get current 80C usage from tax_deductions
  const [dedRows] = await db.query(
    `SELECT section, SUM(amount) AS total
     FROM tax_deductions WHERE user_id=?
     GROUP BY section`,
    [userId]
  ).catch(() => [[]]);

  const dedMap = {};
  dedRows.forEach(r => { dedMap[r.section] = parseFloat(r.total); });

  const used80C   = Math.min(dedMap['80C']   || 0, 150000);
  const used80D   = Math.min(dedMap['80D']   || 0, 25000);
  const used80CCD = Math.min(dedMap['80CCD'] || 0, 50000);

  const rem80C   = 150000 - used80C;
  const rem80D   = 25000  - used80D;
  const rem80CCD = 50000  - used80CCD;

  if (rem80C > 5000) {
    const saving = Math.round(rem80C * marginalRate * 1.04);
    decisions.push({
      decision_type: 'tax_saving',
      title: `Invest ₹${rem80C.toLocaleString('en-IN')} in 80C to save ₹${saving.toLocaleString('en-IN')} tax`,
      description: `You've used ₹${used80C.toLocaleString('en-IN')} of ₹1,50,000 80C limit. Investing ₹${rem80C.toLocaleString('en-IN')} in ELSS or PPF saves ₹${saving.toLocaleString('en-IN')} in tax this year.`,
      impact_amount: saving,
      confidence_score: 90,
      urgency: new Date().getMonth() >= 11 ? 'critical' : 'medium', // urgent in Jan-Mar
      auto_executable: false,
    });
  }

  if (rem80D > 2000) {
    const saving = Math.round(rem80D * marginalRate * 1.04);
    decisions.push({
      decision_type: 'tax_saving',
      title: `Buy health insurance to save ₹${saving.toLocaleString('en-IN')} tax`,
      description: `₹${rem80D.toLocaleString('en-IN')} remaining in 80D health insurance deduction. Buying a health plan saves ₹${saving.toLocaleString('en-IN')} in tax and provides coverage.`,
      impact_amount: saving,
      confidence_score: 85,
      urgency: 'medium',
      auto_executable: false,
    });
  }

  if (rem80CCD > 5000) {
    const saving = Math.round(rem80CCD * marginalRate * 1.04);
    decisions.push({
      decision_type: 'tax_saving',
      title: `Invest ₹${rem80CCD.toLocaleString('en-IN')} in NPS for extra deduction`,
      description: `NPS gives ₹50,000 additional deduction over 80C. Investing ₹${rem80CCD.toLocaleString('en-IN')} saves ₹${saving.toLocaleString('en-IN')} in tax.`,
      impact_amount: saving,
      confidence_score: 80,
      urgency: 'low',
      auto_executable: false,
    });
  }

  // Regime switch suggestion
  if (taxRows.length) {
    const tp = taxRows[0];
    const currentTax = parseFloat(tp.estimated_tax || 0);
    // Estimate other regime tax
    const stdNew = 75000;
    const newTaxable = Math.max(0, annualIncome - stdNew);
    let newTax = 0;
    if (newTaxable > 1500000)      newTax = 150000 + (newTaxable - 1500000) * 0.30;
    else if (newTaxable > 1200000) newTax = 90000  + (newTaxable - 1200000) * 0.20;
    else if (newTaxable > 900000)  newTax = 45000  + (newTaxable - 900000)  * 0.15;
    else if (newTaxable > 600000)  newTax = 15000  + (newTaxable - 600000)  * 0.10;
    else if (newTaxable > 300000)  newTax = (newTaxable - 300000) * 0.05;
    if (newTaxable <= 700000) newTax = 0;
    newTax = newTax * 1.04;

    const saving = Math.round(Math.abs(currentTax - newTax));
    const betterRegime = currentTax <= newTax ? 'old' : 'new';
    if (betterRegime !== tp.regime && saving > 2000) {
      decisions.push({
        decision_type: 'tax_saving',
        title: `Switch to ${betterRegime} regime to save ₹${saving.toLocaleString('en-IN')}`,
        description: `You are on the ${tp.regime} regime paying ₹${Math.round(currentTax).toLocaleString('en-IN')} tax. Switching to ${betterRegime} regime saves ₹${saving.toLocaleString('en-IN')}.`,
        impact_amount: saving,
        confidence_score: 88,
        urgency: 'medium',
        auto_executable: false,
      });
    }
  }

  return decisions;
};

// ─── MODULE E: Investment Guidance ───────────────────────────────────────────
const analyzeInvestments = async (userId, income) => {
  const decisions = [];

  const [invRows] = await db.query(
    `SELECT investment_type, SUM(amount_invested) AS total,
            AVG(profit_loss_percent) AS avg_return
     FROM investments WHERE user_id=? AND status='active'
     GROUP BY investment_type`,
    [userId]
  );

  const [user] = await db.query(
    'SELECT monthly_investment_target FROM users WHERE id=?', [userId]
  );
  const target = parseFloat(user[0]?.monthly_investment_target || 0);

  // Check this month's actual investment
  const month = new Date().toISOString().slice(0, 7);
  const [actualInv] = await db.query(
    `SELECT COALESCE(SUM(amount_invested),0) AS total FROM investments
     WHERE user_id=? AND DATE_FORMAT(investment_date,'%Y-%m')=?`,
    [userId, month]
  );
  const actualInvested = parseFloat(actualInv[0]?.total || 0);

  // Under-investing vs target
  if (target > 0 && actualInvested < target * 0.5 && new Date().getDate() > 15) {
    const gap = Math.round(target - actualInvested);
    decisions.push({
      decision_type: 'invest_more',
      title: `Invest ₹${gap.toLocaleString('en-IN')} to meet monthly target`,
      description: `You've invested ₹${Math.round(actualInvested).toLocaleString('en-IN')} of your ₹${Math.round(target).toLocaleString('en-IN')} monthly target. Invest ₹${gap.toLocaleString('en-IN')} before month-end to stay on track.`,
      impact_amount: gap,
      confidence_score: 85,
      urgency: 'high',
      auto_executable: false,
    });
  }

  // No ELSS investment (missing tax-saving investment)
  const hasELSS = invRows.some(r => ['elss','mutual_fund','sip'].includes(r.investment_type?.toLowerCase()));
  if (!hasELSS && income > 30000) {
    decisions.push({
      decision_type: 'invest_more',
      title: 'Start ELSS SIP for tax saving + wealth creation',
      description: `You have no ELSS investments. Starting a ₹${Math.round(Math.min(5000, income * 0.05)).toLocaleString('en-IN')}/month ELSS SIP saves tax under 80C and builds wealth at 12-15% p.a.`,
      impact_amount: Math.round(Math.min(5000, income * 0.05) * 12 * 0.3),
      confidence_score: 80,
      urgency: 'medium',
      auto_executable: false,
    });
  }

  // Portfolio concentration risk
  if (invRows.length === 1 && parseFloat(invRows[0]?.total || 0) > 50000) {
    decisions.push({
      decision_type: 'invest_more',
      title: 'Diversify your investment portfolio',
      description: `All your investments are in ${invRows[0].investment_type}. Diversifying across equity, debt, and gold reduces risk and improves long-term returns.`,
      impact_amount: 0,
      confidence_score: 75,
      urgency: 'low',
      auto_executable: false,
    });
  }

  return decisions;
};

// ─── MODULE F: Fraud Response ─────────────────────────────────────────────────
const analyzeFraud = async (userId) => {
  const decisions = [];

  const [fraudRows] = await db.query(
    `SELECT fs.*, t.amount, t.decoded_description, t.category
     FROM fraud_scores fs
     JOIN transactions t ON t.id = fs.transaction_id
     WHERE fs.user_id=? AND fs.risk_level='high'
       AND fs.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
     ORDER BY fs.score DESC LIMIT 5`,
    [userId]
  ).catch(() => [[]]);

  for (const row of fraudRows) {
    decisions.push({
      decision_type: 'fraud_alert_action',
      title: `Review suspicious transaction: ₹${parseFloat(row.amount).toLocaleString('en-IN')}`,
      description: `Transaction "${row.decoded_description}" (₹${parseFloat(row.amount).toLocaleString('en-IN')}) has a fraud score of ${row.score}/100. Review and mark as fraud if unrecognized.`,
      impact_amount: parseFloat(row.amount),
      confidence_score: row.score,
      urgency: row.score >= 75 ? 'critical' : 'high',
      auto_executable: false,
      reference_type: 'transaction',
      reference_id: row.transaction_id,
    });
  }

  return decisions;
};

// ─── MAIN ENGINE ──────────────────────────────────────────────────────────────

/**
 * Run all modules for a user, insert new decisions, return count.
 */
const runDecisionEngine = async (userId) => {
  await ensureTable();

  const [userRows] = await db.query(
    'SELECT monthly_income FROM users WHERE id=?', [userId]
  );
  const income = parseFloat(userRows[0]?.monthly_income || 0);

  // Run all modules in parallel
  const [spending, subscriptions, cashflow, tax, investments, fraud] = await Promise.all([
    analyzeSpending(userId, income),
    analyzeSubscriptions(userId, income),
    analyzeCashFlow(userId, income),
    analyzeTax(userId, income),
    analyzeInvestments(userId, income),
    analyzeFraud(userId),
  ]);

  const allDecisions = [
    ...spending, ...subscriptions, ...cashflow,
    ...tax, ...investments, ...fraud,
  ];

  // Insert non-duplicate decisions
  let inserted = 0;
  for (const d of allDecisions) {
    const id = await insertDecision(userId, d);
    if (id) inserted++;
  }

  return { generated: allDecisions.length, inserted };
};

// ─── Non-blocking trigger ─────────────────────────────────────────────────────
const triggerEngine = (userId) => {
  runDecisionEngine(userId).catch(err =>
    console.error('[DecisionEngine] failed for user', userId, ':', err.message)
  );
};

module.exports = { runDecisionEngine, triggerEngine, ensureTable };
