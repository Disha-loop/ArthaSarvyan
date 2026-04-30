'use strict';
const db    = require('../config/db');
const axios = require('axios');

// ── Live mid-market rate fetcher ──────────────────────────────────────────────
const fetchMidRate = async (from, to) => {
  try {
    const r = await axios.get(`https://api.exchangerate-api.com/v4/latest/${from}`, { timeout: 4000 });
    return r.data.rates[to] || null;
  } catch (_) { return null; }
};

// ── Core FX cost calculation (pure, no DB) ────────────────────────────────────
const calcFxCost = (amountSent, exchangeRate, midMarketRate, feesCharged) => {
  const sent    = parseFloat(amountSent);
  let   exRate  = parseFloat(exchangeRate);
  const midRate = parseFloat(midMarketRate);
  const fees    = parseFloat(feesCharged || 0);

  // Auto-detect inverted rate: if user entered e.g. 127 for INR→JPY but
  // mid-market rate is 0.0079, the user entered JPY-per-INR not INR-per-JPY.
  // Heuristic: if exRate > midRate * 10, it's likely inverted — convert it.
  if (midRate > 0 && midRate < 1 && exRate > 1) {
    exRate = parseFloat((1 / exRate).toFixed(8));
  }

  // expected = what receiver SHOULD get at fair market rate
  const expectedAmount = parseFloat((sent * midRate).toFixed(6));
  // actual   = what receiver ACTUALLY gets at service rate
  const actualAmount   = parseFloat((sent * exRate).toFixed(6));

  // hidden markup in foreign currency units
  const hiddenMarkupFx = parseFloat((expectedAmount - actualAmount).toFixed(6));

  // hidden markup in INR: how much extra INR you effectively paid
  // = (midRate - exRate) / midRate * amountSent
  const markupPercent   = midRate > 0 ? parseFloat(((midRate - exRate) / midRate * 100).toFixed(4)) : 0;
  const hiddenMarkupINR = parseFloat((Math.max(0, markupPercent) / 100 * sent).toFixed(2));
  const totalCostINR    = parseFloat((fees + hiddenMarkupINR).toFixed(2));

  const riskLevel = markupPercent > 2 ? 'high' : markupPercent > 1 ? 'medium' : 'low';

  const explanation =
    `You sent ₹${sent.toLocaleString('en-IN')} internationally. ` +
    `At the real market rate (${midRate}), the receiver should get ${expectedAmount.toFixed(4)} ${''}, ` +
    `but will actually receive ${actualAmount.toFixed(4)} due to the service's rate (${exRate.toFixed(6)}). ` +
    (hiddenMarkupFx > 0
      ? `You lost ${hiddenMarkupFx.toFixed(4)} units (≈ ₹${hiddenMarkupINR.toLocaleString('en-IN')}) to hidden conversion markup`
      : `No hidden markup detected`) +
    (fees > 0 ? ` plus ₹${fees.toLocaleString('en-IN')} in visible fees` : '') +
    `. Total cost to you: ₹${totalCostINR.toLocaleString('en-IN')}.`;

  return {
    amount_sent:       sent,
    exchange_rate:     parseFloat(exRate.toFixed(6)),
    mid_market_rate:   midRate,
    expected_amount:   expectedAmount,
    actual_amount:     actualAmount,
    hidden_markup:     hiddenMarkupFx,
    hidden_markup_inr: hiddenMarkupINR,
    fees_charged:      fees,
    total_cost_inr:    totalCostINR,
    markup_percent:    markupPercent,
    risk_level:        riskLevel,
    explanation,
  };
};

