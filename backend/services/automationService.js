'use strict';
/**
 * Artha Sarvyan — Automation Rule Engine
 *
 * Evaluates user-defined automation rules against live data.
 * Fires actions: notify | create_decision | auto_execute
 */

const db = require('../config/db');

// ─── Ensure Tables ────────────────────────────────────────────────────────────
let _ready = false;
const ensureTables = async () => {
  if (_ready) return;

  await db.query(`
    CREATE TABLE IF NOT EXISTS automation_rules (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      user_id         INT NOT NULL,
      rule_type       ENUM(
        'low_balance','high_spending','unused_subscription',
        'tax_saving','fraud_detected'
      ) NOT NULL,
      title           VARCHAR(200) NOT NULL,
      condition_json  JSON NOT NULL,
      action_type     ENUM('notify','create_decision','auto_execute') NOT NULL DEFAULT 'notify',
      is_active       TINYINT(1) NOT NULL DEFAULT 1,
      reject_count    INT NOT NULL DEFAULT 0,
      last_triggered  TIMESTAMP NULL DEFAULT NULL,
      created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ar_user_active (user_id, is_active),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS automation_logs (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      user_id       INT NOT NULL,
      rule_id       INT NOT NULL,
      trigger_data  JSON NOT NULL,
      action_taken  VARCHAR(500) NOT NULL,
      status        ENUM('success','failed','skipped') NOT NULL DEFAULT 'success',
      created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_al_user (user_id),
      INDEX idx_al_rule (rule_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (rule_id) REFERENCES automation_rules(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  _ready = true;
};

// ─── Default rules seeded for new users ──────────────────────────────────────
const DEFAULT_RULES = [
  {
    rule_type:      'low_balance',
    title:          'Alert when balance drops below ₹5,000',
    condition_json: { threshold: 5000, operator: 'lt', field: 'projected_balance' },
    action_type:    'notify',
  },
  {
    rule_type:      'high_spending',
    title:          'Alert when spending exceeds 80% of income',
    condition_json: { threshold_pct: 80, operator: 'gt', field: 'spending_pct' },
    action_type:    'create_decision',
  },
  {
    rule_type:      'unused_subscription',
    title:          'Suggest cancel for subscriptions unused 30+ days',
    condition_json: { days_unused: 30, operator: 'gt', field: 'days_since_use' },
    action_type:    'create_decision',
  },
  {
    rule_type:      'tax_saving',
    title:          'Alert when 80C deduction is less than 50% utilized',
    condition_json: { threshold_pct: 50, operator: 'lt', field: '80c_utilization_pct' },
    action_type:    'notify',
  },
  {
    rule_type:      'fraud_detected',
    title:          'Alert on high-risk fraud score transaction',
    condition_json: { threshold: 60, operator: 'gte', field: 'fraud_score' },
    action_type:    'notify',
  },
];

const seedDefaultRules = async (userId) => {
  const [existing] = await db.query(
    'SELECT COUNT(*) AS cnt FROM automation_rules WHERE user_id=?', [userId]
  );
  if (parseInt(existing[0]?.cnt || 0) > 0) return;

  for (const rule of DEFAULT_RULES) {
    await db.query(
      `INSERT IGNORE INTO automation_rules
         (user_id, rule_type, title, condition_json, action_type)
       VALUES (?,?,?,?,?)`,
      [userId, rule.rule_type, rule.title,
       JSON.stringify(rule.condition_json), rule.action_type]
    ).catch(() => {});
  }
};

// ─── Log helper ───────────────────────────────────────────────────────────────
const logAction = async (userId, ruleId, triggerData, actionTaken, status = 'success') => {
  await db.query(
    `INSERT INTO automation_logs (user_id, rule_id, trigger_data, action_taken, status)
     VALUES (?,?,?,?,?)`,
    [userId, ruleId, JSON.stringify(triggerData), actionTaken, status]
  ).catch(() => {});
};

// ─── Notify helper ────────────────────────────────────────────────────────────
const notify = async (userId, title, message, type, priority, actionUrl = null) => {
  const [existing] = await db.query(
    `SELECT id FROM notifications
     WHERE user_id=? AND title=? AND DATE(created_at)=CURDATE()`,
    [userId, title]
  );
  if (existing.length) return false;
  await db.query(
    `INSERT INTO notifications (user_id, title, message, type, priority, action_url)
     VALUES (?,?,?,?,?,?)`,
    [userId, title, message, type, priority, actionUrl]
  );
  return true;
};

// ─── Create decision helper ───────────────────────────────────────────────────
const createDecision = async (userId, type, title, description, impact, confidence, urgency) => {
  const [existing] = await db.query(
    `SELECT id FROM financial_decisions
     WHERE user_id=? AND title=? AND status='suggested' AND DATE(created_at)=CURDATE()`,
    [userId, title]
  );
  if (existing.length) return false;
  const priority = impact * (confidence / 100) * ({ critical:4, high:3, medium:2, low:1 }[urgency] || 1);
  await db.query(
    `INSERT INTO financial_decisions
       (user_id, decision_type, title, description, impact_amount,
        confidence_score, priority_score, urgency, status, auto_executable)
     VALUES (?,?,?,?,?,?,?,'suggested',0)`,
    [userId, type, title, description, impact, confidence, priority, urgency]
  ).catch(() => {});
  return true;
};

// ─── RULE EVALUATORS ─────────────────────────────────────────────────────────

const evaluateLowBalance = async (userId, rule) => {
  const cond = rule.condition_json;
  const threshold = parseFloat(cond.threshold || 5000);

  const [rows] = await db.query(
    `SELECT MIN(closing_balance) AS min_bal
     FROM cashflow_projections
     WHERE user_id=? AND projection_date >= CURDATE()`,
    [userId]
  ).catch(() => [[{}]]);

  const minBal = parseFloat(rows[0]?.min_bal ?? 999999);
  if (minBal >= threshold) return null; // condition not met

  return {
    triggered: true,
    data: { min_balance: minBal, threshold },
    message: `Your projected balance will drop to ₹${Math.round(minBal).toLocaleString('en-IN')} — below your ₹${threshold.toLocaleString('en-IN')} threshold.`,
    impact: Math.round(threshold - minBal),
    urgency: minBal < 0 ? 'critical' : 'high',
  };
};

const evaluateHighSpending = async (userId, rule) => {
  const cond = rule.condition_json;
  const thresholdPct = parseFloat(cond.threshold_pct || 80);
  const month = new Date().toISOString().slice(0, 7);

  const [userRows] = await db.query('SELECT monthly_income FROM users WHERE id=?', [userId]);
  const income = parseFloat(userRows[0]?.monthly_income || 0);
  if (income <= 0) return null;

  const [spentRows] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
     WHERE user_id=? AND type='debit' AND status='success'
       AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
    [userId, month]
  );
  const spent = parseFloat(spentRows[0]?.total || 0);
  const pct   = (spent / income) * 100;

  if (pct < thresholdPct) return null;

  return {
    triggered: true,
    data: { spent, income, pct: Math.round(pct), threshold_pct: thresholdPct },
    message: `You've spent ${Math.round(pct)}% of your income this month (₹${Math.round(spent).toLocaleString('en-IN')} of ₹${income.toLocaleString('en-IN')}).`,
    impact: Math.round(spent - income * (thresholdPct / 100)),
    urgency: pct >= 100 ? 'critical' : pct >= 90 ? 'high' : 'medium',
  };
};

