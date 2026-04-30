const axios = require("axios");
const db = require("../config/db");

// ₹”€₹”€ Fee simulation tables (clearly simulated) ₹”€₹”€
const DOMESTIC_METHODS = [
  {
    method: "UPI",
    flat_fee: 0,
    pct_fee: 0,
    gst_applicable: false,
    icon: "⚡",
    color: "#10b981",
  },
  {
    method: "Wallet (P2P)",
    flat_fee: 0,
    pct_fee: 0,
    gst_applicable: false,
    icon: "ðŸ‘›",
    color: "#6366f1",
  },
  {
    method: "Wallet ₹†’ Bank",
    flat_fee: 0,
    pct_fee: 0.015,
    gst_applicable: true,
    icon: "ðŸ¦",
    color: "#8b5cf6",
  },
  {
    method: "IMPS",
    flat_fee: 5,
    pct_fee: 0,
    gst_applicable: true,
    icon: "ðŸ”„",
    color: "#f59e0b",
  },
  {
    method: "NEFT",
    flat_fee: 2.5,
    pct_fee: 0,
    gst_applicable: true,
    icon: "ðŸ“‹",
    color: "#06b6d4",
  },
  {
    method: "RTGS",
    flat_fee: 25,
    pct_fee: 0,
    gst_applicable: true,
    icon: "ðŸš€",
    color: "#ef4444",
  },
];

const INTL_SERVICES = [
  {
    method: "Wise",
    markup: 0.005,
    flat_fee: 150,
    rating: 5,
    icon: "ðŸŒ",
    color: "#10b981",
  },
  {
    method: "Remitly",
    markup: 0.01,
    flat_fee: 200,
    rating: 4,
    icon: "ðŸ’¸",
    color: "#6366f1",
  },
  {
    method: "Western Union",
    markup: 0.025,
    flat_fee: 350,
    rating: 3,
    icon: "ðŸ›ï¸",
    color: "#f59e0b",
  },
  {
    method: "PayPal",
    markup: 0.035,
    flat_fee: 400,
    rating: 2,
    icon: "ðŸ…¿ï¸",
    color: "#3b82f6",
  },
  {
    method: "Bank SWIFT",
    markup: 0.04,
    flat_fee: 500,
    rating: 2,
    icon: "ðŸ¦",
    color: "#ef4444",
  },
];

const GST_RATE = 0.18;

const calcDomestic = (amount, m) => {
  const baseFee = m.flat_fee + amount * m.pct_fee;
  const gst = m.gst_applicable
    ? parseFloat((baseFee * GST_RATE).toFixed(2))
    : 0;
  const totalFee = parseFloat((baseFee + gst).toFixed(2));
  return {
    method: m.method,
    icon: m.icon,
    color: m.color,
    base_fee: parseFloat(baseFee.toFixed(2)),
    gst,
    total_fee: totalFee,
    receiver_gets: parseFloat((amount - totalFee).toFixed(2)),
    markup_cost: 0,
    exchange_rate: null,
    type: "domestic",
    simulated: true,
  };
};

const calcInternational = (amount, s, midRate) => {
  const effectiveRate = midRate * (1 - s.markup);
  const markupCost = parseFloat((amount * s.markup).toFixed(2));
  const baseFee = s.flat_fee;
  const gst = parseFloat(((baseFee + markupCost) * GST_RATE).toFixed(2));
  const totalFee = parseFloat((baseFee + markupCost + gst).toFixed(2));
  const receiverGets = parseFloat(
    ((amount - totalFee) * effectiveRate).toFixed(4),
  );
  return {
    method: s.method,
    icon: s.icon,
    color: s.color,
    base_fee: baseFee,
    markup_cost: markupCost,
    gst,
    total_fee: totalFee,
    receiver_gets: receiverGets,
    exchange_rate: parseFloat(effectiveRate.toFixed(4)),
    mid_market_rate: parseFloat(midRate.toFixed(4)),
    rating: s.rating,
    type: "international",
    simulated: true,
  };
};

