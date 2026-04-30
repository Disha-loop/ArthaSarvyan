const db = require("../config/db");
const { sendInvestmentAlert } = require("../utils/emailService");
const { triggerRebuild } = require("../services/taxEngineService");

// ── XIRR Implementation (Newton-Raphson method) ──────────────────────────────
// cashflows: array of { amount, date } where investments are negative, current value is positive
const calcXIRR = (cashflows, guess = 0.1) => {
  if (!cashflows || cashflows.length < 2) return null;

  const DAYS_IN_YEAR = 365;
  const MAX_ITER = 100;
  const TOLERANCE = 1e-7;

  // Convert dates to day offsets from first cashflow
  const t0 = new Date(cashflows[0].date).getTime();
  const flows = cashflows.map((cf) => ({
    amount: cf.amount,
    t:
      (new Date(cf.date).getTime() - t0) / (1000 * 60 * 60 * 24 * DAYS_IN_YEAR),
  }));

  // NPV function: sum of amount / (1+rate)^t
  const npv = (rate) =>
    flows.reduce((sum, cf) => sum + cf.amount / Math.pow(1 + rate, cf.t), 0);

  // NPV derivative
  const dnpv = (rate) =>
    flows.reduce(
      (sum, cf) => sum - (cf.t * cf.amount) / Math.pow(1 + rate, cf.t + 1),
      0,
    );

  let rate = guess;
  for (let i = 0; i < MAX_ITER; i++) {
    const n = npv(rate);
    const d = dnpv(rate);
    if (Math.abs(d) < TOLERANCE) break;
    const newRate = rate - n / d;
    if (Math.abs(newRate - rate) < TOLERANCE)
      return parseFloat((newRate * 100).toFixed(2));
    rate = newRate;
    if (rate <= -1) return null; // diverged
  }
  return parseFloat((rate * 100).toFixed(2));
};

const updateProjection = async (userId, month) => {
  const [user] = await db.query(
    "SELECT monthly_investment_target, email, full_name FROM users WHERE id=?",
    [userId],
  );
  const target = parseFloat(user[0]?.monthly_investment_target || 0);

  const [actual] = await db.query(
    `SELECT COALESCE(SUM(amount_invested),0) AS total FROM investments WHERE user_id=? AND DATE_FORMAT(investment_date,'%Y-%m')=? AND status != 'cancelled'`,
    [userId, month],
  );
  const actualAmt = parseFloat(actual[0].total);
  const variance = actualAmt - target;
  const variancePct = target > 0 ? (variance / target) * 100 : 0;

  let status = "on_track";
  let remark = `You are on track with your investment goal of ₹${target.toLocaleString("en-IN")}.`;
  if (variance > target * 0.2) {
    status = "over_invested";
    remark = `You have over-invested by ₹${Math.abs(variance).toLocaleString("en-IN")} this month. Consider rebalancing.`;
    if (user[0]?.email)
      await sendInvestmentAlert(
        user[0].email,
        user[0].full_name,
        target,
        actualAmt,
        variance,
      );
  } else if (variance < -(target * 0.1)) {
    status = "under_invested";
    remark = `You are ₹${Math.abs(variance).toLocaleString("en-IN")} short of your investment target.`;
  }

  await db.query(
    `INSERT INTO investment_projections (user_id, projection_month, projected_amount, actual_amount, variance, variance_percent, status, ai_remark)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE actual_amount=?, variance=?, variance_percent=?, status=?, ai_remark=?`,
    [
      userId,
      `${month}-01`,
      target,
      actualAmt,
      variance,
      variancePct,
      status,
      remark,
      actualAmt,
      variance,
      variancePct,
      status,
      remark,
    ],
  );
  return { status, remark, variance, target, actual: actualAmt };
};