// ── POST /api/forex/calculate ─────────────────────────────────────────────────
exports.calculate = async (req, res) => {
  try {
    const { amount_sent, currency_from = 'INR', currency_to = 'USD',
            exchange_rate, fees_charged = 0 } = req.body;

    if (!amount_sent || parseFloat(amount_sent) <= 0)
      return res.status(400).json({ error: 'amount_sent is required and must be > 0.' });
    if (!exchange_rate || parseFloat(exchange_rate) <= 0)
      return res.status(400).json({ error: 'exchange_rate (the rate the service gives you) is required.' });

    // Fetch live mid-market rate
    const midRate = await fetchMidRate(currency_from, currency_to);
    if (!midRate)
      return res.status(502).json({ error: 'Could not fetch live mid-market rate. Try again.' });

    const result = calcFxCost(amount_sent, exchange_rate, midRate, fees_charged);

    res.json({
      ...result,
      currency_from: currency_from.toUpperCase(),
      currency_to:   currency_to.toUpperCase(),
      mid_market_rate_source: 'live',
      rate_note: result.exchange_rate !== parseFloat(exchange_rate)
        ? `Rate auto-converted from ${exchange_rate} to ${result.exchange_rate} (detected as inverted rate)`
        : null,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/forex/save ──────────────────────────────────────────────────────
exports.save = async (req, res) => {
  try {
    const {
      amount_sent, currency_from = 'INR', currency_to = 'USD',
      exchange_rate, mid_market_rate, fees_charged = 0,
      service_used, receiver_name, receiver_bank,
    } = req.body;

    if (!amount_sent || !exchange_rate || !mid_market_rate || !service_used)
      return res.status(400).json({ error: 'amount_sent, exchange_rate, mid_market_rate, service_used are required.' });

    const calc = calcFxCost(amount_sent, exchange_rate, mid_market_rate, fees_charged);

    // Widen hidden_markup column if needed (safe, runs once)
    await db.query(`ALTER TABLE remittance_history MODIFY COLUMN hidden_markup DECIMAL(15,4) DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE remittance_history MODIFY COLUMN total_cost DECIMAL(15,2) DEFAULT NULL`).catch(() => {});

    // Insert into remittance_history
    const [result] = await db.query(
      `INSERT INTO remittance_history
         (user_id, transfer_date, amount_sent, currency_from, currency_to,
          amount_received, exchange_rate, mid_market_rate, service_used,
          fees_charged, hidden_markup, total_cost, receiver_name, receiver_bank, transfer_type)
       VALUES (?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'international')`,
      [
        req.user.id,
        calc.amount_sent,
        currency_from.toUpperCase(),
        currency_to.toUpperCase(),
        calc.actual_amount,
        calc.exchange_rate,
        calc.mid_market_rate,
        service_used,
        calc.fees_charged,
        calc.hidden_markup_inr,
        calc.total_cost_inr,
        receiver_name || null,
        receiver_bank || null,
      ]
    );

    // Notification if high risk
    if (calc.risk_level === 'high') {
      await db.query(
        `INSERT INTO notifications (user_id, title, message, type, priority)
         VALUES (?, ?, ?, 'general', 'high')`,
        [
          req.user.id,
          '🚨 High Forex Charges Detected',
          `You paid ${calc.markup_percent}% above market rate on your ₹${parseFloat(amount_sent).toLocaleString('en-IN')} transfer via ${service_used}. ` +
          `Hidden markup cost: ₹${calc.hidden_markup_inr.toLocaleString('en-IN')}. Total loss: ₹${calc.total_cost_inr.toLocaleString('en-IN')}.`,
        ]
      ).catch(() => {});
    }

    res.status(201).json({
      id:          result.insertId,
      ...calc,
      currency_from: currency_from.toUpperCase(),
      currency_to:   currency_to.toUpperCase(),
      service_used,
      notification_sent: calc.risk_level === 'high',
      message: 'Transaction saved to remittance history.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/forex/history ────────────────────────────────────────────────────
exports.history = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT * FROM remittance_history
       WHERE user_id = ? AND transfer_type = 'international'
       ORDER BY transfer_date DESC LIMIT 50`,
      [req.user.id]
    );

    const enriched = rows.map(r => {
      const sent      = parseFloat(r.amount_sent   || 0);
      const received  = parseFloat(r.amount_received || 0);
      const midRate   = parseFloat(r.mid_market_rate || 0);
      const exRate    = parseFloat(r.exchange_rate   || 0);
      const fees      = parseFloat(r.fees_charged    || 0);
      const hidden    = parseFloat(r.hidden_markup   || 0);
      const total     = parseFloat(r.total_cost      || 0);

      const markupPct  = midRate > 0 ? parseFloat(((midRate - exRate) / midRate * 100).toFixed(3)) : 0;
      const expected   = midRate > 0 ? parseFloat((sent * midRate).toFixed(4)) : null;
      const riskLevel  = markupPct > 2 ? 'high' : markupPct > 1 ? 'medium' : 'low';

      const explanation = midRate > 0
        ? `You sent ₹${sent.toLocaleString('en-IN')} via ${r.service_used}. ` +
          `At market rate (${midRate}), receiver should have got ${expected?.toFixed(2)} ${r.currency_to}, ` +
          `but got ${received.toFixed(4)} ${r.currency_to}. ` +
          `Hidden markup cost: ₹${hidden.toLocaleString('en-IN')}. ` +
          `Fees: ₹${fees.toLocaleString('en-IN')}. Total loss: ₹${total.toLocaleString('en-IN')}.`
        : `You sent ₹${sent.toLocaleString('en-IN')} via ${r.service_used}.`;

      return {
        ...r,
        expected_amount:   expected,
        markup_percent:    markupPct,
        risk_level:        riskLevel,
        explanation,
      };
    });

    // Summary stats
    const totalHidden = enriched.reduce((s, r) => s + parseFloat(r.hidden_markup || 0), 0);
    const totalFees   = enriched.reduce((s, r) => s + parseFloat(r.fees_charged  || 0), 0);
    const totalLost   = enriched.reduce((s, r) => s + parseFloat(r.total_cost    || 0), 0);
    const highRisk    = enriched.filter(r => r.risk_level === 'high').length;

    res.json({
      transactions: enriched,
      count:        enriched.length,
      summary: {
        total_hidden_markup: parseFloat(totalHidden.toFixed(2)),
        total_fees_paid:     parseFloat(totalFees.toFixed(2)),
        total_money_lost:    parseFloat(totalLost.toFixed(2)),
        high_risk_transfers: highRisk,
      },
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
