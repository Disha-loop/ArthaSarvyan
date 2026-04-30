'use strict';
/**
 * FINLIFE — Investment Intelligence Controller
 *
 * POST /api/investments/broker/link         — link broker account
 * GET  /api/investments/broker/accounts     — list linked brokers
 * POST /api/investments/sync                — sync holdings from broker
 * GET  /api/investments/prices/live         — live prices for portfolio symbols
 * GET  /api/portfolio/analyze               — allocation vs target analysis
 * GET  /api/portfolio/rebalance-suggestions — rebalancing actions
 * POST /api/portfolio/targets               — set target allocation
 * GET  /api/tax/harvesting-opportunities    — tax-loss harvesting
 * GET  /api/mutual-funds/nav                — NAV for a scheme
 * GET  /api/mutual-funds/history            — NAV history
 * GET  /api/mutual-funds/search             — search AMFI funds
 */

const db    = require('../config/db');
const axios = require('axios');
const { ensureTables, syncBrokerHoldings, getLivePrice, ADAPTERS } = require('../services/brokerAdapterService');

// ─── Indian tax rates (FY 2024-25) ───────────────────────────────────────────
const TAX_RATES = {
  equity: { STCG: 0.20, LTCG: 0.125 },   // STCG: 20%, LTCG: 12.5% above ₹1.25L
  debt:   { STCG: 0.30, LTCG: 0.20  },   // Taxed at slab / 20% with indexation
  other:  { STCG: 0.30, LTCG: 0.20  },
};
const LTCG_EXEMPTION = 125000; // ₹1.25L LTCG exemption for equity

// ─── Asset class classifier ───────────────────────────────────────────────────
const classifyAsset = (investmentType) => {
  const equity = ['stock','mutual_fund','sip','elss','ipo'];
  const debt   = ['fd','rd','ppf','nps','other'];
  if (equity.includes(investmentType?.toLowerCase())) return 'equity';
  if (debt.includes(investmentType?.toLowerCase()))   return 'debt';
  return 'other';
};

