const db = require("../config/db");
const { decodeTransaction } = require("../utils/transactionService");
const { scoreTransaction } = require("../services/fraudScoringService");
const { sendFraudAlert } = require("../utils/emailService");
const { triggerRebuild } = require("../services/taxEngineService");
const { triggerRebuild: triggerCashFlowRebuild } = require("../services/cashFlowService");
const { triggerEngine: triggerDecisionEngine } = require("../services/decisionEngineService");
const { triggerEvaluation: triggerAutomation } = require("../services/automationService");

const updateSpendingPatterns = async (userId, month) => {
  try {
    await db.query(
      `INSERT INTO spending_patterns (user_id, pattern_month, total_income, total_spent,
        food_spending, transport_spending, shopping_spending, entertainment_spending,
        health_spending, subscription_spending, utilities_spending,
        late_night_spending, weekend_spending, post_salary_spending)
      SELECT ?, ?,
        SUM(CASE WHEN type='credit' THEN amount ELSE 0 END),
        SUM(CASE WHEN type='debit' THEN amount ELSE 0 END),
        SUM(CASE WHEN category='food' AND type='debit' THEN amount ELSE 0 END),
        SUM(CASE WHEN category='transport' AND type='debit' THEN amount ELSE 0 END),
        SUM(CASE WHEN category='shopping' AND type='debit' THEN amount ELSE 0 END),
        SUM(CASE WHEN category='entertainment' AND type='debit' THEN amount ELSE 0 END),
        SUM(CASE WHEN category='health' AND type='debit' THEN amount ELSE 0 END),
        SUM(CASE WHEN category='subscription' AND type='debit' THEN amount ELSE 0 END),
        SUM(CASE WHEN category='utilities' AND type='debit' THEN amount ELSE 0 END),
        SUM(CASE WHEN type='debit' AND HOUR(transaction_date)>=22 THEN amount ELSE 0 END),
        SUM(CASE WHEN type='debit' AND DAYOFWEEK(transaction_date) IN (1,7) THEN amount ELSE 0 END),
        SUM(CASE WHEN type='debit' AND DAY(transaction_date)<=5 THEN amount ELSE 0 END)
      FROM transactions WHERE user_id=? AND DATE_FORMAT(transaction_date,'%Y-%m')=?
      ON DUPLICATE KEY UPDATE
        total_income=VALUES(total_income), total_spent=VALUES(total_spent),
        food_spending=VALUES(food_spending), transport_spending=VALUES(transport_spending),
        shopping_spending=VALUES(shopping_spending), entertainment_spending=VALUES(entertainment_spending),
        health_spending=VALUES(health_spending), subscription_spending=VALUES(subscription_spending),
        utilities_spending=VALUES(utilities_spending), late_night_spending=VALUES(late_night_spending),
        weekend_spending=VALUES(weekend_spending), post_salary_spending=VALUES(post_salary_spending)`,
      [userId, `${month}-01`, userId, month],
    );
  } catch (e) { /* non-blocking */ }
};