const evaluateUnusedSubscription = async (userId, rule) => {
  const cond = rule.condition_json;
  const daysThreshold = parseInt(cond.days_unused || 30);
  const today = new Date();

  const [subs] = await db.query(
    'SELECT * FROM subscriptions WHERE user_id=? AND is_active=1', [userId]
  );

  const unused = subs.filter(s => {
    const lastUsed = s.last_used_date ? new Date(s.last_used_date) : null;
    const days = lastUsed ? Math.floor((today - lastUsed) / 86400000) : 999;
    return days >= daysThreshold;
  });

  if (!unused.length) return null;

  const totalWaste = unused.reduce((s, sub) => {
    const m = sub.billing_cycle === 'yearly' ? parseFloat(sub.amount)/12
            : sub.billing_cycle === 'quarterly' ? parseFloat(sub.amount)/3
            : parseFloat(sub.amount);
    return s + m;
  }, 0);

  return {
    triggered: true,
    data: { unused_count: unused.length, monthly_waste: Math.round(totalWaste), services: unused.map(s => s.service_name) },
    message: `${unused.length} subscription(s) unused for ${daysThreshold}+ days, costing ₹${Math.round(totalWaste).toLocaleString('en-IN')}/month.`,
    impact: Math.round(totalWaste * 12),
    urgency: 'medium',
  };
};

