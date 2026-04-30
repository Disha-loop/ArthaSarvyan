const db = require('../config/db');
const Groq = require('groq-sdk');

// Cache — 5 min TTL
const cache = new Map();
const getCached = (key) => {
  const e = cache.get(key);
  if (!e) return null;
  if (Date.now() - e.time > 300000) { cache.delete(key); return null; }
  return e.data;
};
const setCache = (key, data) => cache.set(key, { data, time: Date.now() });

// ── Pure math — server does all calculations ──
const calcEMI = (principal, annualRate, months) => {
  const r = annualRate / 100 / 12;
  if (!r || !months) return Math.round(principal / (months || 1));
  return Math.round(principal * r * Math.pow(1 + r, months) / (Math.pow(1 + r, months) - 1));
};

const getRiskLevel = (ratio) => {
  if (ratio < 30) return { level: 'safe', label: 'Safe' };
  if (ratio < 50) return { level: 'moderate', label: 'Moderate' };
  return { level: 'risky', label: 'Risky' };
};

const getAffordability = (safeEMI, availableEMI) => {
  if (safeEMI <= availableEMI) return { status: 'safe', message: 'You can safely afford this EMI. Your free cash covers it comfortably.' };
  if (safeEMI <= availableEMI * 1.2) return { status: 'moderate', message: 'EMI is slightly above your free cash. Manageable but keep expenses in check.' };
  return { status: 'risky', message: 'Your free cash is insufficient for this EMI. Reduce expenses before taking a loan.' };
};

// ── AI generates ONLY text — no math ──
const generateAIInsight = async (summary) => {
  try {
    if (!process.env.GROQ_API_KEY) return getDefaultInsight(summary);
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const res = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages: [
        { role: 'system', content: 'You are an Indian loan advisor. Write 2 concise sentences of personalized advice. Mention specific numbers provided. Do not calculate anything.' },
        { role: 'user', content: `User: ${summary.name}, Income Rs.${summary.income}, Net income Rs.${summary.net_income}, Safe EMI Rs.${summary.safe_emi}/mo, Eligible loan Rs.${summary.eligible_loan}, Risk: ${summary.risk_level}, Top bank: ${summary.top_bank}, Days until salary: ${summary.days_until_salary}, Spending pattern: ${summary.top_category} is highest spend. Write personalized loan advice.` }
      ],
      max_tokens: 150, temperature: 0.4
    });
    return res.choices[0].message.content.trim();
  } catch (e) {
    return getDefaultInsight(summary);
  }
};

const generateWhyRecommended = async (bank, rate, userBank, income, emi) => {
  try {
    if (!process.env.GROQ_API_KEY) return userBank ? 'You already have an account here — better approval chances and faster processing.' : 'Competitive rate with good terms for your income bracket.';
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
    const res = await groq.chat.completions.create({
      model: 'llama-3.1-8b-instant',
      messages: [
        { role: 'system', content: 'Write exactly 1 sentence explaining why this loan is good for this user. Be specific.' },
        { role: 'user', content: `Bank: ${bank}, Rate: ${rate}%, EMI: Rs.${emi}/mo, User income: Rs.${income}, User has account: ${userBank}` }
      ],
      max_tokens: 60, temperature: 0.3
    });
    return res.choices[0].message.content.trim();
  } catch (e) {
    return userBank ? 'You already have an account here — better approval chances.' : 'Competitive rate for your income bracket.';
  }
};

const getDefaultInsight = (s) => {
  if (s.risk_level === 'safe') return `Your finances are healthy with Rs.${s.net_income.toLocaleString('en-IN')} net income. You can comfortably take a loan of Rs.${s.eligible_loan.toLocaleString('en-IN')} with EMI of Rs.${s.best_emi.toLocaleString('en-IN')}/month.`;
  if (s.risk_level === 'moderate') return `You can take a loan of Rs.${s.eligible_loan.toLocaleString('en-IN')} but manage your ${s.top_category} spending carefully. EMI of Rs.${s.best_emi.toLocaleString('en-IN')}/month is manageable.`;
  return `Taking a loan now is risky given your current expenses. Consider reducing spending before applying. Your safe EMI capacity is Rs.${s.safe_emi.toLocaleString('en-IN')}/month.`;
};