// ₹”€₹”€ POST /api/remittance/calculate ₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€
exports.calculate = async (req, res) => {
  try {
    const {
      amount,
      source = "Bank",
      destination = "Bank",
      currency_from = "INR",
      currency_to = "INR",
    } = req.body;
    if (!amount || amount <= 0)
      return res.status(400).json({ error: "Valid amount required." });

    const isIntl = currency_from !== currency_to;
    let result;

    if (isIntl) {
      let midRate = 83;
      try {
        const r = await axios.get(
          `https://api.exchangerate-api.com/v4/latest/${currency_from}`,
          { timeout: 3000 },
        );
        midRate = r.data.rates[currency_to] || midRate;
      } catch (_) {}
      const svc =
        INTL_SERVICES.find((s) =>
          s.method.toLowerCase().includes(source.toLowerCase()),
        ) || INTL_SERVICES[0];
      result = calcInternational(parseFloat(amount), svc, midRate);
      result.mid_market_rate = midRate;
    } else {
      const m =
        DOMESTIC_METHODS.find((d) =>
          d.method.toLowerCase().includes(source.toLowerCase()),
        ) || DOMESTIC_METHODS[0];
      result = calcDomestic(parseFloat(amount), m);
    }

    res.json({
      ...result,
      amount_sent: parseFloat(amount),
      currency_from,
      currency_to,
      source,
      destination,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ₹”€₹”€ GET /api/remittance/compare-methods ₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€
exports.compareMethods = async (req, res) => {
  try {
    const {
      amount = 10000,
      currency_from = "INR",
      currency_to = "INR",
    } = req.query;
    const amt = parseFloat(amount);
    const isIntl = currency_from !== currency_to;

    let midRate = 83;
    if (isIntl) {
      try {
        const r = await axios.get(
          `https://api.exchangerate-api.com/v4/latest/${currency_from}`,
          { timeout: 3000 },
        );
        midRate = r.data.rates[currency_to] || midRate;
      } catch (_) {}
    }

    let methods = [];
    if (!isIntl) {
      methods = DOMESTIC_METHODS.map((m) => calcDomestic(amt, m));
    } else {
      methods = INTL_SERVICES.map((s) => calcInternational(amt, s, midRate));
    }

    methods.sort((a, b) => b.receiver_gets - a.receiver_gets);
    methods.forEach((m, i) => {
      m.rank = i + 1;
    });

    const best = methods[0];
    const worst = methods[methods.length - 1];
    const maxSaving = parseFloat(
      (best.receiver_gets - worst.receiver_gets).toFixed(2),
    );

    const recommendation =
      best.total_fee === 0
        ? `Use ${best.method} ₹€” completely free, receiver gets the full amount.`
        : `Use ${best.method} to save ₹‚¹${(worst.total_fee - best.total_fee).toFixed(0)} compared to ${worst.method}.`;

    res.json({
      amount_sent: amt,
      currency_from,
      currency_to,
      mid_market_rate: isIntl ? midRate : null,
      methods,
      best_method: best.method,
      max_saving: maxSaving,
      recommendation,
      simulated: true,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ₹”€₹”€ POST /api/remittance/compare (legacy ₹€” international only) ₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€
exports.compare = async (req, res) => {
  try {
    const { amount, currency_from = "INR", currency_to = "USD" } = req.body;
    let midRate = 83;
    try {
      const r = await axios.get(
        `https://api.exchangerate-api.com/v4/latest/${currency_from}`,
        { timeout: 3000 },
      );
      midRate = r.data.rates[currency_to] || midRate;
    } catch (_) {}

    const results = INTL_SERVICES.map((s) =>
      calcInternational(parseFloat(amount), s, midRate),
    );
    results.sort((a, b) => b.receiver_gets - a.receiver_gets);
    const savings =
      results[0].receiver_gets - results[results.length - 1].receiver_gets;
    res.json({
      mid_market_rate: midRate,
      currency_from,
      currency_to,
      amount_sent: amount,
      results,
      potential_savings: parseFloat(savings.toFixed(2)),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ₹”€₹”€ POST /api/remittance/history ₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€
exports.addHistory = async (req, res) => {
  try {
    const {
      transfer_date,
      amount_sent,
      currency_from,
      currency_to,
      amount_received,
      exchange_rate,
      mid_market_rate,
      service_used,
      fees_charged,
      hidden_markup,
      receiver_name,
      receiver_bank,
      transfer_type,
    } = req.body;
    const total_cost =
      parseFloat(fees_charged || 0) + parseFloat(hidden_markup || 0);
    const [result] = await db.query(
      `INSERT INTO remittance_history (user_id, transfer_date, amount_sent, currency_from, currency_to, amount_received, exchange_rate, mid_market_rate, service_used, fees_charged, hidden_markup, total_cost, receiver_name, receiver_bank, transfer_type)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        req.user.id,
        transfer_date,
        amount_sent,
        currency_from || "INR",
        currency_to || "USD",
        amount_received || null,
        exchange_rate || null,
        mid_market_rate || null,
        service_used,
        fees_charged || 0,
        hidden_markup || 0,
        total_cost,
        receiver_name || null,
        receiver_bank || null,
        transfer_type || "international",
      ],
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ₹”€₹”€ GET /api/remittance/history ₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€₹”€
exports.getHistory = async (req, res) => {
  try {
    const [rows] = await db.query(
      "SELECT * FROM remittance_history WHERE user_id=? ORDER BY transfer_date DESC",
      [req.user.id],
    );
    const [totals] = await db.query(
      `SELECT COALESCE(SUM(total_cost),0) AS total_fees_paid,
              COALESCE(SUM(CASE WHEN transfer_date >= DATE_SUB(NOW(), INTERVAL 1 MONTH) THEN total_cost ELSE 0 END),0) AS fees_last_month
       FROM remittance_history WHERE user_id=?`,
      [req.user.id],
    );
    const feesLastMonth = parseFloat(totals[0].fees_last_month);
    const insight =
      feesLastMonth > 0
        ? `You lost ₹‚¹${feesLastMonth.toLocaleString("en-IN")} in transfer fees last month. Switch to UPI for domestic transfers to save more.`
        : null;
    res.json({
      history: rows,
      total_fees_last_12_months: totals[0].total_fees_paid,
      fees_last_month: feesLastMonth,
      insight,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── Ensure remittance_service_rates table exists ──────────────────────────────
let _ratesTableReady = false;
const ensureRatesTable = async () => {
  if (_ratesTableReady) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS remittance_service_rates (
      id              INT AUTO_INCREMENT PRIMARY KEY,
      service_name    VARCHAR(100) NOT NULL,
      currency_from   VARCHAR(10)  NOT NULL DEFAULT 'INR',
      currency_to     VARCHAR(10)  NOT NULL DEFAULT 'USD',
      exchange_rate   DECIMAL(12,6) NOT NULL,
      mid_market_rate DECIMAL(12,6) NOT NULL,
      fee_percent     DECIMAL(5,4)  NOT NULL DEFAULT 0,
      flat_fee        DECIMAL(10,2) NOT NULL DEFAULT 0,
      last_updated    TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_service_pair (service_name, currency_from, currency_to),
      INDEX idx_currency_pair (currency_from, currency_to)
    )
  `).catch(() => {});

  // Seed default rates if table is empty
  const [count] = await db.query('SELECT COUNT(*) AS cnt FROM remittance_service_rates');
  if (parseInt(count[0]?.cnt || 0) === 0) {
    await db.query(`
      INSERT IGNORE INTO remittance_service_rates
        (service_name, currency_from, currency_to, exchange_rate, mid_market_rate, fee_percent, flat_fee)
      VALUES
        ('Wise',          'INR','USD', 83.08, 83.50, 0.0065, 149.00),
        ('Remitly',       'INR','USD', 82.67, 83.50, 0.0100, 199.00),
        ('Western Union', 'INR','USD', 81.44, 83.50, 0.0200, 349.00),
        ('PayPal',        'INR','USD', 80.58, 83.50, 0.0350, 399.00),
        ('Bank SWIFT',    'INR','USD', 80.16, 83.50, 0.0400, 499.00),
        ('Instarem',      'INR','USD', 82.99, 83.50, 0.0075, 175.00),
        ('BookMyForex',   'INR','USD', 83.15, 83.50, 0.0050, 199.00)
    `).catch(() => {});
  }
  _ratesTableReady = true;
};

// ── True cost calculator ──────────────────────────────────────────────────────
// hidden_loss  = amount_sent × (mid_market_rate - exchange_rate)
// fees         = flat_fee + (amount_sent × fee_percent)
// true_cost    = hidden_loss + fees
// amount_received = (amount_sent - fees) × exchange_rate
const calcTrueCost = (amountSent, svc) => {
  const midRate      = parseFloat(svc.mid_market_rate);
  const exchRate     = parseFloat(svc.exchange_rate);
  const feePercent   = parseFloat(svc.fee_percent);
  const flatFee      = parseFloat(svc.flat_fee);

  const fees         = flatFee + amountSent * feePercent;
  const hiddenLoss   = amountSent * (midRate - exchRate);   // INR lost to markup
  const trueCost     = fees + hiddenLoss;
  const amountAfterFees = amountSent - fees;
  const amountReceived  = amountAfterFees > 0 ? amountAfterFees * exchRate : 0;
  const midMarketValue  = amountSent * midRate;             // what recipient SHOULD get
  const totalLoss       = midMarketValue - amountReceived;  // total value lost

  return {
    service_name:      svc.service_name,
    exchange_rate:     parseFloat(exchRate.toFixed(6)),
    mid_market_rate:   parseFloat(midRate.toFixed(6)),
    markup_percent:    parseFloat(((midRate - exchRate) / midRate * 100).toFixed(3)),
    flat_fee:          parseFloat(flatFee.toFixed(2)),
    fee_percent_cost:  parseFloat((amountSent * feePercent).toFixed(2)),
    total_fees:        parseFloat(fees.toFixed(2)),
    hidden_loss_inr:   parseFloat(hiddenLoss.toFixed(2)),
    true_cost_inr:     parseFloat(trueCost.toFixed(2)),
    amount_received:   parseFloat(amountReceived.toFixed(4)),
    mid_market_value:  parseFloat(midMarketValue.toFixed(4)),
    total_value_lost:  parseFloat(totalLoss.toFixed(4)),
    last_updated:      svc.last_updated,
  };
};

// ── GET /api/remittance/compare?amount=100000&from=INR&to=USD ─────────────────
exports.compareServices = async (req, res) => {
  try {
    await ensureRatesTable();
    const { amount, from = 'INR', to = 'USD' } = req.query;
    if (!amount || parseFloat(amount) <= 0)
      return res.status(400).json({ error: 'Valid amount required.' });

    const amountSent = parseFloat(amount);

    // Fetch live mid-market rate
    let liveMidRate = null;
    try {
      const r = await axios.get(
        `https://api.exchangerate-api.com/v4/latest/${from}`,
        { timeout: 3000 }
      );
      liveMidRate = r.data.rates[to] || null;
    } catch (_) {}

    // Get service rates from DB
    let [services] = await db.query(
      `SELECT * FROM remittance_service_rates
       WHERE currency_from=? AND currency_to=?
       ORDER BY exchange_rate DESC`,
      [from.toUpperCase(), to.toUpperCase()]
    );

    // If no DB rates, fall back to hardcoded INTL_SERVICES
    if (!services.length) {
      services = INTL_SERVICES.map(s => ({
        service_name:    s.method,
        currency_from:   from,
        currency_to:     to,
        exchange_rate:   (liveMidRate || 83.50) * (1 - s.markup),
        mid_market_rate: liveMidRate || 83.50,
        fee_percent:     s.markup,
        flat_fee:        s.flat_fee,
        last_updated:    new Date(),
      }));
    } else if (liveMidRate) {
      // Update mid_market_rate with live value for accuracy
      services = services.map(s => ({ ...s, mid_market_rate: liveMidRate }));
    }

    // Calculate true cost for each service
    const results = services.map(svc => calcTrueCost(amountSent, svc));

    // Rank by amount_received (highest = best for sender)
    results.sort((a, b) => b.amount_received - a.amount_received);
    results.forEach((r, i) => { r.rank = i + 1; });

    const best  = results[0];
    const worst = results[results.length - 1];
    const maxSaving = parseFloat((best.amount_received - worst.amount_received).toFixed(4));
    const maxSavingINR = parseFloat((worst.true_cost_inr - best.true_cost_inr).toFixed(2));

    // Comparison table row format
    const comparisonTable = results.map(r => ({
      rank:          r.rank,
      service:       r.service_name,
      you_send:      `₹${amountSent.toLocaleString('en-IN')}`,
      they_get:      `${to} ${r.amount_received.toFixed(2)}`,
      fees:          `₹${r.total_fees.toLocaleString('en-IN')}`,
      hidden_loss:   `₹${r.hidden_loss_inr.toLocaleString('en-IN')}`,
      true_cost:     `₹${r.true_cost_inr.toLocaleString('en-IN')}`,
      markup_pct:    `${r.markup_percent}%`,
      verdict:       r.rank === 1 ? '✅ Best' : r.rank === results.length ? '❌ Worst' : '⚠️ Average',
    }));

    res.json({
      amount_sent:      amountSent,
      currency_from:    from.toUpperCase(),
      currency_to:      to.toUpperCase(),
      mid_market_rate:  liveMidRate || parseFloat(services[0]?.mid_market_rate || 0),
      mid_market_value: parseFloat((amountSent * (liveMidRate || parseFloat(services[0]?.mid_market_rate || 0))).toFixed(4)),
      services:         results,
      comparison_table: comparisonTable,
      best_service:     best.service_name,
      worst_service:    worst.service_name,
      max_saving_foreign: maxSaving,
      max_saving_inr:   maxSavingINR,
      recommendation:   `Use ${best.service_name} — recipient gets ${to} ${best.amount_received.toFixed(2)} vs ${to} ${worst.amount_received.toFixed(2)} with ${worst.service_name}. You save ₹${maxSavingINR.toLocaleString('en-IN')}.`,
      tip: best.true_cost_inr < amountSent * 0.01
        ? `${best.service_name} charges less than 1% — excellent for this amount.`
        : `For amounts above ₹${(amountSent * 2).toLocaleString('en-IN')}, the savings from ${best.service_name} become even larger.`,
      rates_source: liveMidRate ? 'live' : 'cached',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── GET /api/remittance/insights ──────────────────────────────────────────────
exports.getInsights = async (req, res) => {
  try {
    const userId = req.user.id;

    // All past transfers
    const [history] = await db.query(
      `SELECT * FROM remittance_history WHERE user_id=? ORDER BY transfer_date DESC`,
      [userId]
    );

    if (!history.length) {
      return res.json({
        insights: [],
        summary: { total_transfers: 0, total_sent: 0, total_fees_paid: 0, total_hidden_loss: 0 },
        message: 'No transfer history found. Add transfers to get insights.',
      });
    }

    // Aggregate stats
    const totalSent       = history.reduce((s, r) => s + parseFloat(r.amount_sent || 0), 0);
    const totalFees       = history.reduce((s, r) => s + parseFloat(r.fees_charged || 0), 0);
    const totalHidden     = history.reduce((s, r) => s + parseFloat(r.hidden_markup || 0), 0);
    const totalLost       = totalFees + totalHidden;
    const avgMarkupPct    = totalSent > 0 ? (totalHidden / totalSent) * 100 : 0;

    // Last 3 transfers
    const last3           = history.slice(0, 3);
    const last3Lost       = last3.reduce((s, r) => s + parseFloat(r.total_cost || 0), 0);

    // Service usage frequency
    const serviceCount = {};
    history.forEach(r => {
      serviceCount[r.service_used] = (serviceCount[r.service_used] || 0) + 1;
    });
    const mostUsed = Object.entries(serviceCount).sort((a, b) => b[1] - a[1])[0];

    // Best vs worst service by avg cost per ₹1000 sent
    const serviceCost = {};
    history.forEach(r => {
      const svc = r.service_used;
      if (!serviceCost[svc]) serviceCost[svc] = { total_cost: 0, total_sent: 0, count: 0 };
      serviceCost[svc].total_cost += parseFloat(r.total_cost || 0);
      serviceCost[svc].total_sent += parseFloat(r.amount_sent || 0);
      serviceCost[svc].count++;
    });
    const serviceRanked = Object.entries(serviceCost)
      .map(([name, d]) => ({
        service: name,
        avg_cost_per_1000: d.total_sent > 0 ? (d.total_cost / d.total_sent) * 1000 : 0,
        count: d.count,
      }))
      .sort((a, b) => a.avg_cost_per_1000 - b.avg_cost_per_1000);

    const cheapestService = serviceRanked[0];
    const priciest        = serviceRanked[serviceRanked.length - 1];

    // Build insights
    const insights = [];

    if (last3Lost > 500) {
      insights.push({
        type: 'warning', icon: '💸',
        title: `Lost ₹${Math.round(last3Lost).toLocaleString('en-IN')} in last 3 transfers`,
        message: `Your last 3 transfers cost ₹${Math.round(last3Lost).toLocaleString('en-IN')} in fees and markup. Switching to a cheaper service could have saved a significant portion.`,
        impact: Math.round(last3Lost * 0.6),
      });
    }

    if (avgMarkupPct > 1.5) {
      insights.push({
        type: 'critical', icon: '🚨',
        title: `You are overpaying by ${avgMarkupPct.toFixed(1)}% on average`,
        message: `Your average hidden markup is ${avgMarkupPct.toFixed(1)}%. The best services charge under 0.5%. On ₹${Math.round(totalSent).toLocaleString('en-IN')} sent, you lost ₹${Math.round(totalHidden).toLocaleString('en-IN')} to markup alone.`,
        impact: Math.round(totalHidden * 0.8),
      });
    }

    if (serviceRanked.length > 1 && priciest.avg_cost_per_1000 > cheapestService.avg_cost_per_1000 * 1.5) {
      const saving = Math.round((priciest.avg_cost_per_1000 - cheapestService.avg_cost_per_1000) * (totalSent / 1000));
      insights.push({
        type: 'suggestion', icon: '💡',
        title: `Switch from ${priciest.service} to ${cheapestService.service}`,
        message: `${priciest.service} costs ₹${priciest.avg_cost_per_1000.toFixed(0)} per ₹1,000 sent vs ₹${cheapestService.avg_cost_per_1000.toFixed(0)} for ${cheapestService.service}. Based on your history, switching saves ₹${saving.toLocaleString('en-IN')}.`,
        impact: saving,
      });
    }

    if (totalFees > 2000) {
      insights.push({
        type: 'info', icon: '📊',
        title: `Total fees paid: ₹${Math.round(totalFees).toLocaleString('en-IN')}`,
        message: `You have paid ₹${Math.round(totalFees).toLocaleString('en-IN')} in explicit fees across ${history.length} transfers. Compare services before your next transfer to reduce this.`,
        impact: Math.round(totalFees * 0.5),
      });
    }

    // Large transfer tip
    const largeTransfers = history.filter(r => parseFloat(r.amount_sent) > 100000);
    if (largeTransfers.length > 0) {
      insights.push({
        type: 'tip', icon: '🎯',
        title: 'Best service changes for large transfers',
        message: `For transfers above ₹1,00,000, flat fees matter less — focus on exchange rate markup. Wise and BookMyForex typically offer the best rates for large amounts.`,
        impact: 0,
      });
    }

    res.json({
      insights,
      summary: {
        total_transfers:    history.length,
        total_sent:         Math.round(totalSent),
        total_fees_paid:    Math.round(totalFees),
        total_hidden_loss:  Math.round(totalHidden),
        total_money_lost:   Math.round(totalLost),
        avg_markup_percent: parseFloat(avgMarkupPct.toFixed(2)),
        most_used_service:  mostUsed?.[0] || null,
        cheapest_service:   cheapestService?.service || null,
        priciest_service:   priciest?.service || null,
      },
      service_ranking: serviceRanked,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
