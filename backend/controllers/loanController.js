const db = require('../config/db');
const Groq = require('groq-sdk');
const memory = require('../utils/memoryService');

// ── Build complete financial context for loan analysis ──
const buildLoanContext = async (userId) => {
  const now = new Date();
  const month = now.toISOString().slice(0, 7);

  const [user] = await db.query('SELECT * FROM users WHERE id=?', [userId]);
  const u = user[0];
  const monthlyIncome = parseFloat(u.monthly_income || 0);

  // Current month spending
  const [spent] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
     WHERE user_id=? AND type='debit' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
    [userId, month]
  );
  const thisMonthExpenses = parseFloat(spent[0].total);

  // 6-month average expenses
  const [avgSpent] = await db.query(
    `SELECT COALESCE(AVG(monthly_total),0) AS avg FROM (
      SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS mon, SUM(amount) AS monthly_total
      FROM transactions WHERE user_id=? AND type='debit'
      AND transaction_date >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
      GROUP BY mon
    ) AS t`,
    [userId]
  );
  const avgMonthlyExpenses = parseFloat(avgSpent[0].avg) || thisMonthExpenses;

  // Existing EMI burden
  const [emiData] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
     WHERE user_id=? AND category='emi' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
    [userId, month]
  );
  const existingEMI = parseFloat(emiData[0].total);

  // Upcoming subscriptions next 30 days
  const [upcomingSubs] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS total FROM subscriptions
     WHERE user_id=? AND is_active=1
     AND next_debit_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 30 DAY)`,
    [userId]
  );
  const upcomingPayments = parseFloat(upcomingSubs[0].total);

  // Days until salary
  const salaryDate = u.salary_date || 1;
  const nextSalary = new Date(now.getFullYear(), now.getMonth() + (now.getDate() >= salaryDate ? 1 : 0), salaryDate);
  const daysUntilSalary = Math.ceil((nextSalary - now) / 86400000);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysRemaining = daysInMonth - now.getDate();

  // Projected remaining expenses this month
  const dailyAvg = avgMonthlyExpenses / daysInMonth;
  const projectedRemainingExpenses = dailyAvg * daysRemaining;
  const projectedMonthTotal = thisMonthExpenses + projectedRemainingExpenses;

  // Safe balance calculations
  const emergencyFund = monthlyIncome * 0.10;
  const currentSafeBalance = Math.max(0, monthlyIncome - thisMonthExpenses - emergencyFund - upcomingPayments);
  const projectedMonthEndBalance = Math.max(0, monthlyIncome - projectedMonthTotal - emergencyFund);

  // Max affordable EMI (standard: 40% of income minus existing EMIs)
  const maxEMI = Math.max(0, (monthlyIncome * 0.40) - existingEMI);
  const currentEMIBurden = monthlyIncome > 0 ? (existingEMI / monthlyIncome) * 100 : 0;

  // User's registered banks
  const [bankAccounts] = await db.query(
    `SELECT DISTINCT bank_name FROM user_bank_accounts WHERE user_id=?`,
    [userId]
  );
  const userBanks = bankAccounts.map(b => b.bank_name.toLowerCase());

  // Approval probability estimate
  const approvalScore = Math.min(100, Math.max(20,
    (monthlyIncome > 50000 ? 30 : monthlyIncome > 25000 ? 20 : 10) +
    (currentEMIBurden < 30 ? 30 : currentEMIBurden < 50 ? 15 : 0) +
    (avgMonthlyExpenses < monthlyIncome * 0.6 ? 20 : 10) +
    (daysUntilSalary < 10 ? 10 : 5) + 10
  ));

  return {
    u, monthlyIncome, thisMonthExpenses, avgMonthlyExpenses,
    existingEMI, upcomingPayments, daysUntilSalary, daysRemaining,
    projectedMonthTotal, projectedRemainingExpenses,
    emergencyFund, currentSafeBalance, projectedMonthEndBalance,
    maxEMI, currentEMIBurden, approvalScore, userBanks, now, month
  };
};

// ── Calculate loan details ──
const calcLoan = (scheme, principal, ctx) => {
  const rate = ((scheme.interest_rate_min + scheme.interest_rate_max) / 2) / 100 / 12;
  const tenure = scheme.max_tenure_months || 60;
  const emi = rate > 0 ? principal * rate * Math.pow(1 + rate, tenure) / (Math.pow(1 + rate, tenure) - 1) : principal / tenure;
  const totalPayable = emi * tenure;
  const totalInterest = totalPayable - principal;
  const processingFee = scheme.processing_fee_flat || (principal * (scheme.processing_fee_percent || 0) / 100);
  const realCost = totalPayable + processingFee;
  const emiAfterLoan = ctx.existingEMI + emi;
  const emiBurdenAfter = ctx.monthlyIncome > 0 ? (emiAfterLoan / ctx.monthlyIncome) * 100 : 100;
  const stressLevel = emiBurdenAfter < 30 ? 'safe' : emiBurdenAfter < 50 ? 'moderate' : 'dangerous';
  const approvalChance = Math.max(10, ctx.approvalScore - (emiBurdenAfter > 50 ? 20 : 0));
  const isTrap = scheme.interest_rate_min > 24 || (scheme.interest_rate_max - scheme.interest_rate_min) > 10;
  const endDate = new Date(ctx.now);
  endDate.setMonth(endDate.getMonth() + tenure);

  return { emi: Math.round(emi), totalInterest: Math.round(totalInterest), totalPayable: Math.round(totalPayable), processingFee: Math.round(processingFee), realCost: Math.round(realCost), tenure, emiBurdenAfter: parseFloat(emiBurdenAfter.toFixed(1)), stressLevel, approvalChance, isTrap, debtFreeDate: endDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) };
};

// ── GET /api/loans/context ──
exports.getContext = async (req, res) => {
  try {
    const ctx = await buildLoanContext(req.user.id);
    res.json({
      monthly_income: ctx.monthlyIncome,
      this_month_expenses: ctx.thisMonthExpenses,
      avg_monthly_expenses: ctx.avgMonthlyExpenses,
      existing_emi: ctx.existingEMI,
      upcoming_payments: ctx.upcomingPayments,
      current_safe_balance: ctx.currentSafeBalance,
      projected_month_end_balance: ctx.projectedMonthEndBalance,
      max_affordable_emi: ctx.maxEMI,
      current_emi_burden_percent: parseFloat(ctx.currentEMIBurden.toFixed(1)),
      approval_score: ctx.approvalScore,
      days_until_salary: ctx.daysUntilSalary,
      user_banks: ctx.userBanks,
      stress_level: ctx.currentEMIBurden < 30 ? 'safe' : ctx.currentEMIBurden < 50 ? 'moderate' : 'dangerous'
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/loans/schemes ──
exports.getSchemes = async (req, res) => {
  try {
    const { loan_type, amount } = req.query;
    const ctx = await buildLoanContext(req.user.id);
    const principal = parseFloat(amount) || 100000;

    let query = 'SELECT * FROM loan_schemes WHERE is_active=1';
    const params = [];
    if (loan_type) { query += ' AND loan_type=?'; params.push(loan_type); }
    query += ' ORDER BY bank_name, loan_type';
    const [schemes] = await db.query(query, params);

    const enrich = (s) => {
      const calc = calcLoan(s, principal, ctx);
      const isUserBank = ctx.userBanks.some(b =>
        s.bank_name.toLowerCase().includes(b.toLowerCase()) ||
        b.toLowerCase().includes(s.bank_name.toLowerCase())
      );
      const bankBoost = isUserBank ? 20 : 0;
      return {
        ...s, ...calc,
        fits_budget: calc.emi <= ctx.maxEMI,
        is_user_bank: isUserBank,
        rank_score: (calc.approvalChance * 0.4) + ((100 - calc.emiBurdenAfter) * 0.3) +
                    ((1 - calc.realCost / (principal * 3)) * 30) + bankBoost
      };
    };

    const enriched = schemes.map(enrich).sort((a, b) => b.rank_score - a.rank_score);

    // Split: user's banks vs other banks
    const userBankSchemes = enriched.filter(s => s.is_user_bank);
    const otherBankSchemes = enriched.filter(s => !s.is_user_bank);

    // Top 3: prefer user's banks first, fill with others if needed
    const top3 = [...userBankSchemes, ...otherBankSchemes].slice(0, 3);

    res.json({
      schemes: enriched,
      user_bank_schemes: userBankSchemes,
      other_bank_schemes: otherBankSchemes,
      top3,
      has_registered_banks: ctx.userBanks.length > 0,
      context: { max_emi: ctx.maxEMI, approval_score: ctx.approvalScore, current_burden: ctx.currentEMIBurden }
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/loans/calculate ──
exports.calculate = async (req, res) => {
  try {
    const { principal, interest_rate, tenure_months, processing_fee } = req.body;
    const ctx = await buildLoanContext(req.user.id);
    const rate = parseFloat(interest_rate) / 100 / 12;
    const n = parseInt(tenure_months);
    const P = parseFloat(principal);
    const emi = rate > 0 ? P * rate * Math.pow(1 + rate, n) / (Math.pow(1 + rate, n) - 1) : P / n;
    const totalPayable = emi * n;
    const totalInterest = totalPayable - P;
    const fee = parseFloat(processing_fee) || 0;
    const realCost = totalPayable + fee;
    const emiAfter = ctx.existingEMI + emi;
    const burdenAfter = ctx.monthlyIncome > 0 ? (emiAfter / ctx.monthlyIncome) * 100 : 100;
    const endDate = new Date(); endDate.setMonth(endDate.getMonth() + n);

    // Prepayment benefit (if user prepays 20% after 1 year)
    const prepayAmount = P * 0.2;
    const remainingAfterPrepay = P - prepayAmount;
    const newEMI = rate > 0 ? remainingAfterPrepay * rate * Math.pow(1 + rate, n - 12) / (Math.pow(1 + rate, n - 12) - 1) : remainingAfterPrepay / (n - 12);
    const interestSaved = totalInterest - ((newEMI * (n - 12)) - remainingAfterPrepay);

    res.json({
      emi: Math.round(emi), total_interest: Math.round(totalInterest),
      total_payable: Math.round(totalPayable), real_cost: Math.round(realCost),
      emi_burden_after: parseFloat(burdenAfter.toFixed(1)),
      stress_level: burdenAfter < 30 ? 'safe' : burdenAfter < 50 ? 'moderate' : 'dangerous',
      fits_budget: emi <= ctx.maxEMI,
      debt_free_date: endDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
      prepayment_benefit: { prepay_amount: Math.round(prepayAmount), interest_saved: Math.round(interestSaved) },
      cibil_estimate: Math.min(900, Math.max(300, 500 + ctx.approvalScore * 3 + (burdenAfter < 30 ? 100 : 0))),
      max_affordable_emi: Math.round(ctx.maxEMI),
      current_safe_balance: Math.round(ctx.currentSafeBalance)
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/loans/chat ──
exports.chat = async (req, res) => {
  try {
    const { message, session_id } = req.body;
    if (!message) return res.status(400).json({ error: 'Message required.' });
    if (!process.env.GROQ_API_KEY) return res.status(500).json({ error: 'Groq API key not configured.' });

    const sid = session_id || 'loan_' + Date.now();
    const ctx = await buildLoanContext(req.user.id);

    // Check free plan limit
    const [user] = await db.query('SELECT subscription_plan FROM users WHERE id=?', [req.user.id]);
    if (user[0].subscription_plan === 'free') {
      const today = new Date().toISOString().slice(0, 10);
      const [count] = await db.query(
        `SELECT COUNT(*) AS cnt FROM chatbot_history WHERE user_id=? AND role='user' AND DATE(created_at)=? AND session_id LIKE 'loan_%'`,
        [req.user.id, today]
      );
      if (count[0].cnt >= 10) return res.status(429).json({ error: 'Daily limit reached. Upgrade for unlimited loan advice.' });
    }

    // Get loan schemes for context
    const [schemes] = await db.query('SELECT * FROM loan_schemes WHERE is_active=1 LIMIT 10');
    const schemesSummary = schemes.map(s => {
      const calc = calcLoan(s, 100000, ctx);
      return s.bank_name + ' ' + s.loan_type + ': ' + s.interest_rate_min + '-' + s.interest_rate_max + '%, EMI ~₹' + calc.emi + '/month for ₹1L, approval chance ' + calc.approvalChance + '%';
    }).join('\n');

    const systemPrompt = `You are LoanBot, a smart financial advisor for FINLIFE India specializing in loans and borrowing decisions. You answer loan questions AND related financial topics like SIP vs loan comparisons, savings goals, investment alternatives to loans, and debt management.
