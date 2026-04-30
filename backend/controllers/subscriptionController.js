const db = require('../config/db');
const INR_LOCALE = 'en-IN';

const cycleToMonthly = (amount, cycle) => {
  const value = Number(amount || 0);
  if (cycle === 'weekly') return value * 4;
  if (cycle === 'quarterly') return value / 3;
  if (cycle === 'yearly') return value / 12;
  return value;
};

const scoreSubscription = (sub) => {
  const usageScore = Number(sub.usage_score || 0);
  const monthlyCost = cycleToMonthly(sub.amount, sub.billing_cycle);
  const costPerUse = usageScore > 0 ? monthlyCost / usageScore : monthlyCost;
  let status = 'active';
  let wasteReason = null;

  if (usageScore === 0) {
    status = 'unused';
    wasteReason = 'No usage recorded this cycle';
  } else if (costPerUse >= monthlyCost * 0.5 || costPerUse > 250) {
    status = 'inefficient';
    wasteReason = 'High cost per use';
  }

  return {
    usageScore,
    monthlyCost: Number(monthlyCost.toFixed(2)),
    costPerUse: Number(costPerUse.toFixed(2)),
    status,
    wasteReason
  };
};

const normalizeServiceName = (raw) => {
  if (!raw) return null;
  const text = String(raw).trim().toLowerCase();
  if (!text) return null;
  const cleaned = text
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.split(' ').slice(0, 3).join(' ');
};

const inferCategoryFromService = (name) => {
  const txt = (name || '').toLowerCase();
  if (/(netflix|prime|hotstar|youtube|spotify|jio|sonyliv)/.test(txt)) return 'streaming';
  if (/(gym|cult|fit|health)/.test(txt)) return 'fitness';
  if (/(dropbox|google one|icloud|microsoft|adobe|notion|chatgpt)/.test(txt)) return 'software';
  if (/(news|economist|mint|times)/.test(txt)) return 'news';
  if (/(xbox|steam|playstation)/.test(txt)) return 'gaming';
  if (/(aws|azure|gcp|cloud)/.test(txt)) return 'cloud';
  return 'other';
};

const pushNotification = async (userId, title, message, type = 'subscription_alert', priority = 'medium') => {
  await db.query(
    'INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)',
    [userId, title, message, type, priority]
  );
};