exports.addTransaction = async (req, res) => {
  try {
    const {
      transaction_date, amount, type, raw_description, payment_method,
      merchant_name, bank_account_id, transaction_id_external, notes,
      latitude, longitude, offer_id, expected_cashback, expected_by,
    } = req.body;
    const { decoded, category, needs_review } = decodeTransaction(raw_description);
    const is_investment   = category === "investment";
    const is_subscription = category === "subscription";

    await db.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS needs_review TINYINT(1) DEFAULT 0`).catch(() => {});
    await db.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS user_tag VARCHAR(60) DEFAULT NULL`).catch(() => {});

    const [result] = await db.query(
      `INSERT INTO transactions (user_id, transaction_date, amount, type, raw_description, decoded_description, category, payment_method, merchant_name, bank_account_id, transaction_id_external, is_investment, is_subscription, notes, status, latitude, longitude, needs_review)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', ?, ?, ?)`,
      [req.user.id, transaction_date, amount, type, raw_description, decoded, category,
       payment_method || "upi", merchant_name || null, bank_account_id || null,
       transaction_id_external || null, is_investment, is_subscription, notes || null,
       latitude || null, longitude || null, needs_review ? 1 : 0],
    );
    const transactionId = result.insertId;

    if (offer_id && expected_cashback !== undefined && expected_cashback !== null && parseFloat(expected_cashback) > 0) {
      await db.query(
        `INSERT INTO user_cashback_tracking (user_id, offer_id, transaction_id, expected_cashback, expected_by, status)
         VALUES (?, ?, ?, ?, COALESCE(?, DATE_ADD(CURDATE(), INTERVAL 3 DAY)), 'pending')`,
        [req.user.id, offer_id, transactionId, parseFloat(expected_cashback), expected_by || null],
      ).catch(() => {});
    }

    const month = new Date(transaction_date).toISOString().slice(0, 7);
    updateSpendingPatterns(req.user.id, month);

    if (type === "debit") {
      const [userRow] = await db.query(
        "SELECT subscription_plan, email, full_name FROM users WHERE id=?", [req.user.id],
      );
      const userPlan = userRow[0]?.subscription_plan || "free";
      scoreTransaction({
        userId: req.user.id, transactionId, amount: parseFloat(amount), category,
        paymentMethod: payment_method || "upi", transactionDate: transaction_date,
        latitude: latitude || null, longitude: longitude || null, userPlan,
      }).then(async (fraudResult) => {
        if (fraudResult.risk_level === "high" || fraudResult.risk_level === "medium") {
          await db.query(
            `INSERT INTO fraud_alerts (user_id, transaction_id, alert_type, message, score) VALUES (?,?,?,?,?)`,
            [req.user.id, transactionId,
             fraudResult.signals?.travel?.impossible_travel ? "impossible_travel" : "anomaly",
             fraudResult.flags.join(" | "), fraudResult.score],
          ).catch(() => {});
          if (fraudResult.risk_level === "high" && userRow[0]?.email) {
            sendFraudAlert(req.user.id, {
              amount, category, decoded, score: fraudResult.score, flags: fraudResult.flags,
              impossible_travel: fraudResult.signals?.travel?.impossible_travel || false,
            }).catch(() => {});
          }
        }
      }).catch(() => {});
    }

    res.status(201).json({ id: transactionId, decoded_description: decoded, category });
    triggerRebuild(req.user.id);
    triggerCashFlowRebuild(req.user.id);
    triggerDecisionEngine(req.user.id);
    triggerAutomation(req.user.id);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getTransactions = async (req, res) => {
  try {
    const { category, payment_method, type, month, start_date, end_date, limit = 50, offset = 0 } = req.query;
    let query = "SELECT t.*, uct.expected_cashback, uct.actual_cashback, uct.status AS cashback_status FROM transactions t LEFT JOIN user_cashback_tracking uct ON uct.transaction_id = t.id WHERE t.user_id = ?";
    const params = [req.user.id];
    if (category)      { query += " AND category = ?";                                params.push(category); }
    if (payment_method){ query += " AND payment_method = ?";                          params.push(payment_method); }
    if (type)          { query += " AND type = ?";                                    params.push(type); }
    if (month)         { query += ' AND DATE_FORMAT(transaction_date, "%Y-%m") = ?';  params.push(month); }
    if (start_date)    { query += " AND transaction_date >= ?";                       params.push(start_date); }
    if (end_date)      { query += " AND transaction_date <= ?";                       params.push(end_date); }
    query += " ORDER BY transaction_date DESC LIMIT ? OFFSET ?";
    params.push(parseInt(limit), parseInt(offset));
    const [rows] = await db.query(query, params);
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getSummary = async (req, res) => {
  try {
    const m = req.query.month || new Date().toISOString().slice(0, 7);
    const [income]     = await db.query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='credit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`, [req.user.id, m]);
    const [spent]      = await db.query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`, [req.user.id, m]);
    const [byCategory] = await db.query(`SELECT category, SUM(amount) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=? GROUP BY category`, [req.user.id, m]);
    const [user]       = await db.query("SELECT monthly_income FROM users WHERE id=?", [req.user.id]);
    const totalIncome  = parseFloat(income[0].total);
    const totalSpent   = parseFloat(spent[0].total);
    const monthlyIncome = parseFloat(user[0]?.monthly_income || 0);
    res.json({ month: m, total_income: totalIncome, monthly_income: monthlyIncome, total_spent: totalSpent, safe_balance: monthlyIncome - totalSpent, by_category: byCategory });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.deleteTransaction = async (req, res) => {
  try {
    await db.query("DELETE FROM transactions WHERE id=? AND user_id=?", [req.params.id, req.user.id]);
    res.json({ message: "Transaction deleted." });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.backfillPatterns = async (req, res) => {
  try {
    const [months] = await db.query(`SELECT DISTINCT DATE_FORMAT(transaction_date,'%Y-%m') AS month FROM transactions WHERE user_id=?`, [req.user.id]);
    for (const row of months) await updateSpendingPatterns(req.user.id, row.month);
    res.json({ message: "Spending patterns updated for " + months.length + " months.", months: months.map(m => m.month) });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.recategorize = async (req, res) => {
  try {
    await db.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS needs_review TINYINT(1) DEFAULT 0`).catch(() => {});
    await db.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS user_tag VARCHAR(60) DEFAULT NULL`).catch(() => {});
    const { category, user_tag } = req.body;
    const valid = ["food","transport","shopping","entertainment","health","investment","subscription","salary","transfer","utilities","rent","insurance","emi","other"];
    if (!category) return res.status(400).json({ error: "category is required." });
    if (!valid.includes(category)) return res.status(400).json({ error: "Invalid category. Valid: " + valid.join(", ") });
    const [existing] = await db.query("SELECT id FROM transactions WHERE id=? AND user_id=?", [req.params.id, req.user.id]);
    if (!existing.length) return res.status(404).json({ error: "Transaction not found." });
    await db.query(
      `UPDATE transactions SET category=?, user_tag=?, needs_review=0, is_investment=?, is_subscription=? WHERE id=? AND user_id=?`,
      [category, user_tag || null, category === "investment" ? 1 : 0, category === "subscription" ? 1 : 0, req.params.id, req.user.id],
    );
    const [txn] = await db.query("SELECT transaction_date FROM transactions WHERE id=?", [req.params.id]);
    if (txn.length) updateSpendingPatterns(req.user.id, new Date(txn[0].transaction_date).toISOString().slice(0, 7));
    res.json({ message: "Transaction re-categorized.", category, user_tag: user_tag || null });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getNeedsReview = async (req, res) => {
  try {
    await db.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS needs_review TINYINT(1) DEFAULT 0`).catch(() => {});
    await db.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS user_tag VARCHAR(60) DEFAULT NULL`).catch(() => {});
    const [rows] = await db.query(`SELECT * FROM transactions WHERE user_id=? AND needs_review=1 ORDER BY transaction_date DESC LIMIT 50`, [req.user.id]);
    res.json({ transactions: rows, count: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getInsights = async (req, res) => {
  try {
    const m = req.query.month || new Date().toISOString().slice(0, 7);
    const prev = (() => { const d = new Date(m + "-01"); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); })();
    const [user]      = await db.query("SELECT monthly_income FROM users WHERE id=?", [req.user.id]);
    const income      = parseFloat(user[0]?.monthly_income || 0);
    const [curSpent]  = await db.query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`, [req.user.id, m]);
    const [prevSpent] = await db.query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`, [req.user.id, prev]);
    const [curCats]   = await db.query(`SELECT category, SUM(amount) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=? GROUP BY category ORDER BY total DESC`, [req.user.id, m]);
    const [prevCats]  = await db.query(`SELECT category, SUM(amount) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=? GROUP BY category`, [req.user.id, prev]);
    const totalCur  = parseFloat(curSpent[0].total);
    const totalPrev = parseFloat(prevSpent[0].total);
    const prevMap   = {};
    prevCats.forEach(c => { prevMap[c.category] = parseFloat(c.total); });
    const insights = [];
    if (income > 0 && totalCur > income) insights.push({ type:"critical", icon:"🚨", title:"Overspending Alert", message:`You spent ₹${totalCur.toLocaleString("en-IN")} which exceeds your income of ₹${income.toLocaleString("en-IN")}.` });
    else if (income > 0 && totalCur > income * 0.85) insights.push({ type:"warning", icon:"⚠️", title:"High Spending", message:`You've used ${Math.round((totalCur/income)*100)}% of your income this month.` });
    if (totalPrev > 0) {
      const pct = Math.round(((totalCur - totalPrev) / totalPrev) * 100);
      if (pct > 15)  insights.push({ type:"warning", icon:"📈", title:"Spending Increased", message:`Your spending is ${pct}% higher than last month.` });
      if (pct < -10) insights.push({ type:"success", icon:"📉", title:"Spending Decreased", message:`You spent ${Math.abs(pct)}% less than last month.` });
    }
    if (curCats.length) {
      const top    = curCats[0];
      const topPct = totalCur > 0 ? Math.round((parseFloat(top.total) / totalCur) * 100) : 0;
      insights.push({ type:"info", icon:"🏆", title:"Top Spending Category", message:`${top.category} is your highest expense at ₹${parseFloat(top.total).toLocaleString("en-IN")} (${topPct}%).` });
      if (topPct > 40) insights.push({ type:"warning", icon:"⚠️", title:`High ${top.category} Spending`, message:`${top.category} accounts for ${topPct}% of your total spending.` });
    }
    curCats.forEach(c => {
      const p = prevMap[c.category] || 0;
      if (p > 0) { const pct = Math.round(((parseFloat(c.total) - p) / p) * 100); if (pct > 30) insights.push({ type:"warning", icon:"📊", title:`${c.category} Up ${pct}%`, message:`You spent ₹${parseFloat(c.total).toLocaleString("en-IN")} on ${c.category} — ${pct}% more than last month.` }); }
    });
    if (income > 0) {
      const sr = Math.round(((income - totalCur) / income) * 100);
      if (sr >= 30) insights.push({ type:"success", icon:"✅", title:"Excellent Savings Rate", message:`You're saving ${sr}% of your income this month.` });
      else if (sr < 10 && sr >= 0) insights.push({ type:"warning", icon:"💡", title:"Low Savings Rate", message:`You're only saving ${sr}% of your income. Aim for at least 20%.` });
    }
    res.json({ month: m, total_spent: totalCur, total_prev: totalPrev, income, insights, category_breakdown: curCats });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getMonthlyTrend = async (req, res) => {
  try {
    const months = parseInt(req.query.months || 6);
    const rows = [];
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(); d.setMonth(d.getMonth() - i);
      const m     = d.toISOString().slice(0, 7);
      const label = d.toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
      const [spent]  = await db.query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`, [req.user.id, m]);
      const [income] = await db.query(`SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type='credit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`, [req.user.id, m]);
      rows.push({ month: m, label, spent: parseFloat(spent[0].total), income: parseFloat(income[0].total) });
    }
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.setBudget = async (req, res) => {
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS budgets (id INT AUTO_INCREMENT PRIMARY KEY, user_id INT NOT NULL, category VARCHAR(50) NOT NULL, monthly_limit DECIMAL(12,2) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_user_cat (user_id, category))`);
    const { category, monthly_limit } = req.body;
    if (!category || !monthly_limit) return res.status(400).json({ error: "category and monthly_limit required." });
    await db.query(`INSERT INTO budgets (user_id, category, monthly_limit) VALUES (?,?,?) ON DUPLICATE KEY UPDATE monthly_limit=?`, [req.user.id, category, monthly_limit, monthly_limit]);
    res.json({ message: "Budget set.", category, monthly_limit: parseFloat(monthly_limit) });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getBudgets = async (req, res) => {
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS budgets (id INT AUTO_INCREMENT PRIMARY KEY, user_id INT NOT NULL, category VARCHAR(50) NOT NULL, monthly_limit DECIMAL(12,2) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE KEY uq_user_cat (user_id, category))`);
    const m = req.query.month || new Date().toISOString().slice(0, 7);
    const [budgets] = await db.query("SELECT * FROM budgets WHERE user_id=?", [req.user.id]);
    const [spent]   = await db.query(`SELECT category, SUM(amount) AS total FROM transactions WHERE user_id=? AND type='debit' AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=? GROUP BY category`, [req.user.id, m]);
    const spentMap  = {};
    spent.forEach(s => { spentMap[s.category] = parseFloat(s.total); });
    const result = budgets.map(b => {
      const used  = spentMap[b.category] || 0;
      const limit = parseFloat(b.monthly_limit);
      const pct   = Math.round((used / limit) * 100);
      return { ...b, monthly_limit: limit, spent: used, remaining: Math.max(0, limit - used), percent_used: pct, status: pct >= 100 ? "exceeded" : pct >= 80 ? "warning" : "ok" };
    });
    res.json({ month: m, budgets: result });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.deleteBudget = async (req, res) => {
  try {
    await db.query("DELETE FROM budgets WHERE user_id=? AND category=?", [req.user.id, req.params.category]);
    res.json({ message: "Budget removed." });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