// ── MAIN ENGINE ──
const runDecisionEngine = async (userId, requestedLoan, tenure) => {
  tenure = parseInt(tenure) || 60;
  const cacheKey = userId + '_' + (requestedLoan || 'auto') + '_' + tenure;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const now = new Date();
  const month = now.toISOString().slice(0, 7);

  // Fetch all data
  const [userRows] = await db.query('SELECT * FROM users WHERE id=?', [userId]);
  const u = userRows[0];
  const income = parseFloat(u.monthly_income || 0);

  const [spentRows] = await db.query('SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND type="debit" AND DATE_FORMAT(transaction_date,"%Y-%m")=?', [userId, month]);
  const spending = parseFloat(spentRows[0].total);

  const [subRows] = await db.query('SELECT COALESCE(SUM(amount),0) AS total FROM subscriptions WHERE user_id=? AND is_active=1', [userId]);
  const subscriptions = parseFloat(subRows[0].total);

  const [emiRows] = await db.query('SELECT COALESCE(SUM(amount),0) AS total FROM transactions WHERE user_id=? AND category="emi" AND DATE_FORMAT(transaction_date,"%Y-%m")=?', [userId, month]);
  const existingEMI = parseFloat(emiRows[0].total);

  const [catRows] = await db.query('SELECT category, SUM(amount) AS total FROM transactions WHERE user_id=? AND type="debit" AND DATE_FORMAT(transaction_date,"%Y-%m")=? GROUP BY category ORDER BY total DESC LIMIT 1', [userId, month]);
  const topCategory = catRows.length ? catRows[0].category : 'general';

  const salaryDate = u.salary_date || 1;
  const nextSalary = new Date(now.getFullYear(), now.getMonth() + (now.getDate() >= salaryDate ? 1 : 0), salaryDate);
  const daysUntilSalary = Math.ceil((nextSalary - now) / 86400000);

  const [bankRows] = await db.query('SELECT DISTINCT bank_name FROM user_bank_accounts WHERE user_id=?', [userId]);
  const userBanks = bankRows.map(b => b.bank_name.toLowerCase());

  // SERVER CALCULATIONS — precise math
  const netIncome = Math.round(income - spending - subscriptions);
  const safeEMI = Math.round(income * 0.35);
  const availableEMI = Math.max(0, Math.round(netIncome - existingEMI));
  const effectiveEMI = Math.min(safeEMI, availableEMI > 0 ? availableEMI : safeEMI);
  const eligibleLoan = requestedLoan ? parseInt(requestedLoan) : Math.round(effectiveEMI * tenure * 0.7);
  const affordability = getAffordability(safeEMI, availableEMI);

  // Scheme matching — server calculates exact EMI for each
  let [schemes] = await db.query('SELECT * FROM loan_schemes WHERE is_active=1 AND (min_amount IS NULL OR min_amount <= ?) AND (max_amount IS NULL OR max_amount >= ?) ORDER BY interest_rate_min ASC LIMIT 20', [eligibleLoan, eligibleLoan]);
  if (!schemes.length) {
    [schemes] = await db.query('SELECT * FROM loan_schemes WHERE is_active=1 ORDER BY interest_rate_min ASC LIMIT 20');
  }

  const enrichedSchemes = schemes.map(s => {
    const rate = (s.interest_rate_min + s.interest_rate_max) / 2;
    const t = s.max_tenure_months || tenure;
    const emi = calcEMI(eligibleLoan, rate, t);
    const totalPayable = emi * t;
    const processingFee = s.processing_fee_flat || Math.round(eligibleLoan * (s.processing_fee_percent || 0) / 100);
    const realCost = totalPayable + processingFee;
    const emiRatioVal = income > 0 ? parseFloat(((existingEMI + emi) / income * 100).toFixed(1)) : 0;
    const isUserBank = userBanks.some(b => s.bank_name.toLowerCase().includes(b) || b.includes(s.bank_name.toLowerCase()));
    return { bank: s.bank_name, scheme: s.scheme_name, loan_type: s.loan_type, interest_rate: rate.toFixed(2), emi, total_payable: totalPayable, processing_fee: processingFee, real_cost: realCost, emi_ratio: emiRatioVal, risk_level: getRiskLevel(emiRatioVal).level, apply_url: s.apply_url, is_user_bank: isUserBank };
  }).sort((a, b) => (b.is_user_bank ? 1 : 0) - (a.is_user_bank ? 1 : 0) || a.real_cost - b.real_cost);

  const top3Raw = enrichedSchemes.slice(0, 3);
  const bestEMI = top3Raw.length > 0 ? top3Raw[0].emi : calcEMI(eligibleLoan, 12, tenure);
  const emiRatio = income > 0 ? parseFloat(((existingEMI + bestEMI) / income * 100).toFixed(1)) : 0;
  const risk = getRiskLevel(emiRatio);

  // What-if — server math
  const higherEMI = Math.round(safeEMI + 2000);
  const higherLoan = Math.round(higherEMI * tenure * 0.7);
  const longerTenure = tenure + 24;
  const avgRate = top3Raw.length > 0 ? parseFloat(top3Raw[0].interest_rate) : 12;
  const longerEMI = calcEMI(eligibleLoan, avgRate, longerTenure);
  const currentTotal = bestEMI * tenure;
  const longerTotal = longerEMI * longerTenure;
  const extraInterest = Math.round(longerTotal - currentTotal);

  // AI generates ONLY text — small prompts, few tokens
  const aiSummary = { name: u.full_name, income, net_income: netIncome, safe_emi: safeEMI, eligible_loan: eligibleLoan, best_emi: bestEMI, risk_level: risk.level, top_bank: top3Raw[0]?.bank || 'N/A', days_until_salary: daysUntilSalary, top_category: topCategory };

  // Run AI text generation in parallel — 3 small calls instead of 1 huge call
  const [insight, why1, why2, why3] = await Promise.all([
    generateAIInsight(aiSummary),
    top3Raw[0] ? generateWhyRecommended(top3Raw[0].bank, top3Raw[0].interest_rate, top3Raw[0].is_user_bank, income, top3Raw[0].emi) : Promise.resolve(''),
    top3Raw[1] ? generateWhyRecommended(top3Raw[1].bank, top3Raw[1].interest_rate, top3Raw[1].is_user_bank, income, top3Raw[1].emi) : Promise.resolve(''),
    top3Raw[2] ? generateWhyRecommended(top3Raw[2].bank, top3Raw[2].interest_rate, top3Raw[2].is_user_bank, income, top3Raw[2].emi) : Promise.resolve('')
  ]);

  const whyTexts = [why1, why2, why3];
  const top3 = top3Raw.map((s, i) => ({ ...s, why_recommended: whyTexts[i] }));

  const result = {
    income, spending, subscriptions, existing_emi: existingEMI,
    net_income: netIncome, safe_emi: safeEMI, available_emi: availableEMI,
    affordability, eligible_loan_amount: eligibleLoan,
    risk_level: risk.level, risk_label: risk.label, emi_ratio: emiRatio,
    best_emi: bestEMI, net_remaining_after_emi: Math.round(netIncome - bestEMI),
    top_3_schemes: top3,
    what_if_higher_emi: { new_emi: higherEMI, new_loan_amount: higherLoan, message: 'If you increase EMI by Rs.2,000, you unlock Rs.' + higherLoan.toLocaleString('en-IN') + ' more loan.' },
    what_if_longer_tenure: { new_emi: longerEMI, extra_interest: extraInterest, message: 'Extending tenure by 2 years reduces EMI by Rs.' + Math.round(bestEMI - longerEMI).toLocaleString('en-IN') + ' but costs Rs.' + extraInterest.toLocaleString('en-IN') + ' more in interest.' },
    market_timing: daysUntilSalary <= 5 ? 'Salary arriving in ' + daysUntilSalary + ' days — good time to apply after it credits.' : 'Interest rates are currently stable. Borrowing now is reasonable.',
    insight,
    warnings: [
      ...(emiRatio > 50 ? ['EMI ratio exceeds 50% — high risk of financial stress'] : []),
      ...(daysUntilSalary <= 3 ? ['Salary due in ' + daysUntilSalary + ' days — first EMI may hit before next salary'] : []),
      ...(existingEMI > 0 ? ['You already have existing EMIs of Rs.' + existingEMI.toLocaleString('en-IN') + '/month'] : [])
    ]
  };

  setCache(cacheKey, result);
  return result;
};

module.exports = { runDecisionEngine, calcEMI };