const evaluateTaxSaving = async (userId, rule) => {
  const cond = rule.condition_json;
  const thresholdPct = parseFloat(cond.threshold_pct || 50);

  const [dedRows] = await db.query(
    `SELECT SUM(amount) AS total FROM tax_deductions
     WHERE user_id=? AND section='80C'`,
    [userId]
  ).catch(() => [[{}]]);

  const used80C = Math.min(parseFloat(dedRows[0]?.total || 0), 150000);
  const utilPct = (used80C / 150000) * 100;

  if (utilPct >= thresholdPct) return null;

  const remaining = 150000 - used80C;
  const [userRows] = await db.query('SELECT monthly_income FROM users WHERE id=?', [userId]);
  const income = parseFloat(userRows[0]?.monthly_income || 0);
  const marginalRate = income * 12 > 1000000 ? 0.30 : 0.20;
  const taxSaving = Math.round(remaining * marginalRate * 1.04);

  return {
    triggered: true,
    data: { used_80c: Math.round(used80C), remaining, utilization_pct: Math.round(utilPct) },
    message: `80C utilization is ${Math.round(utilPct)}%. Investing ₹${remaining.toLocaleString('en-IN')} more saves ₹${taxSaving.toLocaleString('en-IN')} in tax.`,
    impact: taxSaving,
    urgency: new Date().getMonth() >= 11 ? 'high' : 'medium',
  };
};

const evaluateFraudDetected = async (userId, rule) => {
  const cond = rule.condition_json;
  const threshold = parseInt(cond.threshold || 60);

  const [rows] = await db.query(
    `SELECT fs.score, fs.transaction_id, t.amount, t.decoded_description
     FROM fraud_scores fs
     JOIN transactions t ON t.id = fs.transaction_id
     WHERE fs.user_id=? AND fs.score >= ?
       AND fs.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
     ORDER BY fs.score DESC LIMIT 3`,
    [userId, threshold]
  ).catch(() => [[]]);

  if (!rows.length) return null;

  const top = rows[0];
  return {
    triggered: true,
    data: { count: rows.length, top_score: top.score, transaction_id: top.transaction_id, amount: parseFloat(top.amount) },
    message: `${rows.length} high-risk transaction(s) detected in last 24 hours. Top score: ${top.score}/100 for ₹${parseFloat(top.amount).toLocaleString('en-IN')}.`,
    impact: parseFloat(top.amount),
    urgency: top.score >= 80 ? 'critical' : 'high',
  };
};

const EVALUATORS = {
  low_balance:           evaluateLowBalance,
  high_spending:         evaluateHighSpending,
  unused_subscription:   evaluateUnusedSubscription,
  tax_saving:            evaluateTaxSaving,
  fraud_detected:        evaluateFraudDetected,
};