Today: ${ctx.now.toDateString()}

USER FINANCIAL SNAPSHOT:
- Monthly Income: ₹${ctx.monthlyIncome.toLocaleString('en-IN')}
- This Month Expenses: ₹${ctx.thisMonthExpenses.toLocaleString('en-IN')}
- 6-Month Avg Expenses: ₹${ctx.avgMonthlyExpenses.toLocaleString('en-IN')}
- Existing EMI Burden: ₹${ctx.existingEMI.toLocaleString('en-IN')}/month (${ctx.currentEMIBurden.toFixed(1)}% of income)
- Upcoming Payments (30 days): ₹${ctx.upcomingPayments.toLocaleString('en-IN')}
- Current Safe Balance: ₹${ctx.currentSafeBalance.toLocaleString('en-IN')}
- Projected Month-End Balance: ₹${ctx.projectedMonthEndBalance.toLocaleString('en-IN')}
- Max Affordable EMI: ₹${ctx.maxEMI.toLocaleString('en-IN')}/month
- Days Until Salary: ${ctx.daysUntilSalary}
- Approval Score: ${ctx.approvalScore}/100
- User's Banks: ${ctx.userBanks.join(', ') || 'Not registered'}
- EMI Stress Level: ${ctx.currentEMIBurden < 30 ? 'SAFE' : ctx.currentEMIBurden < 50 ? 'MODERATE' : 'DANGEROUS'}

