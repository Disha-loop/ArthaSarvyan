/**
 * Starter Plan Features Controller (₹99/month)
 *
 * Features:
 * 1. transactions.anomaly_detection    — detect unusual spending vs 4-week average
 * 2. transactions.anomaly_explanation  — AI explains the anomaly in plain English
 * 3. payments.smart_split_links        — generate split payment link + track unpaid
 * 4. subscriptions.renewal_reminders   — list subscriptions due in next 3 days
 * 5. rewards.expiry_alerts             — rewards expiring in 7 days with value at stake
 * 6. fraud.suspicious_alert            — flag transactions > 3x category average
 * 7. insights.monthly_report           — AI 3-sentence monthly summary
 * 8. loans.emi_planner                 — 12-month EMI calendar
 * 9. gifts.gift_history                — gift history with net balance per person
 * 10. tax.ca_export                    — CA-friendly CSV export
 */

const db  = require('../config/db');
const { askGemini } = require('../utils/aiService');

// ── 1 & 2. GET /api/starter/anomalies ────────────────────────────────────────
// Detects categories where this week's spend > 4-week average + AI explanation
exports.getAnomalies = async (req, res) => {
  try {
    // This week's spending by category
    const [thisWeek] = await db.query(
      `SELECT category, SUM(amount) AS total
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
       GROUP BY category`,
      [req.user.id]
    );

    // 4-week average by category (excluding this week)
    const [avgWeeks] = await db.query(
      `SELECT category, SUM(amount)/4 AS weekly_avg
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date BETWEEN DATE_SUB(CURDATE(), INTERVAL 35 DAY)
                                  AND DATE_SUB(CURDATE(), INTERVAL 7 DAY)
       GROUP BY category`,
      [req.user.id]
    );

    const avgMap = {};
    for (const row of avgWeeks) avgMap[row.category] = parseFloat(row.weekly_avg);

    const anomalies = [];
    for (const row of thisWeek) {
      const avg = avgMap[row.category] || 0;
      const spent = parseFloat(row.total);
      const excess = spent - avg;
      if (avg > 0 && excess > avg * 0.5) { // >50% above average = anomaly
        anomalies.push({
          category:   row.category,
          this_week:  spent,
          avg_week:   parseFloat(avg.toFixed(2)),
          excess:     parseFloat(excess.toFixed(2)),
          excess_pct: Math.round((excess / avg) * 100),
        });
      }
    }

    if (!anomalies.length) {
      return res.json({ anomalies: [], message: 'No spending anomalies detected this week. Great job!' });
    }

    // AI explanation (uses aiRateLimit middleware upstream)
    let explanation = null;
    if (req.user.plan === 'starter' || req.user.plan === 'plus' || req.user.plan === 'pro') {
      try {
        const prompt = `A user has these spending anomalies this week vs their 4-week average: ${JSON.stringify(anomalies)}. Write 2-3 plain English sentences explaining what happened and one practical tip. Be specific about categories and amounts.`;
        explanation = await askGemini('You are a personal finance advisor. Be concise and friendly.', prompt);
      } catch (e) {
        explanation = anomalies.map(a =>
          `You spent ₹${a.this_week.toLocaleString('en-IN')} on ${a.category} this week — ₹${a.excess.toLocaleString('en-IN')} (${a.excess_pct}%) above your usual average.`
        ).join(' ');
      }
    }

    res.json({ anomalies, explanation, week_start: new Date(Date.now() - 7*86400000).toISOString().slice(0,10) });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 3. POST /api/starter/split-link ──────────────────────────────────────────
// Generate a split payment link and track who owes what
exports.createSplitLink = async (req, res) => {
  try {
    const { total_amount, description, participants } = req.body;
    // participants: [{ name, email?, phone? }]
    if (!total_amount || !participants?.length) {
      return res.status(400).json({ error: 'total_amount and participants are required.' });
    }

    const perPerson = parseFloat(total_amount) / participants.length;
    const referenceId = `split_${req.user.id}_${Date.now()}`;

    const upiId   = process.env.FINLIFE_UPI_ID || 'finlife@upi';
    const upiName = process.env.FINLIFE_UPI_NAME || 'FINLIFE';
    const note    = encodeURIComponent(description || 'Split payment');

    const splits = participants.map(p => ({
      name:       p.name,
      amount:     parseFloat(perPerson.toFixed(2)),
      payment_link: `upi://pay?pa=${upiId}&pn=${encodeURIComponent(upiName)}&am=${perPerson.toFixed(2)}&cu=INR&tn=${note}&tr=${referenceId}`,
      qr_url:     `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(`upi://pay?pa=${upiId}&pn=${encodeURIComponent(upiName)}&am=${perPerson.toFixed(2)}&cu=INR&tn=${note}&tr=${referenceId}`)}`,
      status:     'unpaid',
    }));

    res.json({
      reference_id:  referenceId,
      total_amount:  parseFloat(total_amount),
      per_person:    parseFloat(perPerson.toFixed(2)),
      description,
      participants:  splits,
      reminder_note: 'Share the payment link or QR with each participant. Follow up in 3 days if unpaid.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 4. GET /api/starter/renewal-reminders ────────────────────────────────────
exports.getRenewalReminders = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT * FROM subscriptions
       WHERE user_id=? AND is_active=1
         AND next_debit_date IS NOT NULL
         AND next_debit_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)
       ORDER BY next_debit_date ASC`,
      [req.user.id]
    );

    const today = new Date();
    const enriched = rows.map(s => {
      const days = Math.ceil((new Date(s.next_debit_date) - today) / 86400000);
      return {
        ...s,
        days_until_debit: days,
        urgency: days <= 1 ? 'today' : days <= 3 ? 'soon' : 'upcoming',
      };
    });

    res.json({
      count:   enriched.length,
      reminders: enriched,
      total_due: enriched.reduce((s, r) => s + parseFloat(r.amount), 0).toFixed(2),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 5. GET /api/starter/reward-expiry ────────────────────────────────────────
exports.getRewardExpiryAlerts = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT * FROM rewards
       WHERE user_id=? AND status='pending'
         AND expiry_date IS NOT NULL
         AND expiry_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)
       ORDER BY expiry_date ASC`,
      [req.user.id]
    );

    const today = new Date();
    const enriched = rows.map(r => ({
      ...r,
      days_left:    Math.ceil((new Date(r.expiry_date) - today) / 86400000),
      value_at_risk: parseFloat(r.amount),
    }));

    const totalAtRisk = enriched.reduce((s, r) => s + r.value_at_risk, 0);

    res.json({
      count:        enriched.length,
      total_at_risk: parseFloat(totalAtRisk.toFixed(2)),
      rewards:      enriched,
      message:      enriched.length
        ? `You have ₹${totalAtRisk.toFixed(2)} in rewards expiring within 7 days. Redeem them before they're gone!`
        : 'No rewards expiring in the next 7 days.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 6. GET /api/starter/suspicious-transactions ───────────────────────────────
exports.getSuspiciousTransactions = async (req, res) => {
  try {
    // Category averages over last 90 days
    const [avgs] = await db.query(
      `SELECT category, AVG(amount) AS avg_amount, STDDEV(amount) AS std_amount
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)
       GROUP BY category`,
      [req.user.id]
    );

    const avgMap = {};
    for (const row of avgs) {
      avgMap[row.category] = {
        avg: parseFloat(row.avg_amount),
        std: parseFloat(row.std_amount || 0),
      };
    }

    // Recent transactions (last 30 days)
    const [recent] = await db.query(
      `SELECT * FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
       ORDER BY transaction_date DESC`,
      [req.user.id]
    );

    const suspicious = [];
    for (const txn of recent) {
      const stats = avgMap[txn.category];
      if (!stats || stats.avg === 0) continue;
      const amount = parseFloat(txn.amount);
      // Flag if > 3x average OR > avg + 2*std
      const threshold = Math.max(stats.avg * 3, stats.avg + 2 * stats.std);
      if (amount > threshold) {
        suspicious.push({
          ...txn,
          category_avg:  parseFloat(stats.avg.toFixed(2)),
          times_average: parseFloat((amount / stats.avg).toFixed(1)),
          reason:        `₹${amount.toLocaleString('en-IN')} is ${(amount/stats.avg).toFixed(1)}x your usual ${txn.category} spend (avg ₹${stats.avg.toFixed(0)})`,
        });
      }
    }

    res.json({
      count:       suspicious.length,
      transactions: suspicious,
      message:     suspicious.length
        ? `${suspicious.length} suspicious transaction(s) detected in the last 30 days.`
        : 'No suspicious transactions detected.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 7. GET /api/starter/monthly-report ───────────────────────────────────────
exports.getMonthlyReport = async (req, res) => {
  try {
    const month = req.query.month || new Date().toISOString().slice(0, 7);

    const [spent]  = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
      [req.user.id, month]
    );
    const [income] = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='credit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
      [req.user.id, month]
    );
    const [byCategory] = await db.query(
      `SELECT category, SUM(amount) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=? GROUP BY category ORDER BY total DESC`,
      [req.user.id, month]
    );
    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const monthlyIncome = parseFloat(user[0]?.monthly_income || 0);
    const totalSpent    = parseFloat(spent[0].total);
    const topCategory   = byCategory[0];

    // AI summary
    let summary = null;
    try {
      const context = { month, total_spent: totalSpent, monthly_income: monthlyIncome, top_category: topCategory, categories: byCategory.slice(0, 5) };
      const prompt  = `Write exactly 3 sentences summarizing this person's finances for ${month}. Be specific with numbers. End with one actionable tip. Data: ${JSON.stringify(context)}`;
      summary = await askGemini('You are a concise personal finance advisor.', prompt);
    } catch (e) {
      summary = `You spent ₹${totalSpent.toLocaleString('en-IN')} in ${month}. Your biggest category was ${topCategory?.category || 'unknown'} at ₹${parseFloat(topCategory?.total || 0).toLocaleString('en-IN')}. ${totalSpent > monthlyIncome * 0.8 ? 'Consider reducing discretionary spending next month.' : 'Good job staying within budget!'}`;
    }

    res.json({
      month,
      total_spent:    totalSpent,
      monthly_income: monthlyIncome,
      savings:        parseFloat((monthlyIncome - totalSpent).toFixed(2)),
      savings_rate:   monthlyIncome > 0 ? Math.round(((monthlyIncome - totalSpent) / monthlyIncome) * 100) : 0,
      top_category:   topCategory || null,
      by_category:    byCategory,
      ai_summary:     summary,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 8. GET /api/starter/emi-calendar ─────────────────────────────────────────
exports.getEmiCalendar = async (req, res) => {
  try {
    // Check if loans table exists
    const [tables] = await db.query(`SHOW TABLES LIKE 'loans'`);
    if (!tables.length) {
      return res.json({ months: [], message: 'Loans table not yet set up. No active loans found.' });
    }

    const [loans] = await db.query(
      `SELECT * FROM loans WHERE user_id=? AND status='active'`,
      [req.user.id]
    );

    if (!loans.length) {
      return res.json({ months: [], message: 'No active loans found.' });
    }

    const calendar = [];
    const today = new Date();

    for (let i = 0; i < 12; i++) {
      const d = new Date(today.getFullYear(), today.getMonth() + i, 1);
      const monthLabel = d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
      const monthKey   = d.toISOString().slice(0, 7);

      const emis = loans.map(loan => ({
        loan_id:      loan.id,
        bank_name:    loan.bank_name || loan.lender_name || 'Loan',
        loan_type:    loan.loan_type,
        emi_amount:   parseFloat(loan.emi_amount || 0),
        due_date:     `${monthKey}-${String(loan.emi_date || 1).padStart(2, '0')}`,
      })).filter(e => e.emi_amount > 0);

      const total = emis.reduce((s, e) => s + e.emi_amount, 0);

      calendar.push({ month: monthKey, month_label: monthLabel, emis, total_emi: parseFloat(total.toFixed(2)) });
    }

    const monthlyTotal = calendar[0]?.total_emi || 0;
    res.json({
      months:        calendar,
      monthly_total: monthlyTotal,
      annual_total:  parseFloat((monthlyTotal * 12).toFixed(2)),
      loan_count:    loans.length,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 9. GET /api/starter/gift-history ─────────────────────────────────────────
exports.getGiftHistory = async (req, res) => {
  try {
    // Check if gifts table exists, otherwise use gift_records
    const [tables] = await db.query(`SHOW TABLES LIKE 'gifts'`);
    const tableName = tables.length ? 'gifts' : 'gift_records';

    const [gifts] = await db.query(
      `SELECT * FROM ${tableName} WHERE user_id=? ORDER BY created_at DESC LIMIT 100`,
      [req.user.id]
    );

    if (!gifts.length) {
      return res.json({
        gifts: [],
        balances: [],
        total_given: 0,
        total_received: 0,
        message: 'No gift history found.'
      });
    }

    // Net balance per person
    const balanceMap = {};
    for (const g of gifts) {
      const person = g.person_name || g.recipient_name || 'Unknown';
      if (!balanceMap[person]) balanceMap[person] = { given: 0, received: 0 };
      
      // Handle both 'direction' and 'type' fields
      const direction = g.direction || g.type;
      if (direction === 'given' || direction === 'sent')    balanceMap[person].given    += parseFloat(g.amount || 0);
      if (direction === 'received' || direction === 'received') balanceMap[person].received += parseFloat(g.amount || 0);
    }

    const balances = Object.entries(balanceMap).map(([name, b]) => ({
      person:   name,
      given:    parseFloat(b.given.toFixed(2)),
      received: parseFloat(b.received.toFixed(2)),
      net:      parseFloat((b.received - b.given).toFixed(2)), // positive = they owe you
    })).sort((a, b) => b.net - a.net);

    const totalGiven = gifts.filter(g => (g.direction || g.type) === 'given' || (g.direction || g.type) === 'sent').reduce((s,g) => s+parseFloat(g.amount||0),0);
    const totalReceived = gifts.filter(g => (g.direction || g.type) === 'received').reduce((s,g) => s+parseFloat(g.amount||0),0);

    res.json({
      gifts,
      balances,
      total_given:    parseFloat(totalGiven.toFixed(2)),
      total_received: parseFloat(totalReceived.toFixed(2)),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 10. GET /api/starter/ca-export ───────────────────────────────────────────
exports.getCaExport = async (req, res) => {
  try {
    const { month, year } = req.query;
    let whereClause = 'WHERE user_id=? AND status=\'success\'';
    const params = [req.user.id];

    if (month && year) {
      whereClause += ' AND DATE_FORMAT(transaction_date,\'%Y-%m\')=?';
      params.push(`${year}-${String(month).padStart(2,'0')}`);
    } else if (year) {
      whereClause += ' AND YEAR(transaction_date)=?';
      params.push(year);
    }

    const [rows] = await db.query(
      `SELECT transaction_date, decoded_description, raw_description, category, type, amount, payment_method, transaction_id_external
       FROM transactions ${whereClause} ORDER BY transaction_date ASC`,
      params
    );

    // Map category to ITR head
    const itrHeadMap = {
      salary:       'Income from Salary',
      investment:   'Capital Gains / Investment',
      rent:         'House Rent',
      insurance:    'Insurance Premium (80C/80D)',
      emi:          'Loan EMI',
      food:         'Food & Dining',
      transport:    'Transport',
      shopping:     'Shopping',
      entertainment:'Entertainment',
      health:       'Medical / Health',
      utilities:    'Utilities & Bills',
      subscription: 'Subscriptions',
      transfer:     'Fund Transfer',
      other:        'Miscellaneous',
    };

    // Build CSV
    const headers = ['Date','Description','Raw Description','Category','ITR Head','Type','Amount (₹)','Payment Method','Transaction ID'];
    const csvRows = rows.map(r => [
      new Date(r.transaction_date).toLocaleDateString('en-IN'),
      `"${(r.decoded_description||'').replace(/"/g,'""')}"`,
      `"${(r.raw_description||'').replace(/"/g,'""')}"`,
      r.category,
      itrHeadMap[r.category] || 'Miscellaneous',
      r.type,
      parseFloat(r.amount).toFixed(2),
      r.payment_method,
      r.transaction_id_external || '',
    ]);

    const csv = [headers.join(','), ...csvRows.map(r => r.join(','))].join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="finlife_transactions_${month||'all'}_${year||'all'}.csv"`);
    res.send(csv);
  } catch (err) { res.status(500).json({ error: err.message }); }
};
