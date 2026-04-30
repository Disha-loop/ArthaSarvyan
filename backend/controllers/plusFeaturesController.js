/**
 * Plus Plan Features Controller (₹199/month)
 *
 * 1.  transactions.behavior_pattern       — AI spending behavior analysis
 * 2.  transactions.time_based_alerts      — time-of-day spending alerts
 * 3.  payments.timing_optimizer           — best time to pay bills
 * 4.  subscriptions.usage_cost_analysis   — subscription ROI analysis
 * 5.  subscriptions.auto_pause_suggestions— AI suggests subscriptions to pause
 * 6.  rewards.best_usage_suggestion       — best way to use rewards
 * 7.  fraud.realtime_fraud_score          — real-time fraud risk per transaction
 * 8.  insights.predictive_insights        — predict next month finances
 * 9.  insights.savings_suggestions        — AI savings tips
 * 10. loans.eligibility_prediction        — loan eligibility prediction
 * 11. gifts.return_gift_suggestion        — return gift amount suggestion
 * 12. tax.tax_saving_suggestions          — tax saving opportunities
 */

const db = require('../config/db');
const { askGemini } = require('../utils/aiService');

// ── 1. GET /api/plus/behavior-pattern ────────────────────────────────────────
exports.getBehaviorPattern = async (req, res) => {
  try {
    const [monthly] = await db.query(
      `SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS month,
              SUM(CASE WHEN type='debit' THEN amount ELSE 0 END) AS spent,
              SUM(CASE WHEN type='credit' THEN amount ELSE 0 END) AS income,
              COUNT(*) AS txn_count
       FROM transactions WHERE user_id=? AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
       GROUP BY month ORDER BY month ASC`,
      [req.user.id]
    );

    const [byCategory] = await db.query(
      `SELECT category, SUM(amount) AS total, COUNT(*) AS count
       FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
       GROUP BY category ORDER BY total DESC`,
      [req.user.id]
    );

    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const monthlyIncome = parseFloat(user[0]?.monthly_income || 0);

    let analysis = null;
    try {
      const prompt = `Analyze this person's spending behavior over 6 months and identify patterns. Monthly data: ${JSON.stringify(monthly)}. Top categories: ${JSON.stringify(byCategory.slice(0,5))}. Monthly income: ₹${monthlyIncome}. Write 3-4 sentences identifying key behavioral patterns, trends, and one actionable recommendation. Be specific with numbers.`;
      analysis = await askGemini('You are a behavioral finance expert. Be concise and insightful.', prompt);
    } catch(e) {
      analysis = `Your spending shows ${monthly.length} months of data. Top category is ${byCategory[0]?.category || 'unknown'} at ₹${parseFloat(byCategory[0]?.total || 0).toLocaleString('en-IN')}.`;
    }

    res.json({ monthly_trend: monthly, category_breakdown: byCategory, ai_analysis: analysis, months_analyzed: monthly.length });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 2. GET /api/plus/time-alerts ─────────────────────────────────────────────
exports.getTimeBasedAlerts = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT HOUR(transaction_date) AS hour, COUNT(*) AS count, SUM(amount) AS total
       FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)
       GROUP BY hour ORDER BY total DESC`,
      [req.user.id]
    );

    const timeSlots = {
      'Late Night (12am-6am)': rows.filter(r => r.hour >= 0 && r.hour < 6),
      'Morning (6am-12pm)':    rows.filter(r => r.hour >= 6 && r.hour < 12),
      'Afternoon (12pm-6pm)':  rows.filter(r => r.hour >= 12 && r.hour < 18),
      'Evening (6pm-12am)':    rows.filter(r => r.hour >= 18 && r.hour < 24),
    };

    const slotSummary = Object.entries(timeSlots).map(([slot, data]) => ({
      slot,
      total: parseFloat(data.reduce((s, r) => s + parseFloat(r.total), 0).toFixed(2)),
      count: data.reduce((s, r) => s + r.count, 0),
    })).sort((a, b) => b.total - a.total);

    const peakSlot = slotSummary[0];
    const alerts = [];
    if (peakSlot?.total > 0) {
      alerts.push({ type: 'warning', message: `You spend the most during ${peakSlot.slot} — ₹${peakSlot.total.toLocaleString('en-IN')} in last 90 days. Consider setting a spending limit for this time.` });
    }
    const lateNight = slotSummary.find(s => s.slot.includes('Late Night'));
    if (lateNight?.total > 0) {
      alerts.push({ type: 'info', message: `Late night spending detected: ₹${lateNight.total.toLocaleString('en-IN')}. Impulse purchases are common at night — review these transactions.` });
    }

    res.json({ time_slots: slotSummary, hourly_breakdown: rows, alerts });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 3. GET /api/plus/payment-timing ──────────────────────────────────────────
exports.getPaymentTiming = async (req, res) => {
  try {
    const [subs] = await db.query(
      `SELECT * FROM subscriptions WHERE user_id=? AND is_active=1 ORDER BY next_debit_date ASC`,
      [req.user.id]
    );
    const [user] = await db.query('SELECT monthly_income, salary_date FROM users WHERE id=?', [req.user.id]);
    const salaryDate = user[0]?.salary_date || 1;
    const monthlyIncome = parseFloat(user[0]?.monthly_income || 0);

    const today = new Date();
    const suggestions = subs.map(s => {
      const debitDate = new Date(s.next_debit_date);
      const daysFromSalary = ((debitDate.getDate() - salaryDate + 31) % 31);
      let timing = 'optimal';
      let tip = '';
      if (daysFromSalary < 3) { timing = 'good'; tip = 'Debits close to salary — good cash flow timing.'; }
      else if (daysFromSalary > 25) { timing = 'risky'; tip = 'Debits just before salary — risk of low balance. Consider moving to day ' + (salaryDate + 2) + '.'; }
      else { timing = 'optimal'; tip = 'Good timing — sufficient buffer after salary.'; }
      return { ...s, days_from_salary: daysFromSalary, timing, tip };
    });

    let aiTip = null;
    try {
      const prompt = `A user has salary on day ${salaryDate} of month with income ₹${monthlyIncome}. Their subscriptions: ${JSON.stringify(suggestions.map(s => ({ name: s.service_name, amount: s.amount, debit_day: new Date(s.next_debit_date).getDate(), timing: s.timing })))}. Give 2 sentences of advice on optimizing payment timing to avoid low balance situations.`;
      aiTip = await askGemini('You are a personal finance advisor.', prompt);
    } catch(e) {}

    res.json({ salary_date: salaryDate, subscriptions: suggestions, ai_tip: aiTip });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 4. GET /api/plus/subscription-analysis ───────────────────────────────────
exports.getSubscriptionAnalysis = async (req, res) => {
  try {
    const [subs] = await db.query(
      `SELECT * FROM subscriptions WHERE user_id=? AND is_active=1`,
      [req.user.id]
    );

    const today = new Date();
    const analyzed = subs.map(s => {
      const lastUsed = s.last_used_date ? new Date(s.last_used_date) : null;
      const daysSinceUse = lastUsed ? Math.floor((today - lastUsed) / 86400000) : 999;
      const monthlyEquivalent = s.billing_cycle === 'yearly' ? parseFloat(s.amount)/12 : s.billing_cycle === 'quarterly' ? parseFloat(s.amount)/3 : parseFloat(s.amount);
      let roi = 'unknown';
      if (daysSinceUse <= 7)  roi = 'excellent';
      else if (daysSinceUse <= 14) roi = 'good';
      else if (daysSinceUse <= 30) roi = 'fair';
      else roi = 'poor';
      const costPerUse = daysSinceUse < 999 ? (monthlyEquivalent / Math.max(1, 30 / daysSinceUse)).toFixed(2) : 'N/A';
      return { ...s, days_since_use: daysSinceUse, monthly_equivalent: parseFloat(monthlyEquivalent.toFixed(2)), roi, cost_per_use: costPerUse };
    });

    const totalMonthly = analyzed.reduce((s, a) => s + a.monthly_equivalent, 0);
    const poorRoi = analyzed.filter(a => a.roi === 'poor');

    let aiAnalysis = null;
    try {
      const prompt = `Analyze these subscriptions for value: ${JSON.stringify(analyzed.map(a => ({ name: a.service_name, monthly: a.monthly_equivalent, roi: a.roi, days_since_use: a.days_since_use })))}. Total monthly spend: ₹${totalMonthly.toFixed(0)}. Write 2-3 sentences identifying which subscriptions give poor value and potential savings.`;
      aiAnalysis = await askGemini('You are a subscription optimization expert.', prompt);
    } catch(e) {}

    res.json({ subscriptions: analyzed, total_monthly: parseFloat(totalMonthly.toFixed(2)), poor_roi_count: poorRoi.length, potential_savings: parseFloat(poorRoi.reduce((s, a) => s + a.monthly_equivalent, 0).toFixed(2)), ai_analysis: aiAnalysis });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 5. GET /api/plus/pause-suggestions ───────────────────────────────────────
exports.getPauseSuggestions = async (req, res) => {
  try {
    const [subs] = await db.query(
      `SELECT * FROM subscriptions WHERE user_id=? AND is_active=1`,
      [req.user.id]
    );
    const today = new Date();
    const suggestions = subs
      .map(s => {
        const lastUsed = s.last_used_date ? new Date(s.last_used_date) : null;
        const daysSinceUse = lastUsed ? Math.floor((today - lastUsed) / 86400000) : 999;
        const monthly = s.billing_cycle === 'yearly' ? parseFloat(s.amount)/12 : s.billing_cycle === 'quarterly' ? parseFloat(s.amount)/3 : parseFloat(s.amount);
        return { ...s, days_since_use: daysSinceUse, monthly_equivalent: parseFloat(monthly.toFixed(2)) };
      })
      .filter(s => s.days_since_use > 14)
      .sort((a, b) => b.monthly_equivalent - a.monthly_equivalent);

    const totalSavable = suggestions.reduce((s, a) => s + a.monthly_equivalent, 0);
    res.json({ suggestions, total_savable: parseFloat(totalSavable.toFixed(2)), count: suggestions.length });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 6. GET /api/plus/reward-suggestion ───────────────────────────────────────
exports.getRewardSuggestion = async (req, res) => {
  try {
    const [rewards] = await db.query(
      `SELECT * FROM rewards WHERE user_id=? AND status='pending' ORDER BY expiry_date ASC`,
      [req.user.id]
    );
    const [recentSpend] = await db.query(
      `SELECT category, SUM(amount) AS total FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
       GROUP BY category ORDER BY total DESC LIMIT 5`,
      [req.user.id]
    );

    const totalRewards = rewards.reduce((s, r) => s + parseFloat(r.amount), 0);
    let suggestion = null;
    try {
      const prompt = `User has these pending rewards: ${JSON.stringify(rewards.map(r => ({ platform: r.platform, amount: r.amount, expiry: r.expiry_date })))}. Their top spending categories last month: ${JSON.stringify(recentSpend)}. Total rewards: ₹${totalRewards.toFixed(0)}. Suggest the best way to use these rewards in 2-3 sentences. Be specific about which rewards to use first and where.`;
      suggestion = await askGemini('You are a rewards optimization expert.', prompt);
    } catch(e) {
      suggestion = rewards.length ? `You have ₹${totalRewards.toFixed(0)} in pending rewards. Use ${rewards[0]?.platform} rewards first as they expire soonest.` : 'No pending rewards found.';
    }

    res.json({ rewards, total_value: parseFloat(totalRewards.toFixed(2)), ai_suggestion: suggestion, top_categories: recentSpend });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 7. GET /api/plus/fraud-score ─────────────────────────────────────────────
exports.getFraudScore = async (req, res) => {
  try {
    const [recent] = await db.query(
      `SELECT * FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
       ORDER BY transaction_date DESC LIMIT 50`,
      [req.user.id]
    );
    const [avgs] = await db.query(
      `SELECT category, AVG(amount) AS avg_amount, STDDEV(amount) AS std_amount, COUNT(*) AS count
       FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)
       GROUP BY category`,
      [req.user.id]
    );

    const avgMap = {};
    for (const r of avgs) avgMap[r.category] = { avg: parseFloat(r.avg_amount), std: parseFloat(r.std_amount || 0), count: r.count };

    const scored = recent.map(txn => {
      const stats = avgMap[txn.category];
      let score = 0;
      const flags = [];
      if (stats) {
        const amount = parseFloat(txn.amount);
        if (amount > stats.avg * 3) { score += 40; flags.push('Amount 3x above average'); }
        else if (amount > stats.avg * 2) { score += 20; flags.push('Amount 2x above average'); }
        const hour = new Date(txn.transaction_date).getHours();
        if (hour >= 0 && hour < 5) { score += 20; flags.push('Late night transaction'); }
        if (stats.count < 3) { score += 15; flags.push('Rare category'); }
      } else { score += 10; flags.push('New category'); }
      const risk = score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low';
      return { ...txn, fraud_score: score, risk_level: risk, flags };
    });

    const highRisk = scored.filter(t => t.risk_level === 'high');
    const medRisk  = scored.filter(t => t.risk_level === 'medium');
    const avgScore = scored.length ? (scored.reduce((s, t) => s + t.fraud_score, 0) / scored.length).toFixed(1) : 0;

    res.json({ transactions: scored.slice(0, 20), high_risk_count: highRisk.length, medium_risk_count: medRisk.length, average_score: parseFloat(avgScore), overall_risk: highRisk.length > 2 ? 'high' : highRisk.length > 0 ? 'medium' : 'low' });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 8. GET /api/plus/predictive-insights ─────────────────────────────────────
exports.getPredictiveInsights = async (req, res) => {
  try {
    const [monthly] = await db.query(
      `SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS month,
              SUM(CASE WHEN type='debit' THEN amount ELSE 0 END) AS spent,
              SUM(CASE WHEN type='credit' THEN amount ELSE 0 END) AS income
       FROM transactions WHERE user_id=? AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 4 MONTH)
       GROUP BY month ORDER BY month ASC`,
      [req.user.id]
    );

    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const monthlyIncome = parseFloat(user[0]?.monthly_income || 0);

    // Simple linear trend prediction
    const spends = monthly.map(m => parseFloat(m.spent));
    const avgSpend = spends.length ? spends.reduce((a, b) => a + b, 0) / spends.length : 0;
    const trend = spends.length >= 2 ? spends[spends.length-1] - spends[0] : 0;
    const predictedSpend = Math.max(0, avgSpend + (trend * 0.3));
    const predictedSavings = monthlyIncome - predictedSpend;

    let prediction = null;
    try {
      const prompt = `Based on 4 months of spending data: ${JSON.stringify(monthly)}, monthly income ₹${monthlyIncome}, predict next month's finances. Write exactly 3 sentences: 1) predicted spending amount and why, 2) predicted savings, 3) one specific action to improve. Be specific with rupee amounts.`;
      prediction = await askGemini('You are a predictive finance analyst.', prompt);
    } catch(e) {
      prediction = `Based on your trend, you are likely to spend ₹${predictedSpend.toLocaleString('en-IN')} next month. Expected savings: ₹${predictedSavings.toLocaleString('en-IN')}. ${predictedSavings < 0 ? 'Consider reducing discretionary spending.' : 'Keep up the good work!'}`;
    }

    res.json({ historical: monthly, predicted_spend: parseFloat(predictedSpend.toFixed(2)), predicted_savings: parseFloat(predictedSavings.toFixed(2)), monthly_income: monthlyIncome, ai_prediction: prediction });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 9. GET /api/plus/savings-suggestions ─────────────────────────────────────
