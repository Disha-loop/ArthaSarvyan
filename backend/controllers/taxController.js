'use strict';
/**
 * FINLIFE — Tax Controller
 *
 * GET  /api/tax/summary        live profile auto-built from DB
 * GET  /api/tax/suggestions    actionable tax-saving suggestions
 * GET  /api/tax/deductions     itemised deduction breakdown
 * POST /api/tax/regime         switch old ↔ new regime
 * POST /api/tax/rebuild        force-rebuild from latest data
 * POST /api/tax/calculate      manual calculator (no auth)
 * POST /api/tax/optimize       what-if scenario analysis
 * GET  /api/tax/refund-estimator
 */

const db = require('../config/db');
const {
  getCurrentFY, computeTax, rebuildTaxProfile,
  generateSuggestions, detectDeductions,
  aggregateDeductions, ensureTables, LIMITS,
} = require('../services/taxEngineService');

// ─── GET /api/tax/summary ─────────────────────────────────────────────────────
exports.getTaxSummary = async (req, res) => {
  try {
    await ensureTables();
    const userId = req.user.id;
    const fy     = getCurrentFY();

    // Use cached profile if < 60 minutes old, else rebuild
    const [existing] = await db.query(
      `SELECT *, TIMESTAMPDIFF(MINUTE, last_updated, NOW()) AS age_min
       FROM tax_profiles WHERE user_id = ? AND financial_year = ?`,
      [userId, fy]
    );

    let profile;
    if (!existing.length || existing[0].age_min > 60) {
      profile = await rebuildTaxProfile(userId, fy);
    } else {
      const p = existing[0];
      profile = {
        financial_year: p.financial_year, regime: p.regime,
        total_income:     parseFloat(p.total_income),
        total_deductions: parseFloat(p.total_deductions),
        taxable_income:   parseFloat(p.taxable_income),
        base_tax:         parseFloat(p.base_tax),
        surcharge:        parseFloat(p.surcharge),
        cess:             parseFloat(p.cess),
        estimated_tax:    parseFloat(p.estimated_tax),
        effective_rate:   parseFloat(p.effective_rate),
        monthly_tax:      parseFloat(p.monthly_tax),
        last_updated:     p.last_updated,
      };
    }

    // Deduction breakdown
    const [dedRows] = await db.query(
      `SELECT section, SUM(amount) AS total
       FROM tax_deductions WHERE user_id = ? AND financial_year = ?
       GROUP BY section`,
      [userId, fy]
    );
    const bySectionRaw = {};
    dedRows.forEach(r => { bySectionRaw[r.section] = parseFloat(r.total); });

    const fyStart = parseInt(fy.split('-')[0], 10);

    res.json({
      financial_year:   profile.financial_year,
      regime:           profile.regime,
      total_income:     Math.round(profile.total_income),
      total_deductions: Math.round(profile.total_deductions),
      deductions_by_section: bySectionRaw,
      taxable_income:   Math.round(profile.taxable_income),
      base_tax:         Math.round(profile.base_tax),
      surcharge:        Math.round(profile.surcharge),
      cess:             Math.round(profile.cess),
      estimated_tax:    Math.round(profile.estimated_tax),
      effective_rate:   profile.effective_rate,
      monthly_tax:      Math.round(profile.monthly_tax),
      take_home_monthly: Math.round((profile.total_income / 12) - profile.monthly_tax),
      advance_tax: {
        q1: { due: `15 Jun ${fyStart}`,     amount: Math.round(profile.estimated_tax * 0.15) },
        q2: { due: `15 Sep ${fyStart}`,     amount: Math.round(profile.estimated_tax * 0.45) },
        q3: { due: `15 Dec ${fyStart}`,     amount: Math.round(profile.estimated_tax * 0.75) },
        q4: { due: `15 Mar ${fyStart + 1}`, amount: Math.round(profile.estimated_tax) },
      },
      limits: { '80C': LIMITS['80C'], '80CCD': LIMITS['80CCD'], '80D': LIMITS['80D'] },
      last_updated: profile.last_updated || new Date(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/tax/suggestions ─────────────────────────────────────────────────
exports.getTaxSuggestions = async (req, res) => {
  try {
    await ensureTables();
    const userId = req.user.id;
    const fy     = getCurrentFY();

    const profile       = await rebuildTaxProfile(userId, fy);
    const rawDeductions = await detectDeductions(userId, fy);
    const bySectionRaw  = {};
    for (const d of rawDeductions) {
      bySectionRaw[d.section] = (bySectionRaw[d.section] || 0) + d.amount;
    }

    const suggestions = generateSuggestions(profile, bySectionRaw);

    // Regime comparison
    const { total_income, total_deductions } = profile;
    const { totalTax: oldTax } = computeTax(Math.max(0, total_income - total_deductions), 'old');
    const { totalTax: newTax } = computeTax(Math.max(0, total_income - LIMITS.STD_NEW), 'new');
    const betterRegime  = oldTax <= newTax ? 'old' : 'new';
    const regimeSaving  = Math.abs(oldTax - newTax);

    res.json({
      financial_year:  fy,
      current_regime:  profile.regime,
      estimated_tax:   Math.round(profile.estimated_tax),
      total_potential_saving: suggestions.reduce((s, sg) => s + (sg.tax_saving || 0), 0),
      suggestions,
      regime_comparison: {
        old_regime_tax:      Math.round(oldTax),
        new_regime_tax:      Math.round(newTax),
        better_regime:       betterRegime,
        saving_by_switching: Math.round(regimeSaving),
        recommendation: betterRegime !== profile.regime
          ? `Switch to ${betterRegime} regime to save ₹${regimeSaving.toLocaleString('en-IN')}`
          : `You are already on the better regime (${profile.regime})`,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/tax/deductions ──────────────────────────────────────────────────
exports.getDeductions = async (req, res) => {
  try {
    await ensureTables();
    const userId = req.user.id;
    const fy     = req.query.fy || getCurrentFY();

    await rebuildTaxProfile(userId, fy);

    const [rows] = await db.query(
      `SELECT section, amount, source, reference_id, description, created_at
       FROM tax_deductions WHERE user_id = ? AND financial_year = ?
       ORDER BY section, amount DESC`,
      [userId, fy]
    );

    const grouped = {};
    for (const r of rows) {
      if (!grouped[r.section]) {
        grouped[r.section] = { items: [], raw_total: 0, limit: LIMITS[r.section] || null };
      }
      grouped[r.section].items.push({
        amount: parseFloat(r.amount), source: r.source,
        reference_id: r.reference_id, description: r.description,
      });
      grouped[r.section].raw_total += parseFloat(r.amount);
    }

    for (const sec of Object.keys(grouped)) {
      const lim = LIMITS[sec];
      grouped[sec].capped_total   = lim ? Math.min(grouped[sec].raw_total, lim) : grouped[sec].raw_total;
      grouped[sec].remaining      = lim ? Math.max(0, lim - grouped[sec].capped_total) : 0;
      grouped[sec].utilization_pct = lim ? Math.round((grouped[sec].capped_total / lim) * 100) : 100;
    }

    res.json({ financial_year: fy, deductions: grouped });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/tax/regime ─────────────────────────────────────────────────────
exports.switchRegime = async (req, res) => {
  try {
    await ensureTables();
    const userId = req.user.id;
    const { regime } = req.body;

    if (!['old', 'new'].includes(regime))
      return res.status(400).json({ error: 'regime must be "old" or "new"' });

    const fy = getCurrentFY();
    await db.query(
      `INSERT INTO tax_profiles (user_id, financial_year, regime)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE regime = VALUES(regime), last_updated = NOW()`,
      [userId, fy, regime]
    );

    const profile = await rebuildTaxProfile(userId, fy);
    res.json({
      message:        `Regime switched to ${regime}`,
      financial_year: fy, regime,
      estimated_tax:  Math.round(profile.estimated_tax),
      monthly_tax:    Math.round(profile.monthly_tax),
      effective_rate: profile.effective_rate,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/tax/rebuild ────────────────────────────────────────────────────
exports.rebuildProfile = async (req, res) => {
  try {
    await ensureTables();
    const userId  = req.user.id;
    const fy      = req.body.fy || getCurrentFY();
    const profile = await rebuildTaxProfile(userId, fy);
    res.json({ message: 'Tax profile rebuilt successfully', ...profile });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/tax/calculate (manual, no auth) ────────────────────────────────
exports.calculateTax = async (req, res) => {
  try {
    const { monthly_income = 0, other_income = 0, deductions = {} } = req.body;
    if (monthly_income < 0 || other_income < 0)
      return res.status(400).json({ error: 'Income cannot be negative' });

    const annualIncome = (parseFloat(monthly_income) * 12) + parseFloat(other_income || 0);

    const s80C   = Math.min(parseFloat(deductions.section_80C   || 0), LIMITS['80C']);
    const s80D   = Math.min(parseFloat(deductions.section_80D   || 0), LIMITS['80D']);
    const s80CCD = Math.min(parseFloat(deductions.section_80CCD || 0), LIMITS['80CCD']);
    const s80E   = parseFloat(deductions.section_80E || 0);
    const s80G   = parseFloat(deductions.section_80G || 0);
    const hra    = Math.min(parseFloat(deductions.hra_exemption || 0), 60000);

    const totalDedOld = s80C + s80D + s80CCD + s80E + s80G + hra + LIMITS.STD_OLD;
    const totalDedNew = LIMITS.STD_NEW;

    const oldResult = computeTax(Math.max(0, annualIncome - totalDedOld), 'old');
    const newResult = computeTax(Math.max(0, annualIncome - totalDedNew), 'new');
    const betterRegime = oldResult.totalTax <= newResult.totalTax ? 'old' : 'new';
    const recommended  = betterRegime === 'old' ? oldResult : newResult;

    const deductionUtil = {
      '80C':   { used: s80C,   limit: LIMITS['80C'],   remaining: LIMITS['80C']   - s80C,   pct: Math.round((s80C   / LIMITS['80C'])   * 100) },
      '80D':   { used: s80D,   limit: LIMITS['80D'],   remaining: LIMITS['80D']   - s80D,   pct: Math.round((s80D   / LIMITS['80D'])   * 100) },
      '80CCD': { used: s80CCD, limit: LIMITS['80CCD'], remaining: LIMITS['80CCD'] - s80CCD, pct: Math.round((s80CCD / LIMITS['80CCD']) * 100) },
    };

    const suggestions = [];
    const marginalRate = annualIncome > 1000000 ? 0.30 : annualIncome > 500000 ? 0.20 : 0.05;
    if (deductionUtil['80C'].remaining > 0) {
      const save = Math.round(deductionUtil['80C'].remaining * marginalRate * 1.04);
      suggestions.push({ section: '80C', invest: deductionUtil['80C'].remaining, tax_saving: save,
        message: `Invest ₹${deductionUtil['80C'].remaining.toLocaleString('en-IN')} more in ELSS/PPF to save ₹${save.toLocaleString('en-IN')}` });
    }
    if (deductionUtil['80D'].remaining > 0) {
      const save = Math.round(deductionUtil['80D'].remaining * marginalRate * 1.04);
      suggestions.push({ section: '80D', invest: deductionUtil['80D'].remaining, tax_saving: save,
        message: `Buy health insurance for ₹${deductionUtil['80D'].remaining.toLocaleString('en-IN')} to save ₹${save.toLocaleString('en-IN')}` });
    }
    if (deductionUtil['80CCD'].remaining > 0) {
      const save = Math.round(deductionUtil['80CCD'].remaining * marginalRate * 1.04);
      suggestions.push({ section: '80CCD', invest: deductionUtil['80CCD'].remaining, tax_saving: save,
        message: `Invest ₹${deductionUtil['80CCD'].remaining.toLocaleString('en-IN')} in NPS to save ₹${save.toLocaleString('en-IN')}` });
    }

    const fyStart = new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1;

    res.json({
      annual_income: Math.round(annualIncome),
      old_regime: {
        total_deductions: Math.round(totalDedOld),
        taxable_income:   Math.round(annualIncome - totalDedOld),
        ...oldResult,
        effective_rate: annualIncome > 0 ? parseFloat(((oldResult.totalTax / annualIncome) * 100).toFixed(2)) : 0,
        monthly_tax: Math.round(oldResult.totalTax / 12),
      },
      new_regime: {
        total_deductions: Math.round(totalDedNew),
        taxable_income:   Math.round(annualIncome - totalDedNew),
        ...newResult,
        effective_rate: annualIncome > 0 ? parseFloat(((newResult.totalTax / annualIncome) * 100).toFixed(2)) : 0,
        monthly_tax: Math.round(newResult.totalTax / 12),
      },
      recommendation: {
        better_regime:   betterRegime,
        recommended_tax: recommended.totalTax,
        tax_saving:      Math.abs(oldResult.totalTax - newResult.totalTax),
        reason: betterRegime === 'old'
          ? `Old regime saves ₹${Math.abs(oldResult.totalTax - newResult.totalTax).toLocaleString('en-IN')} due to deductions`
          : `New regime saves ₹${Math.abs(oldResult.totalTax - newResult.totalTax).toLocaleString('en-IN')} despite no deductions`,
      },
      monthly_breakdown: {
        monthly_tax:      Math.round(recommended.totalTax / 12),
        take_home:        Math.round(parseFloat(monthly_income) - (recommended.totalTax / 12)),
        annual_take_home: Math.round(annualIncome - recommended.totalTax),
      },
      advance_tax: {
        q1: { due: `15 Jun ${fyStart}`,     amount: Math.round(recommended.totalTax * 0.15) },
        q2: { due: `15 Sep ${fyStart}`,     amount: Math.round(recommended.totalTax * 0.45) },
        q3: { due: `15 Dec ${fyStart}`,     amount: Math.round(recommended.totalTax * 0.75) },
        q4: { due: `15 Mar ${fyStart + 1}`, amount: Math.round(recommended.totalTax) },
      },
      deduction_utilization: deductionUtil,
      suggestions,
      total_potential_saving: suggestions.reduce((s, sg) => s + sg.tax_saving, 0),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/tax/optimize ───────────────────────────────────────────────────
exports.optimizeTax = async (req, res) => {
  try {
    const { annual_income, current_deductions = {} } = req.body;
    if (!annual_income || annual_income <= 0)
      return res.status(400).json({ error: 'Valid annual_income required' });

    const cur80C = Math.min(parseFloat(current_deductions.section_80C || 0), LIMITS['80C']);
    const cur80D = Math.min(parseFloat(current_deductions.section_80D || 0), LIMITS['80D']);
    const curTotal   = cur80C + cur80D + LIMITS.STD_OLD;
    const { totalTax: currentTax } = computeTax(Math.max(0, annual_income - curTotal), 'old');

    const scenarios = [
      { name: 'Max out 80C',         ded: { '80C': LIMITS['80C'],   '80D': cur80D,         STD: LIMITS.STD_OLD }, extra: LIMITS['80C'] - cur80C },
      { name: 'Max out 80D',         ded: { '80C': cur80C,          '80D': LIMITS['80D'],   STD: LIMITS.STD_OLD }, extra: LIMITS['80D'] - cur80D },
      { name: 'Max out 80C + 80D',   ded: { '80C': LIMITS['80C'],   '80D': LIMITS['80D'],   STD: LIMITS.STD_OLD }, extra: (LIMITS['80C'] - cur80C) + (LIMITS['80D'] - cur80D) },
      { name: 'Max 80C + 80D + NPS', ded: { '80C': LIMITS['80C'],   '80D': LIMITS['80D'],   '80CCD': LIMITS['80CCD'], STD: LIMITS.STD_OLD }, extra: (LIMITS['80C'] - cur80C) + (LIMITS['80D'] - cur80D) + LIMITS['80CCD'] },
    ];

    const results = scenarios.map(sc => {
      const totalDed = Object.values(sc.ded).reduce((s, v) => s + v, 0);
      const { totalTax } = computeTax(Math.max(0, annual_income - totalDed), 'old');
      const saving = currentTax - totalTax;
      return {
        name: sc.name,
        total_deductions:  Math.round(totalDed),
        taxable_income:    Math.round(annual_income - totalDed),
        new_tax:           Math.round(totalTax),
        tax_saving:        Math.round(saving),
        extra_investment:  Math.round(sc.extra),
        immediate_roi_pct: sc.extra > 0 ? Math.round((saving / sc.extra) * 100) : 0,
      };
    });

    res.json({
      current_scenario: { deductions: Math.round(curTotal), taxable_income: Math.round(annual_income - curTotal), tax: Math.round(currentTax) },
      scenarios: results,
      best_scenario: results.reduce((best, sc) => sc.tax_saving > best.tax_saving ? sc : best, results[0]),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/tax/refund-estimator ────────────────────────────────────────────
exports.estimateRefund = async (req, res) => {
  try {
    const { annual_income, tds_paid, deductions = {} } = req.query;
    if (!annual_income || !tds_paid)
      return res.status(400).json({ error: 'annual_income and tds_paid required' });

    const income  = parseFloat(annual_income);
    const tdsPaid = parseFloat(tds_paid);
    const s80C    = Math.min(parseFloat(deductions.section_80C || 0), LIMITS['80C']);
    const s80D    = Math.min(parseFloat(deductions.section_80D || 0), LIMITS['80D']);
    const { totalTax: actualTax } = computeTax(Math.max(0, income - s80C - s80D - LIMITS.STD_OLD), 'old');

    const diff   = tdsPaid - actualTax;
    const status = diff > 0 ? 'refund' : diff < 0 ? 'payable' : 'nil';

    res.json({
      annual_income: Math.round(income), tds_paid: Math.round(tdsPaid),
      actual_tax_liability: Math.round(actualTax),
      refund_or_payable: Math.round(Math.abs(diff)), status,
      message: status === 'refund'
        ? `You will get a refund of ₹${Math.round(diff).toLocaleString('en-IN')}`
        : status === 'payable'
        ? `You need to pay ₹${Math.round(Math.abs(diff)).toLocaleString('en-IN')} more`
        : 'Your TDS matches your tax liability',
      processing_time: '4-6 weeks after ITR filing',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

module.exports = exports;