// ─── ACTION DISPATCHER ────────────────────────────────────────────────────────
const dispatchAction = async (userId, rule, result) => {
  const actionType = rule.action_type;

  if (actionType === 'notify') {
    const typeMap = {
      low_balance:         { type: 'budget_alert',       priority: 'high',   url: '/pages/cashflow.html' },
      high_spending:       { type: 'budget_alert',       priority: 'high',   url: '/pages/transactions.html' },
      unused_subscription: { type: 'subscription_alert', priority: 'medium', url: '/pages/subscriptions.html' },
      tax_saving:          { type: 'general',            priority: 'medium', url: '/pages/investments.html' },
      fraud_detected:      { type: 'fraud_alert',        priority: 'critical', url: '/pages/fraud.html' },
    };
    const meta = typeMap[rule.rule_type] || { type: 'general', priority: 'medium', url: null };
    const sent = await notify(userId, rule.title, result.message, meta.type, meta.priority, meta.url);
    return sent ? 'notification_sent' : 'notification_skipped_dedup';
  }

  if (actionType === 'create_decision') {
    const decisionTypeMap = {
      low_balance:         'save_money',
      high_spending:       'reduce_spending',
      unused_subscription: 'cancel_subscription',
      tax_saving:          'tax_saving',
      fraud_detected:      'fraud_alert_action',
    };
    const created = await createDecision(
      userId,
      decisionTypeMap[rule.rule_type] || 'save_money',
      rule.title,
      result.message,
      result.impact || 0,
      75,
      result.urgency || 'medium'
    );
    return created ? 'decision_created' : 'decision_skipped_dedup';
  }

  if (actionType === 'auto_execute') {
    // Only safe auto-executions: pause unused subscriptions
    if (rule.rule_type === 'unused_subscription' && result.data?.services?.length) {
      const [subs] = await db.query(
        `SELECT id FROM subscriptions WHERE user_id=? AND service_name IN (?) AND is_active=1`,
        [userId, result.data.services]
      ).catch(() => [[]]);
      for (const sub of subs) {
        await db.query(
          'UPDATE subscriptions SET pause_requested=1, pause_request_sent_at=NOW() WHERE id=?',
          [sub.id]
        ).catch(() => {});
      }
      await notify(userId, `Auto-paused ${result.data.services.length} subscription(s)`,
        result.message, 'subscription_alert', 'medium', '/pages/subscriptions.html');
      return `auto_executed: paused ${subs.length} subscription(s)`;
    }
    // For other types, fall back to creating a decision
    await createDecision(userId, 'save_money', rule.title, result.message,
      result.impact || 0, 75, result.urgency || 'medium');
    return 'auto_execute_fallback_decision_created';
  }

  return 'no_action';
};

// ─── MAIN: Evaluate all rules for a user ─────────────────────────────────────
const evaluateRules = async (userId) => {
  await ensureTables();
  await seedDefaultRules(userId);

  const [rules] = await db.query(
    `SELECT * FROM automation_rules
     WHERE user_id=? AND is_active=1 AND reject_count < 5
     ORDER BY created_at ASC`,
    [userId]
  );

  let triggered = 0;
  let actioned  = 0;

  for (const rule of rules) {
    try {
      const evaluator = EVALUATORS[rule.rule_type];
      if (!evaluator) continue;

      const result = await evaluator(userId, rule);
      if (!result) continue; // condition not met

      triggered++;

      // Check if same rule already fired today
      const [recentLog] = await db.query(
        `SELECT id FROM automation_logs
         WHERE rule_id=? AND DATE(created_at)=CURDATE() AND status='success'`,
        [rule.id]
      );
      if (recentLog.length) continue; // already fired today

      const actionTaken = await dispatchAction(userId, rule, result);

      await logAction(userId, rule.id, result.data, actionTaken, 'success');
      await db.query(
        'UPDATE automation_rules SET last_triggered=NOW() WHERE id=?', [rule.id]
      );

      actioned++;
    } catch (ruleErr) {
      await logAction(userId, rule.id, {}, ruleErr.message, 'failed');
    }
  }

  return { rules_evaluated: rules.length, triggered, actioned };
};

// ─── Non-blocking trigger ─────────────────────────────────────────────────────
const triggerEvaluation = (userId) => {
  evaluateRules(userId).catch(err =>
    console.error('[AutomationEngine] failed for user', userId, ':', err.message)
  );
};

module.exports = { evaluateRules, triggerEvaluation, ensureTables, seedDefaultRules };