// POST /api/subscriptions
exports.addSubscription = async (req, res) => {
  try {
    const { service_name, category, amount, billing_cycle, next_debit_date, payment_method, upi_mandate_id } = req.body;
    const [result] = await db.query(
      `INSERT INTO subscriptions (user_id, service_name, category, amount, billing_cycle, next_debit_date, payment_method, upi_mandate_id)
       VALUES (?,?,?,?,?,?,?,?)`,
      [req.user.id, service_name, category || 'other', amount, billing_cycle || 'monthly', next_debit_date || null, payment_method || 'auto_debit', upi_mandate_id || null]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/subscriptions
exports.getSubscriptions = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM subscriptions WHERE user_id=? ORDER BY next_debit_date ASC', [req.user.id]);
    const today = new Date();
    const enriched = rows.map(s => {
      const lastUsed = s.last_used_date ? new Date(s.last_used_date) : null;
      const daysSinceUse = lastUsed ? Math.floor((today - lastUsed) / 86400000) : 999;
      const nextDebit = s.next_debit_date ? new Date(s.next_debit_date) : null;
      const daysUntilDebit = nextDebit ? Math.floor((nextDebit - today) / 86400000) : null;
      const scoring = scoreSubscription(s);
      return {
        ...s,
        days_since_use: daysSinceUse,
        days_until_debit: daysUntilDebit,
        is_unused: daysSinceUse > 30 || scoring.status === 'unused',
        optimizer_status: scoring.status,
        waste_reason: scoring.wasteReason,
        monthly_cost: scoring.monthlyCost,
        cost_per_use: Number((s.cost_per_use ?? scoring.costPerUse).toFixed(2))
      };
    });
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/subscriptions/summary
exports.getSummary = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM subscriptions WHERE user_id=? AND is_active=1', [req.user.id]);
    const total_monthly = rows.reduce((sum, s) => {
      if (s.billing_cycle === 'monthly') return sum + parseFloat(s.amount);
      if (s.billing_cycle === 'yearly') return sum + parseFloat(s.amount) / 12;
      if (s.billing_cycle === 'quarterly') return sum + parseFloat(s.amount) / 3;
      return sum;
    }, 0);
    const today = new Date();
    const unused = rows.filter(s => {
      const lastUsed = s.last_used_date ? new Date(s.last_used_date) : null;
      const scoring = scoreSubscription(s);
      return !lastUsed || Math.floor((today - lastUsed) / 86400000) > 30 || scoring.status === 'unused';
    });
    res.json({ total_active: rows.length, total_monthly: parseFloat(total_monthly.toFixed(2)), total_annual: parseFloat((total_monthly * 12).toFixed(2)), unused_count: unused.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// PUT /api/subscriptions/:id/used
exports.markUsed = async (req, res) => {
  try {
    await db.query(
      'UPDATE subscriptions SET last_used_date=CURDATE(), usage_score=COALESCE(usage_score,0)+1 WHERE id=? AND user_id=?',
      [req.params.id, req.user.id]
    );
    res.json({ message: 'Marked as used today.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/subscriptions/detect
exports.detectSubscriptions = async (req, res) => {
  try {
    const userId = req.user.id;
    const [candidates] = await db.query(
      `SELECT
        LOWER(COALESCE(NULLIF(TRIM(merchant_name), ''), NULLIF(TRIM(decoded_description), ''), NULLIF(TRIM(raw_description), ''))) AS service_raw,
        ROUND(AVG(amount), 2) AS avg_amount,
        MIN(transaction_date) AS first_seen,
        MAX(transaction_date) AS last_seen,
        COUNT(*) AS txn_count
      FROM transactions
      WHERE user_id = ?
        AND type = 'debit'
        AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 120 DAY)
        AND amount > 0
      GROUP BY service_raw
      HAVING service_raw IS NOT NULL
        AND service_raw <> ''
        AND txn_count >= 2
        AND TIMESTAMPDIFF(DAY, first_seen, last_seen) >= 25`,
      [userId]
    );

    let detected = 0;
    let updated = 0;
    for (const row of candidates) {
      const serviceName = normalizeServiceName(row.service_raw);
      if (!serviceName) continue;

      const [existing] = await db.query(
        'SELECT id FROM subscriptions WHERE user_id=? AND LOWER(service_name)=?',
        [userId, serviceName]
      );

      const amount = Number(row.avg_amount || 0);
      const nextDebit = new Date(row.last_seen);
      nextDebit.setDate(nextDebit.getDate() + 30);
      const nextDebitDate = nextDebit.toISOString().slice(0, 10);

      if (existing.length) {
        await db.query(
          `UPDATE subscriptions
           SET amount=?, billing_cycle='monthly', next_debit_date=?, auto_detected=1, updated_at=NOW()
           WHERE id=? AND user_id=?`,
          [amount, nextDebitDate, existing[0].id, userId]
        );
        updated += 1;
      } else {
        await db.query(
          `INSERT INTO subscriptions
           (user_id, service_name, category, amount, billing_cycle, next_debit_date, payment_method, auto_detected)
           VALUES (?,?,?,?,?,?,?,1)`,
          [userId, serviceName, inferCategoryFromService(serviceName), amount, 'monthly', nextDebitDate, 'auto_debit']
        );
        detected += 1;
      }
    }

    await db.query('UPDATE transactions SET is_subscription=1 WHERE user_id=? AND type=\'debit\'', [userId]);
    res.json({ detected, updated, scanned: candidates.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/subscriptions/dashboard
exports.getDashboard = async (req, res) => {
  try {
    const userId = req.user.id;
    const [rows] = await db.query(
      'SELECT * FROM subscriptions WHERE user_id=? ORDER BY is_active DESC, next_debit_date ASC',
      [userId]
    );

    let monthlyTotal = 0;
    let potentialSavings = 0;
    const subscriptions = rows.map((sub) => {
      const scoring = scoreSubscription(sub);
      const isPaused = !sub.is_active || sub.pause_requested;
      const record = {
        id: sub.id,
        service_name: sub.service_name,
        category: sub.category,
        amount: Number(sub.amount || 0),
        billing_cycle: sub.billing_cycle,
        next_debit_date: sub.next_debit_date,
        usage_score: scoring.usageScore,
        cost_per_use: Number((sub.cost_per_use ?? scoring.costPerUse).toFixed(2)),
        monthly_cost: scoring.monthlyCost,
        status: isPaused ? 'paused' : scoring.status,
        waste_reason: scoring.wasteReason,
        auto_detected: !!sub.auto_detected,
        is_active: !!sub.is_active,
        pause_requested: !!sub.pause_requested
      };
      monthlyTotal += record.monthly_cost;
      if (record.status === 'unused' || record.status === 'inefficient') {
        potentialSavings += record.monthly_cost;
      }
      return record;
    });

    const [activeMandatesRows] = await db.query(
      'SELECT COUNT(*) AS active_mandates FROM payment_mandates WHERE user_id=? AND status=\'active\'',
      [userId]
    );

    res.json({
      totals: {
        active_subscriptions: subscriptions.filter((s) => s.is_active).length,
        monthly_spend: Number(monthlyTotal.toFixed(2)),
        potential_savings: Number(potentialSavings.toFixed(2)),
        annual_projection: Number((monthlyTotal * 12).toFixed(2)),
        active_mandates: Number(activeMandatesRows[0]?.active_mandates || 0)
      },
      alerts: subscriptions
        .filter((s) => s.status === 'unused' || s.status === 'inefficient')
        .map((s) => ({
          subscription_id: s.id,
          service_name: s.service_name,
          status: s.status,
          message:
            s.status === 'unused'
              ? `You have not used ${s.service_name} this cycle. Save INR ${s.monthly_cost.toLocaleString(INR_LOCALE)} by pausing it.`
              : `${s.service_name} costs INR ${s.cost_per_use.toLocaleString(INR_LOCALE)} per use. Consider pausing or downgrading.`
        })),
      subscriptions
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/subscriptions/pause
exports.pauseSubscription = async (req, res) => {
  try {
    const userId = req.user.id;
    const subscriptionId = Number(req.body.subscription_id);
    const pauseUntil = req.body.pause_until || null;
    if (!subscriptionId) {
      return res.status(400).json({ error: 'subscription_id is required.' });
    }

    const [rows] = await db.query('SELECT * FROM subscriptions WHERE id=? AND user_id=?', [subscriptionId, userId]);
    if (!rows.length) return res.status(404).json({ error: 'Subscription not found.' });
    const subscription = rows[0];

    await db.query(
      `UPDATE subscriptions
       SET pause_requested=1, pause_request_sent_at=NOW(), is_active=0
       WHERE id=? AND user_id=?`,
      [subscriptionId, userId]
    );

    await db.query(
      `UPDATE payment_mandates
       SET status='paused',
           pause_until=COALESCE(?, DATE_ADD(CURDATE(), INTERVAL 30 DAY)),
           updated_at=NOW()
       WHERE user_id=? AND LOWER(service_name)=LOWER(?) AND status IN ('active','pending')`,
      [pauseUntil, userId, subscription.service_name]
    );

    await pushNotification(
      userId,
      `${subscription.service_name} paused`,
      `Auto-debit paused. You can save INR ${cycleToMonthly(subscription.amount, subscription.billing_cycle).toFixed(2)} this month.`,
      'subscription_alert',
      'high'
    );

    res.json({ message: 'Subscription paused and mandate updated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/subscriptions/resume
exports.resumeSubscription = async (req, res) => {
  try {
    const userId = req.user.id;
    const subscriptionId = Number(req.body.subscription_id);
    if (!subscriptionId) {
      return res.status(400).json({ error: 'subscription_id is required.' });
    }

    const [rows] = await db.query('SELECT * FROM subscriptions WHERE id=? AND user_id=?', [subscriptionId, userId]);
    if (!rows.length) return res.status(404).json({ error: 'Subscription not found.' });
    const subscription = rows[0];

    await db.query(
      `UPDATE subscriptions
       SET pause_requested=0, is_active=1, pause_request_sent_at=NULL, updated_at=NOW()
       WHERE id=? AND user_id=?`,
      [subscriptionId, userId]
    );

    await db.query(
      `UPDATE payment_mandates
       SET status='active', pause_until=NULL, resume_date=CURDATE(), updated_at=NOW()
       WHERE user_id=? AND LOWER(service_name)=LOWER(?)`,
      [userId, subscription.service_name]
    );

    await pushNotification(
      userId,
      `${subscription.service_name} resumed`,
      'Subscription resumed. Auto-debit is active again.',
      'subscription_alert',
      'medium'
    );

    res.json({ message: 'Subscription resumed successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/subscriptions/:id/pause-letter
exports.getPauseLetter = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT s.*, u.full_name, u.email FROM subscriptions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.user_id=?', [req.params.id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Subscription not found.' });
    const s = rows[0];
    const letter = `Subject: Request to Pause Subscription - ${s.service_name}

Dear ${s.service_name} Support Team,

I am writing to request a temporary pause on my subscription.

Account Details:
- Name: ${s.full_name}
- Email: ${s.email}
${s.upi_mandate_id ? `- UPI Mandate ID: ${s.upi_mandate_id}` : ''}

I would like to pause my ${s.billing_cycle} subscription of ₹${s.amount} effective immediately. Please cancel any upcoming auto-debit scheduled for ${s.next_debit_date || 'the next billing date'}.

I intend to resume the subscription at a later date. Please confirm the pause via email.

Thank you for your assistance.

Regards,
${s.full_name}`;

    await db.query('UPDATE subscriptions SET pause_requested=1, pause_request_sent_at=NOW() WHERE id=?', [s.id]);
    res.json({ letter });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// DELETE /api/subscriptions/:id
exports.deleteSubscription = async (req, res) => {
  try {
    await db.query('DELETE FROM subscriptions WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Subscription removed.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};