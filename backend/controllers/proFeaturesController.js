
const db = require('../config/db');
const { askGemini } = require('../utils/aiService');

// ── 1. GET /api/pro/spending-personality ─────────────────────────────────────
exports.getSpendingPersonality = async (req, res) => {
  try {
    const [cats] = await db.query(
      `SELECT category, SUM(amount) AS total, COUNT(*) AS count,
              AVG(amount) AS avg_amount
       FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)
       GROUP BY category ORDER BY total DESC`,
      [req.user.id]
    );
    const [user] = await db.query('SELECT monthly_income, risk_profile FROM users WHERE id=?', [req.user.id]);
    const income = parseFloat(user[0]?.monthly_income || 0);
    const totalSpend = cats.reduce((s, c) => s + parseFloat(c.total), 0);
    const savingsRate = income > 0 ? Math.round(((income - totalSpend/3) / income) * 100) : 0;

    let personality = null;
    try {
      const prompt = `Based on this spending data over 90 days: ${JSON.stringify(cats.slice(0,6))}. Monthly income: ₹${income}. Savings rate: ${savingsRate}%. Assign ONE spending personality type from: [Impulsive Spender, Mindful Saver, Experience Seeker, Comfort Spender, Strategic Investor, Balanced Planner]. Then write 3 sentences describing their financial personality with specific numbers. End with 2 personalized tips.`;
      personality = await askGemini('You are a behavioral finance psychologist. Be insightful and specific.', prompt);
    } catch(e) {
      const topCat = cats[0]?.category || 'general';
      personality = `Your spending personality is a ${savingsRate > 30 ? 'Strategic Investor' : savingsRate > 15 ? 'Balanced Planner' : 'Comfort Spender'}. Your top spending category is ${topCat} at ₹${parseFloat(cats[0]?.total || 0).toLocaleString('en-IN')}. Consider reviewing your ${topCat} expenses for optimization opportunities.`;
    }

    res.json({ categories: cats, total_spend_90d: parseFloat(totalSpend.toFixed(2)), savings_rate: savingsRate, ai_personality: personality });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 2. GET /api/pro/auto-budget ───────────────────────────────────────────────
exports.getAutoBudgetCorrection = async (req, res) => {
  try {
    const [monthly] = await db.query(
      `SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS month,
              category, SUM(amount) AS total
       FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
       GROUP BY month, category ORDER BY month DESC`,
      [req.user.id]
    );
    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const income = parseFloat(user[0]?.monthly_income || 0);

    // Group by category and compute averages
    const catMap = {};
    monthly.forEach(r => {
      if (!catMap[r.category]) catMap[r.category] = [];
      catMap[r.category].push(parseFloat(r.total));
    });

    const budgets = Object.entries(catMap).map(([cat, amounts]) => {
      const avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
      const recommended = Math.round(avg * 0.85); // 15% reduction target
      const pctOfIncome = income > 0 ? Math.round((avg / income) * 100) : 0;
      return { category: cat, avg_monthly: parseFloat(avg.toFixed(2)), recommended_budget: recommended, pct_of_income: pctOfIncome, can_reduce: avg > recommended };
    }).sort((a, b) => b.avg_monthly - a.avg_monthly);

    const totalSavable = budgets.filter(b => b.can_reduce).reduce((s, b) => s + (b.avg_monthly - b.recommended_budget), 0);

    let correction = null;
    try {
      const prompt = `User earns ₹${income}/month. Current spending by category: ${JSON.stringify(budgets.slice(0,5).map(b => ({cat: b.category, avg: b.avg_monthly, recommended: b.recommended_budget})))}. Total savable: ₹${totalSavable.toFixed(0)}/month. Write a 3-sentence auto budget correction plan with specific amounts for each category. Be direct and actionable.`;
      correction = await askGemini('You are a budget optimization AI. Be specific with rupee amounts.', prompt);
    } catch(e) {}

    res.json({ budgets, total_savable: parseFloat(totalSavable.toFixed(2)), monthly_income: income, ai_correction: correction });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 3. POST /api/pro/mood-lock ────────────────────────────────────────────────
exports.checkMoodLock = async (req, res) => {
  try {
    const { amount, category, description, mood_score } = req.body;
    // mood_score: 1-10 (1=very stressed/impulsive, 10=calm/rational)
    const score = parseInt(mood_score) || 5;
    const amt = parseFloat(amount) || 0;

    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const income = parseFloat(user[0]?.monthly_income || 0);
    const highValueThreshold = income * 0.1; // 10% of income = high value

    let decision = 'approved';
    let reason = '';
    let suggestion = '';

    if (score <= 3 && amt > highValueThreshold) {
      decision = 'blocked';
      reason = `Mood score ${score}/10 indicates emotional state. Payment of ₹${amt.toLocaleString('en-IN')} blocked to prevent impulse spending.`;
      suggestion = 'Wait 24 hours and reconsider. Emotional purchases often lead to regret.';
    } else if (score <= 5 && amt > highValueThreshold * 2) {
      decision = 'delayed';
      reason = `Large payment ₹${amt.toLocaleString('en-IN')} flagged during moderate mood (${score}/10).`;
      suggestion = 'Consider waiting until tomorrow when you feel more settled.';
    } else {
      decision = 'approved';
      reason = `Payment approved. Mood score ${score}/10 is acceptable for ₹${amt.toLocaleString('en-IN')}.`;
    }

    res.json({ decision, reason, suggestion, mood_score: score, amount: amt, category });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 4. POST /api/pro/auto-decision ───────────────────────────────────────────
exports.getAutoDecision = async (req, res) => {
  try {
    const { amount, category, description } = req.body;
    const amt = parseFloat(amount) || 0;

    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const income = parseFloat(user[0]?.monthly_income || 0);

    const [spent] = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
         AND DATE_FORMAT(transaction_date,'%Y-%m')=DATE_FORMAT(CURDATE(),'%Y-%m')`,
      [req.user.id]
    );
    const monthSpent = parseFloat(spent[0].total);
    const remaining = income - monthSpent;

    let recommendation = 'proceed';
    let confidence = 85;
    let reasoning = '';

    if (amt > remaining * 0.5) { recommendation = 'delay'; confidence = 70; reasoning = `This payment is ${Math.round((amt/remaining)*100)}% of your remaining budget.`; }
    else if (amt > income * 0.2) { recommendation = 'review'; confidence = 75; reasoning = `Large payment — ${Math.round((amt/income)*100)}% of monthly income.`; }
    else { recommendation = 'proceed'; confidence = 90; reasoning = `Payment is within safe limits. Remaining budget: ₹${remaining.toLocaleString('en-IN')}.`; }

    let aiDecision = null;
    try {
      const prompt = `User wants to pay ₹${amt} for "${description}" (${category}). Monthly income: ₹${income}, spent this month: ₹${monthSpent}, remaining: ₹${remaining}. Should they proceed, delay, or review? Give a 2-sentence decision with reasoning.`;
      aiDecision = await askGemini('You are a financial decision engine. Be direct.', prompt);
    } catch(e) {}

    res.json({ recommendation, confidence, reasoning, ai_decision: aiDecision, remaining_budget: parseFloat(remaining.toFixed(2)), amount: amt });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 5. GET /api/pro/auto-cancel ───────────────────────────────────────────────
exports.getAutoCancelSuggestions = async (req, res) => {
  try {
    const [subs] = await db.query(
      `SELECT * FROM subscriptions WHERE user_id=? AND is_active=1`,
      [req.user.id]
    );
    const today = new Date();
    const toCancel = subs.filter(s => {
      const lastUsed = s.last_used_date ? new Date(s.last_used_date) : null;
      const days = lastUsed ? Math.floor((today - lastUsed) / 86400000) : 999;
      return days > 30;
    }).map(s => {
      const lastUsed = s.last_used_date ? new Date(s.last_used_date) : null;
      const days = lastUsed ? Math.floor((today - lastUsed) / 86400000) : 999;
      const monthly = s.billing_cycle === 'yearly' ? parseFloat(s.amount)/12 : s.billing_cycle === 'quarterly' ? parseFloat(s.amount)/3 : parseFloat(s.amount);
      return { ...s, days_unused: days, monthly_cost: parseFloat(monthly.toFixed(2)), annual_waste: parseFloat((monthly * 12).toFixed(2)) };
    }).sort((a, b) => b.monthly_cost - a.monthly_cost);

    const totalWaste = toCancel.reduce((s, a) => s + a.monthly_cost, 0);
    res.json({ cancel_suggestions: toCancel, monthly_waste: parseFloat(totalWaste.toFixed(2)), annual_waste: parseFloat((totalWaste * 12).toFixed(2)), count: toCancel.length });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 6. GET /api/pro/bundle-suggestion ────────────────────────────────────────
exports.getBundleSuggestion = async (req, res) => {
  try {
    const [subs] = await db.query(
      `SELECT service_name, amount, billing_cycle, category FROM subscriptions WHERE user_id=? AND is_active=1`,
      [req.user.id]
    );
    const totalMonthly = subs.reduce((s, sub) => {
      const m = sub.billing_cycle === 'yearly' ? parseFloat(sub.amount)/12 : sub.billing_cycle === 'quarterly' ? parseFloat(sub.amount)/3 : parseFloat(sub.amount);
      return s + m;
    }, 0);

    let suggestion = null;
    try {
      const prompt = `User has these subscriptions: ${JSON.stringify(subs.map(s => ({name: s.service_name, monthly: s.amount})))}. Total monthly: ₹${totalMonthly.toFixed(0)}. Suggest 2-3 bundle combinations or alternatives that could save money. Be specific with service names and estimated savings.`;
      suggestion = await askGemini('You are a subscription optimization expert familiar with Indian streaming and software services.', prompt);
    } catch(e) { suggestion = `You spend ₹${totalMonthly.toFixed(0)}/month on ${subs.length} subscriptions. Consider bundling streaming services or switching to annual plans for 15-20% savings.`; }

    res.json({ subscriptions: subs, total_monthly: parseFloat(totalMonthly.toFixed(2)), ai_suggestion: suggestion });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 7. GET /api/pro/reward-stacking ──────────────────────────────────────────
exports.getRewardStacking = async (req, res) => {
  try {
    const [rewards] = await db.query(
      `SELECT * FROM rewards WHERE user_id=? AND status='pending' ORDER BY expiry_date ASC`,
      [req.user.id]
    );
    const total = rewards.reduce((s, r) => s + parseFloat(r.amount), 0);

    let strategy = null;
    try {
      const prompt = `User has these rewards: ${JSON.stringify(rewards.map(r => ({platform: r.platform, amount: r.amount, type: r.reward_type, expiry: r.expiry_date})))}. Total: ₹${total.toFixed(0)}. Design a reward stacking strategy — which to use first, which to combine, and how to maximize value. Be specific.`;
      strategy = await askGemini('You are a rewards optimization expert.', prompt);
    } catch(e) { strategy = rewards.length ? `Stack your ${rewards[0]?.platform} rewards first (₹${rewards[0]?.amount}) as they expire soonest. Total stackable value: ₹${total.toFixed(0)}.` : 'No rewards to stack currently.'; }

    res.json({ rewards, total_value: parseFloat(total.toFixed(2)), ai_strategy: strategy });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 8. GET /api/pro/auto-redeem ───────────────────────────────────────────────
exports.getAutoRedeemPlan = async (req, res) => {
  try {
    const [rewards] = await db.query(
      `SELECT * FROM rewards WHERE user_id=? AND status='pending'
         AND expiry_date IS NOT NULL AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL 14 DAY)
       ORDER BY expiry_date ASC`,
      [req.user.id]
    );
    const [upcoming] = await db.query(
      `SELECT service_name, amount, next_debit_date FROM subscriptions
       WHERE user_id=? AND is_active=1 AND next_debit_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 14 DAY)`,
      [req.user.id]
    );

    const plan = rewards.map(r => {
      const days = r.expiry_date ? Math.ceil((new Date(r.expiry_date) - new Date()) / 86400000) : 999;
      const matchedSub = upcoming.find(s => s.service_name.toLowerCase().includes(r.platform.toLowerCase()));
      return { ...r, days_left: days, auto_redeem_for: matchedSub?.service_name || 'Next purchase', urgency: days <= 3 ? 'critical' : days <= 7 ? 'high' : 'medium' };
    });

    res.json({ auto_redeem_plan: plan, count: plan.length, total_value: parseFloat(plan.reduce((s, r) => s + parseFloat(r.amount), 0).toFixed(2)) });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 9. GET /api/pro/behavioral-fraud ─────────────────────────────────────────
exports.getBehavioralFraud = async (req, res) => {
  try {
    const [patterns] = await db.query(
      `SELECT HOUR(transaction_date) AS hour, DAYOFWEEK(transaction_date) AS dow,
              category, AVG(amount) AS avg_amt, COUNT(*) AS count
       FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)
       GROUP BY hour, dow, category`,
      [req.user.id]
    );
    const [recent] = await db.query(
      `SELECT * FROM transactions WHERE user_id=? AND type='debit' AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
       ORDER BY transaction_date DESC LIMIT 20`,
      [req.user.id]
    );

    // Score each recent transaction against behavioral baseline
    const scored = recent.map(txn => {
      const hour = new Date(txn.transaction_date).getHours();
      const dow = new Date(txn.transaction_date).getDay() + 1;
      const baseline = patterns.find(p => p.category === txn.category && Math.abs(p.hour - hour) <= 2);
      let anomalyScore = 0;
      const flags = [];
      if (!baseline) { anomalyScore += 30; flags.push('No behavioral baseline for this pattern'); }
      else if (parseFloat(txn.amount) > parseFloat(baseline.avg_amt) * 2.5) { anomalyScore += 35; flags.push('Amount 2.5x above behavioral average'); }
      if (hour >= 0 && hour < 5) { anomalyScore += 25; flags.push('Unusual hour (midnight-5am)'); }
      return { ...txn, anomaly_score: anomalyScore, flags, risk: anomalyScore >= 50 ? 'high' : anomalyScore >= 25 ? 'medium' : 'low' };
    });

    const highRisk = scored.filter(t => t.risk === 'high');
    res.json({ scored_transactions: scored.slice(0, 10), high_risk_count: highRisk.length, behavioral_patterns: patterns.length, overall_risk: highRisk.length > 1 ? 'high' : highRisk.length === 1 ? 'medium' : 'low' });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 10. GET /api/pro/behavior-biometrics ─────────────────────────────────────
exports.getBehaviorBiometrics = async (req, res) => {
  try {
    // Analyze login patterns and transaction timing as behavioral biometrics
    const [loginPatterns] = await db.query(
      `SELECT HOUR(logged_in_at) AS hour, DAYOFWEEK(logged_in_at) AS dow, COUNT(*) AS count
       FROM login_sessions WHERE user_id=? GROUP BY hour, dow ORDER BY count DESC`,
      [req.user.id]
    ).catch(() => [[]]);

    const [txnPatterns] = await db.query(
      `SELECT HOUR(transaction_date) AS hour, COUNT(*) AS count, AVG(amount) AS avg_amount
       FROM transactions WHERE user_id=? AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
       GROUP BY hour ORDER BY count DESC`,
      [req.user.id]
    );

    const peakLoginHour = loginPatterns[0]?.hour || 9;
    const peakTxnHour = txnPatterns[0]?.hour || 12;
    const profile = {
      typical_login_hour: peakLoginHour,
      typical_transaction_hour: peakTxnHour,
      login_consistency: loginPatterns.length > 5 ? 'high' : 'low',
      transaction_regularity: txnPatterns.length > 10 ? 'regular' : 'irregular',
      risk_assessment: loginPatterns.length > 5 && txnPatterns.length > 10 ? 'low' : 'medium'
    };

    res.json({ biometric_profile: profile, login_patterns: loginPatterns.slice(0, 5), transaction_patterns: txnPatterns.slice(0, 5) });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 11. GET /api/pro/prepayment-optimizer ────────────────────────────────────
exports.getPrepaymentOptimizer = async (req, res) => {
  try {
    const [tables] = await db.query(`SHOW TABLES LIKE 'loans'`);
    if (!tables.length) return res.json({ message: 'No active loans found.', suggestions: [] });

    const [loans] = await db.query(`SELECT * FROM loans WHERE user_id=? AND status='active'`, [req.user.id]);
    if (!loans.length) return res.json({ message: 'No active loans found.', suggestions: [] });

    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const income = parseFloat(user[0]?.monthly_income || 0);

    const suggestions = loans.map(loan => {
      const outstanding = parseFloat(loan.outstanding_amount || loan.loan_amount || 0);
      const rate = parseFloat(loan.interest_rate || 10) / 100 / 12;
      const monthlyInterest = outstanding * rate;
      const prepayAmount = Math.min(income * 0.1, outstanding * 0.05);
      const interestSaved = prepayAmount * rate * 12;
      return { loan_id: loan.id, loan_type: loan.loan_type, outstanding, monthly_interest: parseFloat(monthlyInterest.toFixed(2)), suggested_prepayment: parseFloat(prepayAmount.toFixed(2)), annual_interest_saved: parseFloat(interestSaved.toFixed(2)) };
    });

    let aiAdvice = null;
    try {
      const prompt = `User has these loans: ${JSON.stringify(suggestions)}. Monthly income: ₹${income}. Suggest optimal prepayment strategy — which loan to prepay first and how much. Use avalanche or snowball method as appropriate.`;
      aiAdvice = await askGemini('You are a loan optimization expert.', prompt);
    } catch(e) {}

    res.json({ suggestions, ai_advice: aiAdvice, total_monthly_interest: parseFloat(suggestions.reduce((s, l) => s + l.monthly_interest, 0).toFixed(2)) });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 12. GET /api/pro/personalized-rates ──────────────────────────────────────
exports.getPersonalizedRates = async (req, res) => {
  try {
    const [user] = await db.query('SELECT monthly_income, city, risk_profile FROM users WHERE id=?', [req.user.id]);
    const income = parseFloat(user[0]?.monthly_income || 0);
    const [txnSummary] = await db.query(
      `SELECT COALESCE(SUM(CASE WHEN type='debit' THEN amount ELSE 0 END),0) AS spent,
              COALESCE(SUM(CASE WHEN type='credit' THEN amount ELSE 0 END),0) AS income_actual
       FROM transactions WHERE user_id=? AND status='success'
         AND DATE_FORMAT(transaction_date,'%Y-%m')=DATE_FORMAT(CURDATE(),'%Y-%m')`,
      [req.user.id]
    );
    const spent = parseFloat(txnSummary[0].spent);
    const dti = income > 0 ? Math.round((spent / income) * 100) : 50;
    const creditScore = Math.max(600, Math.min(900, 750 - (dti - 30) * 2));

    const rates = [
      { type: 'Personal Loan', market_rate: '12-18%', your_rate: `${Math.max(10, 18 - Math.round((creditScore - 600) / 30))}%`, eligible: creditScore > 650 },
      { type: 'Home Loan', market_rate: '8.5-10%', your_rate: `${Math.max(8, 10 - Math.round((creditScore - 600) / 60))}%`, eligible: creditScore > 700 },
      { type: 'Vehicle Loan', market_rate: '9-12%', your_rate: `${Math.max(8.5, 12 - Math.round((creditScore - 600) / 40))}%`, eligible: creditScore > 650 },
    ];

    res.json({ estimated_credit_score: creditScore, dti_ratio: dti, personalized_rates: rates, income, monthly_spend: spent });
  } catch(err) { res.status(500).json({ error: err.message }); }
};

// ── 13. GET /api/pro/auto-tax-summary ────────────────────────────────────────
exports.getAutoTaxSummary = async (req, res) => {
  try {
    const year = new Date().getFullYear();
    const [user] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const income = parseFloat(user[0]?.monthly_income || 0);
    const annualIncome = income * 12;

    const [byCategory] = await db.query(
      `SELECT category, SUM(amount) AS total FROM transactions
       WHERE user_id=? AND type='debit' AND status='success' AND YEAR(transaction_date)=?
       GROUP BY category`,
      [req.user.id, year]
    );
    const catMap = {};
    byCategory.forEach(c => catMap[c.category] = parseFloat(c.total));

    const investments = catMap['investment'] || 0;
    const insurance   = catMap['insurance']  || 0;
    const rent        = catMap['rent']        || 0;

    // ── Deductions (Old Regime) ──
    const deduction80C   = Math.min(investments, 150000);
    const deduction80D   = Math.min(insurance, 25000);
    const deductionHRA   = Math.min(rent * 0.4, 60000);
    const standardDeduction = 50000; // salaried standard deduction
    const totalDeductions = deduction80C + deduction80D + deductionHRA + standardDeduction;

    // ── Helper: compute base tax from slabs ──
    const computeBaseTax = (taxable, regime) => {
      let tax = 0;
      if (regime === 'old') {
        // Old regime slabs FY 2024-25
        if (taxable > 1500000)      tax = 187500 + (taxable - 1500000) * 0.30;
        else if (taxable > 1000000) tax = 112500 + (taxable - 1000000) * 0.20;
        else if (taxable > 500000)  tax = 12500  + (taxable - 500000)  * 0.20;
        else if (taxable > 250000)  tax = (taxable - 250000) * 0.05;
        // Rebate u/s 87A — if taxable <= 5L, tax = 0
        if (taxable <= 500000) tax = 0;
      } else {
        // New regime slabs FY 2024-25
        if (taxable > 1500000)      tax = 150000 + (taxable - 1500000) * 0.30;
        else if (taxable > 1200000) tax = 90000  + (taxable - 1200000) * 0.20;
        else if (taxable > 900000)  tax = 45000  + (taxable - 900000)  * 0.15;
        else if (taxable > 600000)  tax = 15000  + (taxable - 600000)  * 0.10;
        else if (taxable > 300000)  tax = (taxable - 300000) * 0.05;
        // Rebate u/s 87A — if taxable <= 7L, tax = 0 (new regime)
        if (taxable <= 700000) tax = 0;
      }
      return tax;
    };

    // ── Surcharge ──
    const computeSurcharge = (baseTax, taxable) => {
      if (taxable > 10000000)     return baseTax * 0.15; // 15% above ₹1Cr
      if (taxable > 5000000)      return baseTax * 0.10; // 10% above ₹50L
      return 0;
    };

    // ── Old Regime ──
    const oldTaxableIncome = Math.max(0, annualIncome - totalDeductions);
    const oldBaseTax       = computeBaseTax(oldTaxableIncome, 'old');
    const oldSurcharge     = computeSurcharge(oldBaseTax, oldTaxableIncome);
    const oldCess          = (oldBaseTax + oldSurcharge) * 0.04; // 4% H&E cess
    const oldTotalTax      = oldBaseTax + oldSurcharge + oldCess;

    // ── New Regime (no deductions except standard ₹75,000 from FY25) ──
    const newStandardDeduction = 75000;
    const newTaxableIncome = Math.max(0, annualIncome - newStandardDeduction);
    const newBaseTax       = computeBaseTax(newTaxableIncome, 'new');
    const newSurcharge     = computeSurcharge(newBaseTax, newTaxableIncome);
    const newCess          = (newBaseTax + newSurcharge) * 0.04;
    const newTotalTax      = newBaseTax + newSurcharge + newCess;

    // ── Comparison ──
    const betterRegime  = oldTotalTax <= newTotalTax ? 'old' : 'new';
    const taxSaving     = Math.abs(oldTotalTax - newTotalTax);

    // ── ITR-ready JSON export ──
    const itrExport = {
      assessment_year: `${year}-${year + 1}`,
      gross_total_income: Math.round(annualIncome),
      deductions: {
        standard_deduction_old: 50000,
        section_80C: Math.round(deduction80C),
        section_80D: Math.round(deduction80D),
        hra_exemption: Math.round(deductionHRA),
        total_deductions_old: Math.round(totalDeductions),
        standard_deduction_new: 75000,
        total_deductions_new: 75000
      },
      old_regime: {
        taxable_income: Math.round(oldTaxableIncome),
        base_tax: Math.round(oldBaseTax),
        surcharge: Math.round(oldSurcharge),
        cess_4_percent: Math.round(oldCess),
        total_tax_liability: Math.round(oldTotalTax),
        effective_rate_percent: annualIncome > 0 ? parseFloat(((oldTotalTax / annualIncome) * 100).toFixed(2)) : 0
      },
      new_regime: {
        taxable_income: Math.round(newTaxableIncome),
        base_tax: Math.round(newBaseTax),
        surcharge: Math.round(newSurcharge),
        cess_4_percent: Math.round(newCess),
        total_tax_liability: Math.round(newTotalTax),
        effective_rate_percent: annualIncome > 0 ? parseFloat(((newTotalTax / annualIncome) * 100).toFixed(2)) : 0
      },
      recommended_regime: betterRegime,
      tax_saving_by_choosing_recommended: Math.round(taxSaving)
    };

    let aiSummary = null;
    try {
      const prompt = `Generate a tax summary for FY ${year}-${year + 1}.
Annual income: ₹${annualIncome.toLocaleString('en-IN')}.
Old regime tax: ₹${Math.round(oldTotalTax).toLocaleString('en-IN')} (taxable: ₹${Math.round(oldTaxableIncome).toLocaleString('en-IN')}).
New regime tax: ₹${Math.round(newTotalTax).toLocaleString('en-IN')} (taxable: ₹${Math.round(newTaxableIncome).toLocaleString('en-IN')}).
Better regime: ${betterRegime} (saves ₹${Math.round(taxSaving).toLocaleString('en-IN')}).
Write 3 sentences: 1) which regime to choose and why, 2) key deductions used, 3) one actionable tip to reduce tax further.`;
      aiSummary = await askGemini('You are an Indian tax expert. Be specific and practical.', prompt);
    } catch (e) {}

    res.json({
      ...itrExport,
      // flat fields for backward compatibility
      financial_year: `${year}-${year + 1}`,
      annual_income: Math.round(annualIncome),
      taxable_income_old: Math.round(oldTaxableIncome),
      taxable_income_new: Math.round(newTaxableIncome),
      estimated_tax_old: Math.round(oldTotalTax),
      estimated_tax_new: Math.round(newTotalTax),
      better_regime: betterRegime,
      tax_saving: Math.round(taxSaving),
      effective_rate_old: itrExport.old_regime.effective_rate_percent,
      effective_rate_new: itrExport.new_regime.effective_rate_percent,
      itr_export: itrExport,
      ai_summary: aiSummary
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 14. POST /api/pro/financial-assistant ────────────────────────────────────
exports.getFinancialAssistant = async (req, res) => {
  try {
    const { question, context_type } = req.body;
    if (!question) return res.status(400).json({ error: 'Question is required.' });

    const [user] = await db.query('SELECT full_name, monthly_income, risk_profile FROM users WHERE id=?', [req.user.id]);
    const [txnSummary] = await db.query(
      `SELECT COALESCE(SUM(CASE WHEN type='debit' THEN amount ELSE 0 END),0) AS spent FROM transactions
       WHERE user_id=? AND status='success' AND DATE_FORMAT(transaction_date,'%Y-%m')=DATE_FORMAT(CURDATE(),'%Y-%m')`,
      [req.user.id]
    );

    const systemPrompt = `You are a full AI financial assistant for ${user[0]?.full_name}. Monthly income: ₹${user[0]?.monthly_income}, this month spent: ₹${txnSummary[0]?.spent}, risk profile: ${user[0]?.risk_profile}. Answer comprehensively with specific numbers and actionable advice.`;
    const answer = await askGemini(systemPrompt, question);

    res.json({ question, answer, context_type: context_type || 'general' });
  } catch(err) { res.status(500).json({ error: err.message }); }
};