// ─── POST /api/investments/broker/link ───────────────────────────────────────
exports.linkBroker = async (req, res) => {
  try {
    await ensureTables();
    const { broker, account_id, display_name } = req.body;
    if (!broker || !account_id) return res.status(400).json({ error: 'broker and account_id required.' });
    if (!ADAPTERS[broker.toLowerCase()]) return res.status(400).json({ error: `Unsupported broker. Supported: ${Object.keys(ADAPTERS).join(', ')}` });

    await db.query(
      `INSERT INTO broker_accounts (user_id, broker, account_id, display_name) VALUES (?,?,?,?)
       ON DUPLICATE KEY UPDATE display_name=VALUES(display_name), is_active=1`,
      [req.user.id, broker.toLowerCase(), account_id, display_name || broker]
    );
    res.status(201).json({ message: `${broker} account linked. Use POST /api/investments/sync to fetch holdings.`, broker, account_id });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/investments/broker/accounts ────────────────────────────────────
exports.getBrokerAccounts = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT * FROM broker_accounts WHERE user_id=? AND is_active=1', [req.user.id]);
    res.json({ accounts: rows, total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/investments/sync ───────────────────────────────────────────────
exports.syncHoldings = async (req, res) => {
  try {
    await ensureTables();
    const { broker } = req.body;

    let accounts;
    if (broker) {
      const [rows] = await db.query('SELECT * FROM broker_accounts WHERE user_id=? AND broker=? AND is_active=1', [req.user.id, broker.toLowerCase()]);
      accounts = rows;
    } else {
      const [rows] = await db.query('SELECT * FROM broker_accounts WHERE user_id=? AND is_active=1', [req.user.id]);
      accounts = rows;
    }

    if (!accounts.length) return res.status(404).json({ error: 'No linked broker accounts found. Use POST /api/investments/broker/link first.' });

    const results = [];
    for (const acc of accounts) {
      try {
        const synced = await syncBrokerHoldings(req.user.id, acc.broker, acc.account_id);
        results.push({ broker: acc.broker, account_id: acc.account_id, synced_holdings: synced, status: 'success' });
      } catch (e) {
        results.push({ broker: acc.broker, account_id: acc.account_id, status: 'failed', error: e.message });
      }
    }

    const totalSynced = results.reduce((s, r) => s + (r.synced_holdings || 0), 0);
    res.json({ message: `Synced ${totalSynced} holding(s) across ${results.length} broker(s).`, results });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/investments/prices/live ────────────────────────────────────────
exports.getLivePrices = async (req, res) => {
  try {
    await ensureTables();
    const { symbols } = req.query;

    let symbolList;
    if (symbols) {
      symbolList = symbols.split(',').map(s => s.trim().toUpperCase());
    } else {
      // Get all symbols from user's portfolio
      const [rows] = await db.query(
        'SELECT DISTINCT asset_symbol FROM investments WHERE user_id=? AND asset_symbol IS NOT NULL AND status="active"',
        [req.user.id]
      );
      symbolList = rows.map(r => r.asset_symbol);
    }

    if (!symbolList.length) return res.json({ prices: {}, message: 'No symbols found.' });

    const prices = {};
    for (const sym of symbolList) {
      const p = await getLivePrice(sym);
      if (p) prices[sym] = p;
    }

    // Update market_prices cache
    for (const [sym, p] of Object.entries(prices)) {
      await db.query(
        `INSERT INTO market_prices (symbol, price, change_amt, change_pct, source) VALUES (?,?,?,?,?)
         ON DUPLICATE KEY UPDATE price=VALUES(price), change_amt=VALUES(change_amt), change_pct=VALUES(change_pct), updated_at=NOW()`,
        [sym, p.price, p.change || 0, p.change_pct || 0, p.source || 'mock']
      ).catch(() => {});
    }

    res.json({ prices, count: Object.keys(prices).length, fetched_at: new Date().toISOString() });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/portfolio/targets ─────────────────────────────────────────────
exports.setTargets = async (req, res) => {
  try {
    await ensureTables();
    const { equity_pct = 60, debt_pct = 25, gold_pct = 10, cash_pct = 5, rebalance_threshold = 5 } = req.body;
    const total = parseFloat(equity_pct) + parseFloat(debt_pct) + parseFloat(gold_pct) + parseFloat(cash_pct);
    if (Math.abs(total - 100) > 0.1) return res.status(400).json({ error: `Allocations must sum to 100%. Current sum: ${total}%` });

    await db.query(
      `INSERT INTO portfolio_targets (user_id, equity_pct, debt_pct, gold_pct, cash_pct, rebalance_threshold)
       VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE equity_pct=VALUES(equity_pct), debt_pct=VALUES(debt_pct), gold_pct=VALUES(gold_pct), cash_pct=VALUES(cash_pct), rebalance_threshold=VALUES(rebalance_threshold)`,
      [req.user.id, equity_pct, debt_pct, gold_pct, cash_pct, rebalance_threshold]
    );
    res.json({ message: 'Portfolio targets saved.', equity_pct, debt_pct, gold_pct, cash_pct, rebalance_threshold });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/portfolio/analyze ──────────────────────────────────────────────
exports.analyzePortfolio = async (req, res) => {
  try {
    await ensureTables();

    const [investments] = await db.query(
      'SELECT * FROM investments WHERE user_id=? AND status="active"', [req.user.id]
    );
    const [targetRows] = await db.query('SELECT * FROM portfolio_targets WHERE user_id=?', [req.user.id]);
    const target = targetRows[0] || { equity_pct: 60, debt_pct: 25, gold_pct: 10, cash_pct: 5, rebalance_threshold: 5 };

    const totalValue = investments.reduce((s, i) => s + parseFloat(i.current_value || i.amount_invested || 0), 0);
    if (totalValue === 0) return res.json({ message: 'No active investments found.', needs_rebalancing: false });

    // Classify each investment
    const allocation = { equity: 0, debt: 0, gold: 0, cash: 0 };
    investments.forEach(i => {
      const cls = classifyAsset(i.investment_type);
      const val = parseFloat(i.current_value || i.amount_invested || 0);
      if (i.investment_type === 'other' && i.asset_name?.toLowerCase().includes('gold')) allocation.gold += val;
      else if (cls === 'equity') allocation.equity += val;
      else if (cls === 'debt')   allocation.debt   += val;
      else                       allocation.cash   += val;
    });

    const currentPct = {
      equity: parseFloat(((allocation.equity / totalValue) * 100).toFixed(2)),
      debt:   parseFloat(((allocation.debt   / totalValue) * 100).toFixed(2)),
      gold:   parseFloat(((allocation.gold   / totalValue) * 100).toFixed(2)),
      cash:   parseFloat(((allocation.cash   / totalValue) * 100).toFixed(2)),
    };

    const drift = {
      equity: parseFloat((currentPct.equity - parseFloat(target.equity_pct)).toFixed(2)),
      debt:   parseFloat((currentPct.debt   - parseFloat(target.debt_pct)).toFixed(2)),
      gold:   parseFloat((currentPct.gold   - parseFloat(target.gold_pct)).toFixed(2)),
      cash:   parseFloat((currentPct.cash   - parseFloat(target.cash_pct)).toFixed(2)),
    };

    const threshold = parseFloat(target.rebalance_threshold);
    const needsRebalancing = Object.values(drift).some(d => Math.abs(d) > threshold);

    res.json({
      total_portfolio_value: Math.round(totalValue),
      current_allocation:    currentPct,
      target_allocation:     { equity_pct: parseFloat(target.equity_pct), debt_pct: parseFloat(target.debt_pct), gold_pct: parseFloat(target.gold_pct), cash_pct: parseFloat(target.cash_pct) },
      drift,
      rebalance_threshold:   threshold,
      needs_rebalancing:     needsRebalancing,
      health:                needsRebalancing ? '⚠️ Portfolio has drifted beyond threshold — rebalancing recommended.' : '✅ Portfolio is within target allocation.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/portfolio/rebalance-suggestions ────────────────────────────────
exports.getRebalanceSuggestions = async (req, res) => {
  try {
    await ensureTables();

    const [investments] = await db.query('SELECT * FROM investments WHERE user_id=? AND status="active"', [req.user.id]);
    const [targetRows] = await db.query('SELECT * FROM portfolio_targets WHERE user_id=?', [req.user.id]);
    const target = targetRows[0] || { equity_pct: 60, debt_pct: 25, gold_pct: 10, cash_pct: 5, rebalance_threshold: 5 };

    const totalValue = investments.reduce((s, i) => s + parseFloat(i.current_value || i.amount_invested || 0), 0);
    if (totalValue === 0) return res.json({ suggestions: [], message: 'No active investments.' });

    const allocation = { equity: 0, debt: 0, gold: 0, cash: 0 };
    investments.forEach(i => {
      const cls = classifyAsset(i.investment_type);
      const val = parseFloat(i.current_value || i.amount_invested || 0);
      if (i.investment_type === 'other' && i.asset_name?.toLowerCase().includes('gold')) allocation.gold += val;
      else if (cls === 'equity') allocation.equity += val;
      else if (cls === 'debt')   allocation.debt   += val;
      else                       allocation.cash   += val;
    });

    const suggestions = [];
    const classes = [
      { key: 'equity', target: parseFloat(target.equity_pct), label: 'Equity (Stocks/MF)' },
      { key: 'debt',   target: parseFloat(target.debt_pct),   label: 'Debt (FD/PPF/Bonds)' },
      { key: 'gold',   target: parseFloat(target.gold_pct),   label: 'Gold (ETF/SGB)'       },
      { key: 'cash',   target: parseFloat(target.cash_pct),   label: 'Cash/Liquid'           },
    ];

    for (const cls of classes) {
      const currentVal = allocation[cls.key];
      const targetVal  = (cls.target / 100) * totalValue;
      const diff       = targetVal - currentVal;
      const currentPct = parseFloat(((currentVal / totalValue) * 100).toFixed(2));
      const drift      = parseFloat((currentPct - cls.target).toFixed(2));

      if (Math.abs(drift) > parseFloat(target.rebalance_threshold)) {
        const action = diff > 0 ? 'buy' : 'sell';
        suggestions.push({
          asset_class:      cls.label,
          current_value:    Math.round(currentVal),
          target_value:     Math.round(targetVal),
          current_pct:      currentPct,
          target_pct:       cls.target,
          drift_pct:        drift,
          action,
          amount:           Math.round(Math.abs(diff)),
          message:          `${action === 'buy' ? '📈 Buy' : '📉 Sell'} ₹${Math.round(Math.abs(diff)).toLocaleString('en-IN')} of ${cls.label} to reach ${cls.target}% target (currently ${currentPct}%).`,
        });

        // Store alert
        await db.query(
          `INSERT INTO rebalancing_alerts (user_id, asset_class, current_pct, target_pct, drift_pct, action, suggested_amount)
           VALUES (?,?,?,?,?,?,?)`,
          [req.user.id, cls.key, currentPct, cls.target, drift, action, Math.round(Math.abs(diff))]
        ).catch(() => {});
      }
    }

    res.json({
      total_portfolio_value: Math.round(totalValue),
      suggestions,
      needs_rebalancing: suggestions.length > 0,
      message: suggestions.length > 0
        ? `${suggestions.length} rebalancing action(s) needed.`
        : '✅ Portfolio is balanced. No action needed.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/tax/harvesting-opportunities ───────────────────────────────────
exports.getHarvestingOpportunities = async (req, res) => {
  try {
    await ensureTables();

    const [investments] = await db.query(
      `SELECT *, DATEDIFF(CURDATE(), investment_date) AS holding_days FROM investments
       WHERE user_id=? AND status='active' AND profit_loss < 0
       ORDER BY profit_loss ASC`,
      [req.user.id]
    );

    if (!investments.length) return res.json({ opportunities: [], message: '✅ No loss-making investments found. Nothing to harvest.' });

    // Calculate total gains (to offset)
    const [gains] = await db.query(
      'SELECT COALESCE(SUM(profit_loss),0) AS total_gains FROM investments WHERE user_id=? AND status="active" AND profit_loss > 0',
      [req.user.id]
    );
    const totalGains = parseFloat(gains[0]?.total_gains || 0);

    const opportunities = [];
    let totalHarvestable = 0;

    for (const inv of investments) {
      const holdingDays = parseInt(inv.holding_days || 0);
      const isLTCG      = holdingDays >= 365;
      const taxType     = isLTCG ? 'LTCG' : 'STCG';
      const assetClass  = classifyAsset(inv.investment_type);
      const taxRate     = TAX_RATES[assetClass]?.[taxType] || 0.20;
      const unrealizedLoss = parseFloat(inv.profit_loss || 0); // negative
      const taxSaving   = Math.abs(unrealizedLoss) * taxRate;

      // Wash sale: don't repurchase same security within 30 days (simplified rule)
      const washSaleSafe = true; // simplified — in production check recent buys

      totalHarvestable += Math.abs(unrealizedLoss);

      const opp = {
        investment_id:   inv.id,
        symbol:          inv.asset_symbol || inv.asset_name,
        asset_name:      inv.asset_name,
        investment_type: inv.investment_type,
        buy_price:       parseFloat(inv.buy_price),
        current_price:   parseFloat(inv.current_price || inv.buy_price),
        quantity:        parseFloat(inv.quantity || 0),
        amount_invested: parseFloat(inv.amount_invested),
        current_value:   parseFloat(inv.current_value || inv.amount_invested),
        unrealized_loss: parseFloat(unrealizedLoss.toFixed(2)),
        holding_days:    holdingDays,
        tax_type:        taxType,
        tax_rate_pct:    parseFloat((taxRate * 100).toFixed(1)),
        tax_saving:      parseFloat(taxSaving.toFixed(2)),
        wash_sale_safe:  washSaleSafe,
        action:          `Sell ${inv.asset_name} to realize ₹${Math.abs(unrealizedLoss).toLocaleString('en-IN')} loss and save ₹${taxSaving.toFixed(0)} in ${taxType} tax.`,
        can_offset_gains: totalGains > 0,
      };

      opportunities.push(opp);

      // Store opportunity
      await db.query(
        `INSERT INTO harvesting_opportunities (user_id, tax_lot_id, symbol, asset_name, unrealized_loss, tax_type, tax_rate, tax_saving, wash_sale_safe)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE unrealized_loss=VALUES(unrealized_loss), tax_saving=VALUES(tax_saving)`,
        [req.user.id, inv.id, inv.asset_symbol || inv.asset_name, inv.asset_name, Math.abs(unrealizedLoss), taxType, taxRate * 100, taxSaving, washSaleSafe ? 1 : 0]
      ).catch(() => {});
    }

    const totalTaxSaving = opportunities.reduce((s, o) => s + o.tax_saving, 0);

    res.json({
      opportunities,
      summary: {
        total_loss_making:    investments.length,
        total_harvestable:    parseFloat(totalHarvestable.toFixed(2)),
        total_tax_saving:     parseFloat(totalTaxSaving.toFixed(2)),
        total_gains_to_offset: parseFloat(totalGains.toFixed(2)),
        net_after_offset:     parseFloat((totalGains - totalHarvestable).toFixed(2)),
        ltcg_exemption:       LTCG_EXEMPTION,
      },
      note: 'Indian tax rules: STCG (equity) 20%, LTCG (equity) 12.5% above ₹1.25L. Consult a CA before executing.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/mutual-funds/nav ────────────────────────────────────────────────
exports.getMFNav = async (req, res) => {
  try {
    await ensureTables();
    const { scheme_code } = req.query;
    if (!scheme_code) return res.status(400).json({ error: 'scheme_code required.' });

    // Try AMFI API
    let nav = null, schemeName = null, fundHouse = null;
    try {
      const r = await axios.get(`https://api.mfapi.in/mf/${scheme_code}`, { timeout: 5000 });
      const data = r.data;
      schemeName = data.meta?.scheme_name;
      fundHouse  = data.meta?.fund_house;
      const latest = data.data?.[0];
      if (latest) {
        nav = parseFloat(latest.nav);
        // Store in DB
        await db.query(
          `INSERT INTO mutual_funds (scheme_code, scheme_name, fund_house, nav, nav_date) VALUES (?,?,?,?,?)
           ON DUPLICATE KEY UPDATE scheme_name=VALUES(scheme_name), nav=VALUES(nav), nav_date=VALUES(nav_date), updated_at=NOW()`,
          [scheme_code, schemeName, fundHouse, nav, latest.date]
        ).catch(() => {});
        // Store history
        await db.query(
          'INSERT IGNORE INTO nav_history (scheme_code, nav, nav_date) VALUES (?,?,?)',
          [scheme_code, nav, latest.date]
        ).catch(() => {});
      }
    } catch (_) {
      // Fallback to DB cache
      const [cached] = await db.query('SELECT * FROM mutual_funds WHERE scheme_code=?', [scheme_code]);
      if (cached.length) { nav = parseFloat(cached[0].nav); schemeName = cached[0].scheme_name; fundHouse = cached[0].fund_house; }
    }

    if (!nav) return res.status(404).json({ error: `NAV not found for scheme ${scheme_code}. Check the scheme code at https://www.amfiindia.com` });

    res.json({ scheme_code, scheme_name: schemeName, fund_house: fundHouse, nav, source: 'amfi' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/mutual-funds/history ───────────────────────────────────────────
exports.getMFHistory = async (req, res) => {
  try {
    await ensureTables();
    const { scheme_code, days = 30 } = req.query;
    if (!scheme_code) return res.status(400).json({ error: 'scheme_code required.' });

    // Fetch from AMFI and store history
    try {
      const r = await axios.get(`https://api.mfapi.in/mf/${scheme_code}`, { timeout: 5000 });
      const navData = r.data.data?.slice(0, parseInt(days)) || [];
      for (const d of navData) {
        await db.query('INSERT IGNORE INTO nav_history (scheme_code, nav, nav_date) VALUES (?,?,?)', [scheme_code, parseFloat(d.nav), d.date]).catch(() => {});
      }
    } catch (_) {}

    const [rows] = await db.query(
      'SELECT nav, nav_date FROM nav_history WHERE scheme_code=? ORDER BY nav_date DESC LIMIT ?',
      [scheme_code, parseInt(days)]
    );

    if (!rows.length) return res.status(404).json({ error: 'No NAV history found. Try fetching NAV first.' });

    const navValues = rows.map(r => parseFloat(r.nav));
    const latest = navValues[0];
    const oldest = navValues[navValues.length - 1];
    const returnPct = oldest > 0 ? parseFloat((((latest - oldest) / oldest) * 100).toFixed(2)) : 0;

    res.json({ scheme_code, history: rows, data_points: rows.length, latest_nav: latest, oldest_nav: oldest, return_pct: returnPct, period_days: parseInt(days) });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/mutual-funds/search ────────────────────────────────────────────
exports.searchMF = async (req, res) => {
  try {
    await ensureTables();
    const { q } = req.query;
    if (!q || q.length < 3) return res.status(400).json({ error: 'Search query must be at least 3 characters.' });

    // Search DB first
    const [rows] = await db.query(
      'SELECT scheme_code, scheme_name, fund_house, nav, nav_date FROM mutual_funds WHERE scheme_name LIKE ? OR fund_house LIKE ? LIMIT 20',
      [`%${q}%`, `%${q}%`]
    );

    if (rows.length) return res.json({ results: rows, source: 'cache' });

    // Fetch all funds from AMFI and filter (simplified)
    try {
      const r = await axios.get('https://api.mfapi.in/mf', { timeout: 8000 });
      const all = r.data || [];
      const filtered = all.filter(f => f.schemeName?.toLowerCase().includes(q.toLowerCase())).slice(0, 20);
      res.json({ results: filtered.map(f => ({ scheme_code: f.schemeCode, scheme_name: f.schemeName })), source: 'amfi_live' });
    } catch (_) {
      res.json({ results: [], message: 'AMFI API unavailable. Try again later.' });
    }
  } catch (err) { res.status(500).json({ error: err.message }); }
};