// POST /api/investments
exports.addInvestment = async (req, res) => {
  try {
    const {
      investment_date,
      investment_type,
      platform_name,
      asset_name,
      asset_symbol,
      quantity,
      buy_price,
      current_price,
      amount_invested,
      payment_method,
      transaction_id,
      bank_account_id,
      notes,
    } = req.body;
    const current_value = current_price
      ? parseFloat(quantity || 0) * parseFloat(current_price)
      : parseFloat(amount_invested);
    const profit_loss = current_value - parseFloat(amount_invested);
    const profit_loss_percent =
      parseFloat(amount_invested) > 0
        ? (profit_loss / parseFloat(amount_invested)) * 100
        : 0;

    const [result] = await db.query(
      `INSERT INTO investments (user_id, investment_date, investment_type, platform_name, asset_name, asset_symbol, quantity, buy_price, current_price, amount_invested, current_value, profit_loss, profit_loss_percent, payment_method, transaction_id, bank_account_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        investment_date,
        investment_type,
        platform_name || null,
        asset_name,
        asset_symbol || null,
        quantity || 0,
        buy_price,
        current_price || null,
        amount_invested,
        current_value,
        profit_loss,
        profit_loss_percent,
        payment_method || "upi",
        transaction_id || null,
        bank_account_id || null,
        notes || null,
      ],
    );

    const month = new Date(investment_date).toISOString().slice(0, 7);
    const projection = await updateProjection(req.user.id, month);

    // Rebuild tax profile non-blocking (new investment may qualify for 80C/80CCD)
    triggerRebuild(req.user.id);

    res.status(201).json({ id: result.insertId, projection });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/investments
exports.getInvestments = async (req, res) => {
  try {
    const { investment_type, status, payment_method, month } = req.query;
    let query = "SELECT * FROM investments WHERE user_id=?";
    const params = [req.user.id];

    if (investment_type) {
      query += " AND investment_type=?";
      params.push(investment_type);
    }
    if (status) {
      query += " AND status=?";
      params.push(status);
    }
    if (payment_method) {
      query += " AND payment_method=?";
      params.push(payment_method);
    }
    if (month) {
      query += ' AND DATE_FORMAT(investment_date,"%Y-%m")=?';
      params.push(month);
    }

    query += " ORDER BY investment_date DESC";
    const [rows] = await db.query(query, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/investments/summary
exports.getSummary = async (req, res) => {
  try {
    const month = req.query.month || new Date().toISOString().slice(0, 7);
    const [rows] = await db.query(
      `SELECT COALESCE(SUM(amount_invested),0) AS total_invested, COALESCE(SUM(current_value),0) AS total_current, COALESCE(SUM(profit_loss),0) AS total_pl FROM investments WHERE user_id=? AND DATE_FORMAT(investment_date,'%Y-%m')=? AND status != 'cancelled'`,
      [req.user.id, month],
    );
    const [proj] = await db.query(
      `SELECT * FROM investment_projections WHERE user_id=? AND DATE_FORMAT(projection_month,'%Y-%m')=?`,
      [req.user.id, month],
    );
    res.json({ ...rows[0], projection: proj[0] || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// PUT /api/investments/:id
exports.updateInvestment = async (req, res) => {
  try {
    const { current_price, status, sell_date, sell_price, notes } = req.body;
    const [inv] = await db.query(
      "SELECT * FROM investments WHERE id=? AND user_id=?",
      [req.params.id, req.user.id],
    );
    if (!inv.length)
      return res.status(404).json({ error: "Investment not found." });

    const cp = current_price || inv[0].current_price;
    const cv = parseFloat(inv[0].quantity) * parseFloat(cp);
    const pl = cv - parseFloat(inv[0].amount_invested);
    const plp =
      parseFloat(inv[0].amount_invested) > 0
        ? (pl / parseFloat(inv[0].amount_invested)) * 100
        : 0;

    await db.query(
      `UPDATE investments SET current_price=?, current_value=?, profit_loss=?, profit_loss_percent=?, status=?, sell_date=?, sell_price=?, notes=? WHERE id=? AND user_id=?`,
      [
        cp,
        cv,
        pl,
        plp,
        status || inv[0].status,
        sell_date || null,
        sell_price || null,
        notes || inv[0].notes,
        req.params.id,
        req.user.id,
      ],
    );
    res.json({ message: "Investment updated." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// DELETE /api/investments/:id
exports.deleteInvestment = async (req, res) => {
  try {
    await db.query("DELETE FROM investments WHERE id=? AND user_id=?", [
      req.params.id,
      req.user.id,
    ]);
    res.json({ message: "Investment deleted." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/investments/portfolio — full portfolio summary with XIRR
exports.getPortfolio = async (req, res) => {
  try {
    // All active/non-cancelled investments
    const [investments] = await db.query(
      `SELECT * FROM investments WHERE user_id=? AND status != 'cancelled' ORDER BY investment_date ASC`,
      [req.user.id],
    );

    if (!investments.length) {
      return res.json({
        total_invested: 0,
        total_current_value: 0,
        total_profit_loss: 0,
        total_profit_loss_percent: 0,
        xirr: null,
        by_type: [],
        best_performer: null,
        worst_performer: null,
        holdings_count: 0,
      });
    }

    // Totals
    const totalInvested = investments.reduce(
      (s, i) => s + parseFloat(i.amount_invested || 0),
      0,
    );
    const totalCurrentValue = investments.reduce(
      (s, i) => s + parseFloat(i.current_value || i.amount_invested || 0),
      0,
    );
    const totalPL = totalCurrentValue - totalInvested;
    const totalPLPercent =
      totalInvested > 0 ? (totalPL / totalInvested) * 100 : 0;

    // ── XIRR cashflows ──
    // Each investment is a negative cashflow on its date
    // Current total value is a positive cashflow today
    const cashflows = investments.map((i) => ({
      amount: -parseFloat(i.amount_invested || 0),
      date: i.investment_date,
    }));
    cashflows.push({
      amount: totalCurrentValue,
      date: new Date().toISOString().slice(0, 10),
    });
    const xirr = calcXIRR(cashflows);

    // ── Allocation by type ──
    const typeMap = {};
    investments.forEach((i) => {
      const t = i.investment_type || "other";
      if (!typeMap[t])
        typeMap[t] = { type: t, invested: 0, current_value: 0, count: 0 };
      typeMap[t].invested += parseFloat(i.amount_invested || 0);
      typeMap[t].current_value += parseFloat(
        i.current_value || i.amount_invested || 0,
      );
      typeMap[t].count++;
    });
    const byType = Object.values(typeMap)
      .map((t) => ({
        ...t,
        profit_loss: t.current_value - t.invested,
        profit_loss_percent:
          t.invested > 0
            ? ((t.current_value - t.invested) / t.invested) * 100
            : 0,
        allocation_percent:
          totalInvested > 0 ? (t.invested / totalInvested) * 100 : 0,
      }))
      .sort((a, b) => b.invested - a.invested);

    // ── Best and worst performers ──
    const withPL = investments
      .filter((i) => parseFloat(i.amount_invested) > 0)
      .map((i) => ({
        id: i.id,
        asset_name: i.asset_name,
        asset_symbol: i.asset_symbol,
        investment_type: i.investment_type,
        amount_invested: parseFloat(i.amount_invested),
        current_value: parseFloat(i.current_value || i.amount_invested),
        profit_loss: parseFloat(i.profit_loss || 0),
        profit_loss_percent: parseFloat(i.profit_loss_percent || 0),
        investment_date: i.investment_date,
      }));

    const best = withPL.length
      ? withPL.reduce((a, b) =>
          a.profit_loss_percent > b.profit_loss_percent ? a : b,
        )
      : null;
    const worst = withPL.length
      ? withPL.reduce((a, b) =>
          a.profit_loss_percent < b.profit_loss_percent ? a : b,
        )
      : null;

    // ── Per-investment XIRR ──
    const holdingsWithXIRR = withPL.map((i) => {
      const flows = [
        { amount: -i.amount_invested, date: i.investment_date },
        {
          amount: i.current_value,
          date: new Date().toISOString().slice(0, 10),
        },
      ];
      return { ...i, xirr: calcXIRR(flows) };
    });

    res.json({
      total_invested: Math.round(totalInvested),
      total_current_value: Math.round(totalCurrentValue),
      total_profit_loss: Math.round(totalPL),
      total_profit_loss_percent: parseFloat(totalPLPercent.toFixed(2)),
      xirr,
      by_type: byType,
      best_performer: best,
      worst_performer: worst,
      holdings: holdingsWithXIRR,
      holdings_count: investments.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════
// INVESTMENT SIMPLIFIER & GUIDANCE SYSTEM
// ═══════════════════════════════════════════════════════════════════

// ── Product catalogue keyed by [risk][goal] ──
const PRODUCTS = {
  Low: {
    short_term: [
      {
        name: "Liquid Mutual Fund",
        type: "mutual_fund",
        returns: "5–6%",
        lock_in: "None",
        min: 500,
        why: "Park money safely, withdraw anytime",
      },
      {
        name: "Recurring Deposit",
        type: "rd",
        returns: "6–7%",
        lock_in: "6–12 months",
        min: 500,
        why: "Fixed guaranteed returns, zero risk",
      },
      {
        name: "Savings Account",
        type: "other",
        returns: "3–4%",
        lock_in: "None",
        min: 0,
        why: "Instant liquidity, fully safe",
      },
    ],
    mid_term: [
      {
        name: "Fixed Deposit",
        type: "fd",
        returns: "6–7.5%",
        lock_in: "1–5 years",
        min: 1000,
        why: "Guaranteed returns, ideal for conservative investors",
      },
      {
        name: "Post Office MIS",
        type: "other",
        returns: "7.4%",
        lock_in: "5 years",
        min: 1500,
        why: "Government-backed monthly income scheme",
      },
      {
        name: "Debt Mutual Fund",
        type: "mutual_fund",
        returns: "6–8%",
        lock_in: "None",
        min: 500,
        why: "Better than FD with moderate liquidity",
      },
    ],
    long_term: [
      {
        name: "PPF",
        type: "ppf",
        returns: "7.1%",
        lock_in: "15 years",
        min: 500,
        why: "Tax-free returns, government guaranteed",
      },
      {
        name: "NSC",
        type: "other",
        returns: "7.7%",
        lock_in: "5 years",
        min: 1000,
        why: "Safe, tax-saving under 80C",
      },
      {
        name: "Senior Citizen FD",
        type: "fd",
        returns: "7–8%",
        lock_in: "5 years",
        min: 1000,
        why: "Higher rates for long-term FDs",
      },
    ],
  },
  Medium: {
    short_term: [
      {
        name: "Arbitrage Fund",
        type: "mutual_fund",
        returns: "6–7%",
        lock_in: "1 month",
        min: 500,
        why: "Equity taxation with debt-like risk",
      },
      {
        name: "Short Duration Fund",
        type: "mutual_fund",
        returns: "6–8%",
        lock_in: "None",
        min: 500,
        why: "Better than FD for 1–2 year horizon",
      },
      {
        name: "Corporate Bond Fund",
        type: "mutual_fund",
        returns: "7–9%",
        lock_in: "None",
        min: 1000,
        why: "Higher yield than government bonds",
      },
    ],
    mid_term: [
      {
        name: "ELSS Mutual Fund",
        type: "elss",
        returns: "12–15%",
        lock_in: "3 years",
        min: 500,
        why: "Tax saving + wealth creation, best combo",
      },
      {
        name: "Balanced Advantage Fund",
        type: "mutual_fund",
        returns: "10–12%",
        lock_in: "None",
        min: 500,
        why: "Auto-balances equity & debt based on market",
      },
      {
        name: "NPS Tier-1",
        type: "nps",
        returns: "9–12%",
        lock_in: "Till 60",
        min: 500,
        why: "Retirement + extra ₹50K tax deduction",
      },
    ],
    long_term: [
      {
        name: "Index Fund (Nifty 50)",
        type: "mutual_fund",
        returns: "12–14%",
        lock_in: "None",
        min: 500,
        why: "Low cost, tracks market, proven long-term wealth builder",
      },
      {
        name: "ELSS SIP",
        type: "elss",
        returns: "12–15%",
        lock_in: "3 years",
        min: 500,
        why: "Monthly SIP in tax-saving fund = discipline + returns",
      },
      {
        name: "Gold ETF",
        type: "other",
        returns: "8–10%",
        lock_in: "None",
        min: 500,
        why: "Hedge against inflation, easy to buy/sell",
      },
    ],
  },
  High: {
    short_term: [
      {
        name: "Small Cap Fund",
        type: "mutual_fund",
        returns: "15–25%",
        lock_in: "None",
        min: 500,
        why: "High growth potential, accept short-term volatility",
      },
      {
        name: "Sectoral Fund",
        type: "mutual_fund",
        returns: "15–30%",
        lock_in: "None",
        min: 1000,
        why: "Bet on specific sectors like IT, pharma",
      },
      {
        name: "F&O Trading",
        type: "stock",
        returns: "Variable",
        lock_in: "None",
        min: 5000,
        why: "High risk, high reward — only for experienced",
      },
    ],
    mid_term: [
      {
        name: "Mid Cap Fund SIP",
        type: "mutual_fund",
        returns: "14–18%",
        lock_in: "None",
        min: 500,
        why: "Higher returns than large cap over 3–5 years",
      },
      {
        name: "Direct Stocks",
        type: "stock",
        returns: "Variable",
        lock_in: "None",
        min: 1000,
        why: "Own companies directly, research required",
      },
      {
        name: "REITs",
        type: "other",
        returns: "8–12%",
        lock_in: "None",
        min: 300,
        why: "Real estate returns without buying property",
      },
    ],
    long_term: [
      {
        name: "Direct Equity (SIP into stocks)",
        type: "stock",
        returns: "15–20%",
        lock_in: "None",
        min: 1000,
        why: "Highest long-term wealth creator, needs patience",
      },
      {
        name: "Small Cap SIP",
        type: "mutual_fund",
        returns: "16–22%",
        lock_in: "None",
        min: 500,
        why: "Compounding magic over 10+ years",
      },
      {
        name: "Crypto (small %)",
        type: "other",
        returns: "Variable",
        lock_in: "None",
        min: 100,
        why: "High risk — limit to 5% of portfolio only",
      },
    ],
  },
};

const ALLOCATION = {
  Low: { safe: 80, moderate: 15, risky: 5 },
  Medium: { safe: 40, moderate: 45, risky: 15 },
  High: { safe: 15, moderate: 35, risky: 50 },
};

const GOAL_LABEL = {
  short_term: "Short-term (1–2 yrs)",
  mid_term: "Mid-term (3–5 yrs)",
  long_term: "Long-term (5+ yrs)",
};

// ── POST /api/investments/profile ────────────────────────────────────────────
exports.investProfile = (req, res) => {
  try {
    const { income, savings, risk = "Medium", goal = "long_term" } = req.body;
    if (!income || !savings)
      return res
        .status(400)
        .json({ error: "income and savings are required." });

    const inc = parseFloat(income);
    const sav = parseFloat(savings);
    const alloc = ALLOCATION[risk] || ALLOCATION.Medium;
    const prods = (PRODUCTS[risk] || PRODUCTS.Medium)[goal] || [];

    // Suggested monthly SIP = 20% of savings, min ₹500
    const monthlySIP = Math.max(500, Math.round((sav * 0.2) / 100) * 100);

    // Reason string
    const reasons = {
      Low: "You prefer safety over returns — capital protection is the priority.",
      Medium:
        "You want a balance of growth and safety — diversified approach works best.",
      High: "You are comfortable with volatility — equity-heavy portfolio for maximum growth.",
    };

    res.json({
      profile: {
        income: inc,
        savings: sav,
        risk,
        goal,
        goal_label: GOAL_LABEL[goal],
      },
      allocation: alloc,
      products: prods,
      monthly_sip_suggested: monthlySIP,
      recommendation: `Start a ₹${monthlySIP.toLocaleString("en-IN")}/month SIP in ${prods[0]?.name || "Mutual Funds"}`,
      reason: reasons[risk] || reasons.Medium,
      simulated: true,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── GET /api/investments/recommendation ──────────────────────────────────────
exports.getRecommendation = (req, res) => {
  try {
    const { risk = "Medium", goal = "long_term", savings = 5000 } = req.query;
    const alloc = ALLOCATION[risk] || ALLOCATION.Medium;
    const prods = (PRODUCTS[risk] || PRODUCTS.Medium)[goal] || [];
    const sip = Math.max(
      500,
      Math.round((parseFloat(savings) * 0.2) / 100) * 100,
    );
    res.json({
      risk,
      goal,
      goal_label: GOAL_LABEL[goal],
      allocation: alloc,
      products: prods,
      monthly_sip_suggested: sip,
      simulated: true,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── GET /api/investments/explain?term=SIP ────────────────────────────────────
exports.explainTerm = (req, res) => {
  const GLOSSARY = {
    sip: {
      term: "SIP",
      full: "Systematic Investment Plan",
      simple:
        "Invest a fixed small amount every month automatically — like an EMI but for wealth building.",
      example:
        "₹500/month for 10 years at 12% = ₹1.16 Lakh invested → ₹2.32 Lakh final value",
      emoji: "📅",
    },
    mutual_fund: {
      term: "Mutual Fund",
      full: "Mutual Fund",
      simple:
        "A pool of money collected from many investors, managed by a professional fund manager who invests it in stocks/bonds.",
      example:
        "You invest ₹1000, fund manager invests it across 50 companies — you own a tiny piece of all of them.",
      emoji: "🏦",
    },
    elss: {
      term: "ELSS",
      full: "Equity Linked Savings Scheme",
      simple:
        "A mutual fund that saves tax under Section 80C AND grows your money in the stock market.",
      example:
        "Invest ₹1.5L/year → save ₹46,800 in tax + earn 12–15% returns. 3-year lock-in.",
      emoji: "💰",
    },
    nav: {
      term: "NAV",
      full: "Net Asset Value",
      simple:
        "The price of one unit of a mutual fund — like the share price of a fund.",
      example:
        "If NAV is ₹50 and you invest ₹5000, you get 100 units. If NAV rises to ₹60, your investment is worth ₹6000.",
      emoji: "📊",
    },
    xirr: {
      term: "XIRR",
      full: "Extended Internal Rate of Return",
      simple:
        "The actual annualised return on your investment, accounting for when exactly you invested each amount.",
      example:
        "If you invested ₹10K in Jan and ₹10K in July, XIRR tells you the true yearly return — more accurate than simple %.",
      emoji: "📈",
    },
    ppf: {
      term: "PPF",
      full: "Public Provident Fund",
      simple:
        "A government savings scheme with guaranteed 7.1% tax-free returns. Completely safe, backed by Government of India.",
      example:
        "Invest ₹1.5L/year for 15 years → get ~₹40L tax-free. Best for conservative long-term investors.",
      emoji: "🏛️",
    },
    nps: {
      term: "NPS",
      full: "National Pension System",
      simple:
        "A retirement savings scheme where you invest monthly and get a pension after age 60. Extra ₹50K tax deduction.",
      example:
        "Invest ₹50K/year extra in NPS → save ₹15,600 in tax + build retirement corpus.",
      emoji: "👴",
    },
    fd: {
      term: "FD",
      full: "Fixed Deposit",
      simple:
        "You lock money in a bank for a fixed period and get guaranteed interest. Zero risk, fixed returns.",
      example:
        "₹1L in FD at 7% for 1 year = ₹1,07,000 at maturity. No market risk.",
      emoji: "🔒",
    },
    etf: {
      term: "ETF",
      full: "Exchange Traded Fund",
      simple:
        "Like a mutual fund but traded on stock exchange like a share. Tracks an index (like Nifty 50) at very low cost.",
      example:
        "Buy 1 unit of Nifty 50 ETF = you own a tiny piece of all 50 top Indian companies.",
      emoji: "📦",
    },
    compounding: {
      term: "Compounding",
      full: "Compound Interest",
      simple:
        "Earning returns on your returns — your money grows exponentially over time. Einstein called it the 8th wonder of the world.",
      example:
        "₹10K at 12%/year: Year 1 = ₹11,200 | Year 5 = ₹17,623 | Year 20 = ₹96,463. Money nearly 10x in 20 years!",
      emoji: "🚀",
    },
    diversification: {
      term: "Diversification",
      full: "Diversification",
      simple:
        "Don't put all eggs in one basket. Spread money across different types of investments to reduce risk.",
      example:
        "Instead of ₹10K in one stock, put ₹3K in FD + ₹4K in mutual fund + ₹3K in gold. If one falls, others protect you.",
      emoji: "🧺",
    },
    reits: {
      term: "REITs",
      full: "Real Estate Investment Trusts",
      simple:
        "Invest in real estate without buying property. Buy units like shares and earn rental income + price appreciation.",
      example:
        "Buy REITs worth ₹10K → earn quarterly dividends from office buildings/malls without owning them.",
      emoji: "🏢",
    },
  };

  const key = (req.query.term || "")
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/-/g, "_");
  const result = GLOSSARY[key];
  if (!result)
    return res
      .status(404)
      .json({
        error: `Term "${req.query.term}" not found.`,
        available: Object.keys(GLOSSARY),
      });
  res.json(result);
};

// ── GET /api/investments/simulate ────────────────────────────────────────────
exports.simulate = (req, res) => {
  try {
    const { amount = 1000, months = 60, rate = 12 } = req.query;
    const monthly = parseFloat(amount);
    const n = parseInt(months);
    const r = parseFloat(rate) / 100 / 12; // monthly rate

    // SIP future value formula: P * [((1+r)^n - 1) / r] * (1+r)
    const futureValue =
      r > 0
        ? monthly * (((Math.pow(1 + r, n) - 1) / r) * (1 + r))
        : monthly * n;

    const totalInvested = monthly * n;
    const profit = futureValue - totalInvested;

    // Month-by-month data for chart
    const chartData = [];
    for (let i = 1; i <= n; i++) {
      const fv =
        r > 0
          ? monthly * (((Math.pow(1 + r, i) - 1) / r) * (1 + r))
          : monthly * i;
      chartData.push({
        month: i,
        invested: Math.round(monthly * i),
        value: Math.round(fv),
      });
    }

    res.json({
      monthly_investment: monthly,
      months: n,
      annual_rate: parseFloat(rate),
      total_invested: Math.round(totalInvested),
      final_value: Math.round(futureValue),
      profit: Math.round(profit),
      profit_percent: parseFloat(((profit / totalInvested) * 100).toFixed(2)),
      chart_data: chartData,
      simulated: true,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