exports.getSavingsSuggestions = async (req, res) => {
  try {
    const [byCategory] = await db.query(
      `SELECT category, SUM(amount) AS total, COUNT(*) AS count, AVG(amount) AS avg
       FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
       GROUP BY category ORDER BY total DESC`,
      [req.user.id]
    );
    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const monthlyIncome = parseFloat(user[0]?.monthly_income || 0);
    const totalSpent = byCategory.reduce((s, c) => s + parseFloat(c.total), 0);

    let suggestions = null;
    try {
      const prompt = `User earns ₹${monthlyIncome}/month and spent ₹${totalSpent.toFixed(0)} this month. Spending by category: ${JSON.stringify(byCategory.map(c => ({ category: c.category, amount: parseFloat(c.total).toFixed(0) })))}. Give exactly 4 specific, actionable savings tips as a JSON array: [{"tip": "...", "potential_saving": "₹X/month", "category": "..."}]. Be specific with amounts.`;
      const raw = await askGemini('You are a savings optimization expert. Respond only with valid JSON.', prompt);
      const match = raw.match(/\[[\s\S]*\]/);
      suggestions = match ? JSON.parse(match[0]) : null;
    } catch(e) {}

    if (!suggestions) {
      suggestions = byCategory.slice(0, 4).map(c => ({
        tip: `Reduce ${c.category} spending by 20%`,
        potential_saving: `₹${(parseFloat(c.total) * 0.2).toFixed(0)}/month`,
        category: c.category
      }));
    }

    res.json({ suggestions, total_spent: parseFloat(totalSpent.toFixed(2)), monthly_income: monthlyIncome, savings_rate: monthlyIncome > 0 ? Math.round(((monthlyIncome - totalSpent) / monthlyIncome) * 100) : 0 });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 10. GET /api/plus/loan-eligibility ───────────────────────────────────────
exports.getLoanEligibility = async (req, res) => {
  try {
    const [user] = await db.query('SELECT monthly_income, city FROM users WHERE id=?', [req.user.id]);
    const monthlyIncome = parseFloat(user[0]?.monthly_income || 0);
    const [txnSummary] = await db.query(
      `SELECT SUM(CASE WHEN type='debit' THEN amount ELSE 0 END) AS spent
       FROM transactions WHERE user_id=? AND status='success'
         AND DATE_FORMAT(transaction_date,'%Y-%m')=DATE_FORMAT(CURDATE(),'%Y-%m')`,
      [req.user.id]
    );
    const monthlySpend = parseFloat(txnSummary[0]?.spent || 0);
    const disposable = monthlyIncome - monthlySpend;
    const maxEmi = disposable * 0.4;

    // Loan eligibility estimates
    const loanTypes = [
      { type: 'Personal Loan', rate: 12, tenure: 36, multiplier: 20 },
      { type: 'Home Loan',     rate: 8.5, tenure: 240, multiplier: 60 },
      { type: 'Vehicle Loan',  rate: 9,   tenure: 60,  multiplier: 30 },
      { type: 'Education Loan',rate: 10,  tenure: 84,  multiplier: 40 },
    ];

    const eligibility = loanTypes.map(l => {
      const maxAmount = monthlyIncome * l.multiplier;
      const emiForMax = (maxAmount * (l.rate/1200) * Math.pow(1+l.rate/1200, l.tenure)) / (Math.pow(1+l.rate/1200, l.tenure) - 1);
      const affordable = emiForMax <= maxEmi;
      const affordableAmount = affordable ? maxAmount : Math.floor((maxEmi * (Math.pow(1+l.rate/1200, l.tenure) - 1)) / ((l.rate/1200) * Math.pow(1+l.rate/1200, l.tenure)));
      return { ...l, max_amount: Math.floor(affordableAmount), max_emi: parseFloat(maxEmi.toFixed(2)), estimated_emi: parseFloat(Math.min(emiForMax, maxEmi).toFixed(2)), eligible: affordableAmount > 10000 };
    });

    let aiPrediction = null;
    try {
      const prompt = `User has monthly income ₹${monthlyIncome}, monthly spend ₹${monthlySpend}, disposable income ₹${disposable.toFixed(0)}. Loan eligibility: ${JSON.stringify(eligibility.map(e => ({ type: e.type, max_amount: e.max_amount })))}. Write 2 sentences about their loan eligibility and one tip to improve it.`;
      aiPrediction = await askGemini('You are a loan eligibility expert.', prompt);
    } catch(e) {}

    res.json({ monthly_income: monthlyIncome, monthly_spend: monthlySpend, disposable_income: parseFloat(disposable.toFixed(2)), max_emi: parseFloat(maxEmi.toFixed(2)), eligibility, ai_prediction: aiPrediction });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 11. GET /api/plus/gift-suggestion ────────────────────────────────────────
exports.getGiftSuggestion = async (req, res) => {
  try {
    const [tables] = await db.query(`SHOW TABLES LIKE 'gift_records'`);
    if (!tables.length) return res.json({ suggestions: [], message: 'No gift history found.' });

    const [gifts] = await db.query(
      `SELECT person_name, direction, amount, gift_date FROM gift_records
       WHERE user_id=? ORDER BY gift_date DESC LIMIT 50`,
      [req.user.id]
    );

    const personMap = {};
    for (const g of gifts) {
      const p = g.person_name || 'Unknown';
      if (!personMap[p]) personMap[p] = { given: 0, received: 0, last_gift: g.gift_date };
      if (g.direction === 'given')    personMap[p].given    += parseFloat(g.amount);
      if (g.direction === 'received') personMap[p].received += parseFloat(g.amount);
    }

    const suggestions = Object.entries(personMap).map(([name, data]) => {
      const balance = data.received - data.given;
      const suggested = balance > 0 ? Math.round(balance * 0.8 / 100) * 100 : Math.round(data.given * 0.9 / 100) * 100;
      return { person: name, given: data.given, received: data.received, balance, suggested_amount: Math.max(500, suggested), reason: balance > 0 ? `They gave ₹${balance.toLocaleString('en-IN')} more than you — consider returning` : 'Based on your gifting history' };
    }).sort((a, b) => b.balance - a.balance);

    res.json({ suggestions, total_people: suggestions.length });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 12. GET /api/plus/tax-suggestions ────────────────────────────────────────
exports.getTaxSuggestions = async (req, res) => {
  try {
    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const monthlyIncome = parseFloat(user[0]?.monthly_income || 0);
    const annualIncome = monthlyIncome * 12;

    const [byCategory] = await db.query(
      `SELECT category, SUM(amount) AS total FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND YEAR(transaction_date)=YEAR(CURDATE())
       GROUP BY category`,
      [req.user.id]
    );

    const categoryMap = {};
    for (const c of byCategory) categoryMap[c.category] = parseFloat(c.total);

    const insuranceSpend = categoryMap['insurance'] || 0;
    const investmentSpend = categoryMap['investment'] || 0;

    const sections = [
      { section: '80C', limit: 150000, current: investmentSpend, description: 'ELSS, PPF, LIC, EPF, NSC', remaining: Math.max(0, 150000 - investmentSpend) },
      { section: '80D', limit: 25000,  current: insuranceSpend,  description: 'Health insurance premium', remaining: Math.max(0, 25000 - insuranceSpend) },
      { section: '80TTA', limit: 10000, current: 0, description: 'Savings account interest', remaining: 10000 },
    ];

    const totalRemaining = sections.reduce((s, sec) => s + sec.remaining, 0);

    let aiSuggestions = null;
    try {
      const prompt = `User has annual income ₹${annualIncome.toLocaleString('en-IN')}. Tax saving status: ${JSON.stringify(sections.map(s => ({ section: s.section, limit: s.limit, used: s.current, remaining: s.remaining })))}. Total remaining deductions: ₹${totalRemaining.toLocaleString('en-IN')}. Write 3 specific tax saving suggestions with exact amounts they should invest/spend to maximize deductions.`;
      aiSuggestions = await askGemini('You are an Indian tax expert. Be specific with Section numbers and amounts.', prompt);
    } catch(e) {}

    res.json({ annual_income: annualIncome, sections, total_remaining_deductions: totalRemaining, estimated_tax_saving: Math.round(totalRemaining * 0.3), ai_suggestions: aiSuggestions });
  } catch(err) { res.status(500).json({ error: err.message }); }
};