AVAILABLE LOAN SCHEMES:
${schemesSummary}

RULES:
1. Always use user's actual financial data above — give specific ₹ amounts
2. Never suggest EMI > ₹${ctx.maxEMI.toLocaleString('en-IN')} (max affordable)
3. Flag any loan with interest > 24% as potential trap
4. Always mention real cost (principal + interest + fees)
5. Consider upcoming payments before suggesting loan timing
6. If EMI burden would exceed 50%, warn strongly
7. Recommend top 3 loans when asked, ranked by: lowest real cost + highest approval + lowest stress
8. For SIP vs loan questions — compare both options with actual ₹ numbers using user's safe balance
9. For savings goals (like buying a house/car) — advise whether loan or SIP makes more sense given their finances
10. Never say "I can't provide financial advice" — you ARE the financial advisor, always give a concrete answer`;

    // Get last 8 messages of this loan session
    const [history] = await db.query(
      `SELECT role, message FROM chatbot_history WHERE user_id=? AND session_id=? ORDER BY created_at DESC LIMIT 8`,
      [req.user.id, sid]
    );

    // ── Inject long-term memory ──
    const memoryContext = await memory.buildMemoryContext(req.user.id);
    const fullSystemPrompt = memoryContext
      ? systemPrompt + '\n' + memoryContext
      : systemPrompt;

    const messages = [{ role: 'system', content: fullSystemPrompt }];
    history.reverse().forEach(h => messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.message }));
    messages.push({ role: 'user', content: message });

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const response = await groq.chat.completions.create({ model: 'llama-3.1-8b-instant', messages, max_tokens: 1024, temperature: 0.3 });
    const reply = response.choices[0].message.content;

    await db.query(
      `INSERT INTO chatbot_history (user_id, session_id, role, message) VALUES (?,?,?,?),(?,?,?,?)`,
      [req.user.id, sid, 'user', message, req.user.id, sid, 'assistant', reply]
    );

    // ── Update memory in background ──
    Promise.all([
      memory.trackTopics(req.user.id, message, 'loanbot'),
      memory.extractFacts(req.user.id, message, 'loanbot')
    ]).catch(e => console.log('[Memory] LoanBot memory error:', e.message));

    // ── Summarize previous session if new session ──
    if (!session_id) {
      const [lastSession] = await db.query(
        `SELECT session_id FROM chatbot_history
         WHERE user_id=? AND session_id != ? AND session_id LIKE 'loan_%'
         ORDER BY created_at DESC LIMIT 1`,
        [req.user.id, sid]
      );
      if (lastSession.length) {
        memory.summarizeSession(req.user.id, lastSession[0].session_id, 'loanbot')
          .catch(e => console.log('[Memory] LoanBot summarize error:', e.message));
      }
    }

    res.json({ reply, session_id: sid });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/loans/chat/history ──
exports.getChatHistory = async (req, res) => {
  try {
    const { session_id } = req.query;
    let query = `SELECT * FROM chatbot_history WHERE user_id=? AND session_id LIKE 'loan_%'`;
    const params = [req.user.id];
    if (session_id) { query = `SELECT * FROM chatbot_history WHERE user_id=? AND session_id=?`; params.push(session_id); }
    query += ' ORDER BY created_at ASC LIMIT 200';
    const [rows] = await db.query(query, params);
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/loans/scrape (manual trigger) ──
exports.scrapeSchemes = async (req, res) => {
  try {
    const { scrapeAll } = require('../utils/loanScraper');
    res.json({ message: 'Scrape job started in background.' });
    // Run async without blocking response
    scrapeAll().then(r => console.log('[Scrape complete]', r)).catch(e => console.error('[Scrape error]', e.message));
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/loans/scrape/status ──
exports.scrapeStatus = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT bank_name, loan_type, source, last_scraped_at, is_active, updated_at
       FROM loan_schemes ORDER BY last_scraped_at DESC`
    );
    const [stale] = await db.query(
      `SELECT COUNT(*) AS cnt FROM loan_schemes WHERE source='scraped' AND last_scraped_at < DATE_SUB(NOW(), INTERVAL 24 HOUR)`
    );
    res.json({ schemes: rows, stale_count: stale[0].cnt, total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/loans/vs-sip ──
// ── POST /api/loans/vs-sip ── Feature #2: Loan vs SIP Battle
exports.loanVsSIP = async (req, res) => {
  try {
    const { goal_amount, loan_interest_rate, loan_tenure_months, sip_return_percent } = req.body;
    const ctx = await buildLoanContext(req.user.id);
    const G = parseFloat(goal_amount);
    const loanRate = parseFloat(loan_interest_rate) / 100 / 12;
    const n = parseInt(loan_tenure_months);
    const sipRate = parseFloat(sip_return_percent || 12) / 100 / 12;

    const loanEMI = loanRate > 0 ? G * loanRate * Math.pow(1 + loanRate, n) / (Math.pow(1 + loanRate, n) - 1) : G / n;
    const loanTotalCost = loanEMI * n;
    const loanInterestPaid = loanTotalCost - G;
    const loanFitsNow = loanEMI <= ctx.maxEMI;

    const sipMonthly = sipRate > 0 ? G * sipRate / (((Math.pow(1 + sipRate, n) - 1) * (1 + sipRate))) : G / n;
    const sipTotalInvested = sipMonthly * n;
    const sipReturns = G - sipTotalInvested;
    const sipFitsNow = sipMonthly <= ctx.currentSafeBalance;

    const winner = sipTotalInvested < loanTotalCost ? 'sip' : 'loan';
    const saving = Math.abs(loanTotalCost - sipTotalInvested);

    res.json({
      goal_amount: G,
      loan: { monthly_emi: Math.round(loanEMI), total_cost: Math.round(loanTotalCost), interest_paid: Math.round(loanInterestPaid), fits_budget: loanFitsNow, you_get_it: 'NOW', verdict: loanFitsNow ? 'Affordable' : 'EMI exceeds your max ' + Math.round(ctx.maxEMI).toLocaleString('en-IN') },
      sip: { monthly_sip: Math.round(sipMonthly), total_invested: Math.round(sipTotalInvested), returns_earned: Math.round(sipReturns), fits_budget: sipFitsNow, you_get_it: 'In ' + n + ' months', verdict: sipFitsNow ? 'Affordable' : 'SIP exceeds safe balance' },
      winner,
      saving: Math.round(saving),
      recommendation: winner === 'sip' ? 'SIP wins — you save Rs.' + Math.round(saving).toLocaleString('en-IN') + ' by investing instead of taking a loan.' : 'Loan wins if you need it NOW. But it costs Rs.' + Math.round(saving).toLocaleString('en-IN') + ' more than saving via SIP.'
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/loans/health-score ── Feature #4: Loan Health Score
exports.getLoanHealthScore = async (req, res) => {
  try {
    const ctx = await buildLoanContext(req.user.id);
    const scores = [];
    const factors = [];

    // Factor 1: EMI Burden (max 25 points)
    const emiBurdenScore = ctx.currentEMIBurden < 20 ? 25 : ctx.currentEMIBurden < 30 ? 20 : ctx.currentEMIBurden < 40 ? 12 : ctx.currentEMIBurden < 50 ? 5 : 0;
    scores.push(emiBurdenScore);
    factors.push({ name: 'EMI Burden', score: emiBurdenScore, max: 25, status: emiBurdenScore >= 20 ? 'good' : emiBurdenScore >= 10 ? 'moderate' : 'poor', detail: `Current EMI is ${ctx.currentEMIBurden.toFixed(1)}% of income. ${ctx.currentEMIBurden < 30 ? 'Healthy.' : ctx.currentEMIBurden < 50 ? 'Moderate — try to reduce.' : 'High — risky for new loans.'}` });

    // Factor 2: Spending Consistency (max 20 points)
    const [monthlySpends] = await db.query(
      `SELECT SUM(amount) AS total FROM transactions WHERE user_id=? AND type='debit' AND transaction_date >= DATE_SUB(NOW(), INTERVAL 6 MONTH) GROUP BY DATE_FORMAT(transaction_date,'%Y-%m')`,
      [req.user.id]
    );
    let spendConsistencyScore = 10;
    if (monthlySpends.length >= 3) {
      const amounts = monthlySpends.map(r => parseFloat(r.total));
      const avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
      const variance = amounts.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / amounts.length;
      const cv = Math.sqrt(variance) / avg;
      spendConsistencyScore = cv < 0.15 ? 20 : cv < 0.30 ? 15 : cv < 0.50 ? 8 : 3;
    }
    scores.push(spendConsistencyScore);
    factors.push({ name: 'Spending Consistency', score: spendConsistencyScore, max: 20, status: spendConsistencyScore >= 15 ? 'good' : spendConsistencyScore >= 8 ? 'moderate' : 'poor', detail: spendConsistencyScore >= 15 ? 'Your monthly spending is consistent — banks like this.' : 'Your spending varies a lot month to month — can reduce approval chances.' });

    // Factor 3: Salary Regularity (max 20 points)
    const [salaryCredits] = await db.query(
      `SELECT COUNT(*) AS cnt FROM transactions WHERE user_id=? AND category='salary' AND type='credit' AND transaction_date >= DATE_SUB(NOW(), INTERVAL 6 MONTH)`,
      [req.user.id]
    );
    const salaryScore = salaryCredits[0].cnt >= 5 ? 20 : salaryCredits[0].cnt >= 3 ? 14 : salaryCredits[0].cnt >= 1 ? 8 : 4;
    scores.push(salaryScore);
    factors.push({ name: 'Salary Regularity', score: salaryScore, max: 20, status: salaryScore >= 14 ? 'good' : salaryScore >= 8 ? 'moderate' : 'poor', detail: salaryScore >= 14 ? 'Regular salary credits detected — strong positive signal.' : 'Add salary transactions to improve this score.' });

    // Factor 4: Investment Habit (max 20 points)
    const [invCount] = await db.query(
      `SELECT COUNT(DISTINCT DATE_FORMAT(investment_date,'%Y-%m')) AS months FROM investments WHERE user_id=? AND investment_date >= DATE_SUB(NOW(), INTERVAL 6 MONTH)`,
      [req.user.id]
    );
    const invScore = invCount[0].months >= 5 ? 20 : invCount[0].months >= 3 ? 14 : invCount[0].months >= 1 ? 8 : 2;
    scores.push(invScore);
    factors.push({ name: 'Investment Habit', score: invScore, max: 20, status: invScore >= 14 ? 'good' : invScore >= 8 ? 'moderate' : 'poor', detail: invScore >= 14 ? 'Regular investments show financial discipline — banks value this.' : 'Start investing regularly to improve your loan health.' });

    // Factor 5: Emergency Fund (max 15 points)
    const efRatio = ctx.monthlyIncome > 0 ? ctx.currentSafeBalance / ctx.monthlyIncome : 0;
    const efScore = efRatio >= 0.3 ? 15 : efRatio >= 0.15 ? 10 : efRatio >= 0.05 ? 5 : 0;
    scores.push(efScore);
    factors.push({ name: 'Emergency Fund', score: efScore, max: 15, status: efScore >= 10 ? 'good' : efScore >= 5 ? 'moderate' : 'poor', detail: efScore >= 10 ? 'Good emergency buffer maintained.' : 'Low emergency fund — risky if income disrupts.' });

    const totalScore = scores.reduce((a, b) => a + b, 0);
    const grade = totalScore >= 80 ? 'Excellent' : totalScore >= 65 ? 'Good' : totalScore >= 50 ? 'Fair' : totalScore >= 35 ? 'Poor' : 'Very Poor';
    const gradeColor = totalScore >= 80 ? 'success' : totalScore >= 65 ? 'success' : totalScore >= 50 ? 'warning' : 'danger';

    const improvements = factors.filter(f => f.status !== 'good').map(f => f.detail);

    res.json({ score: totalScore, max: 100, grade, grade_color: gradeColor, factors, improvements, max_loan_eligible: Math.round(ctx.maxEMI * 60 * 0.7), approval_probability: ctx.approvalScore });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/loans/decode-clause ── Feature #10: Hidden Clause Decoder
exports.decodeClause = async (req, res) => {
  try {
    const { clause_text } = req.body;
    if (!clause_text) return res.status(400).json({ error: 'Clause text is required.' });
    if (!process.env.GROQ_API_KEY) return res.status(500).json({ error: 'Groq API key not configured.' });

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const systemContent = 'You are a loan agreement expert for Indian banks. Analyze loan agreement clauses and respond ONLY with valid JSON: {"plain_english":"Simple 1-2 sentence explanation","risk_level":"low|medium|high","flags":["concern1"],"borrower_impact":"How this affects the borrower","is_standard":true,"watch_out":"Most important thing to know or negotiate"}. Common Indian loan traps: forced insurance bundling, floating rate resets, prepayment penalties, processing fee non-refund, unilateral rate change clauses.';

    const response = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages: [
        { role: 'system', content: systemContent },
        { role: 'user', content: 'Analyze this loan clause: ' + clause_text }
      ],
      max_tokens: 500,
      temperature: 0.1
    });

    const match = response.choices[0].message.content.trim().match(/\{[\s\S]*\}/);
    if (!match) return res.status(500).json({ error: 'Could not parse AI response.' });
    const result = JSON.parse(match[0]);
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
};


// ── GET /api/loans/decision ──
exports.getDecision = async (req, res) => {
  try {
    const { loan_amount, tenure } = req.query;
    const { runDecisionEngine } = require('../services/loanDecisionService');
    const result = await runDecisionEngine(
      req.user.id,
      loan_amount ? parseFloat(loan_amount) : null,
      tenure ? parseInt(tenure) : 60
    );
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
};
