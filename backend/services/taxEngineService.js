'use strict';
/**
 * FINLIFE — Tax Engine Service
 * Core tax intelligence: detection, calculation, profile rebuild, suggestions.
 */

const db = require('../config/db');

// ─── Financial Year Helpers ───────────────────────────────────────────────────

/** Returns current Indian FY string e.g. "2025-26" */
const getCurrentFY = () => {
  const now   = new Date();
  const year  = now.getFullYear();
  const month = now.getMonth() + 1; // 1-indexed
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
};

/** Returns calendar date range for a FY string */
const getFYDateRange = (fy) => {
  const start = parseInt(fy.split('-')[0], 10);
  return { startDate: `${start}-04-01`, endDate: `${start + 1}-03-31` };
};

// ─── Statutory Limits ─────────────────────────────────────────────────────────
const LIMITS = {
  '80C':     150000,
  '80CCD':    50000,
  '80D':      25000,
  'STD_OLD':  50000,
  'STD_NEW':  75000,
};

// Investment types → 80C
const TYPES_80C   = ['elss','ppf','lic','ulip','tax_saver_fd','epf','nsc','scss','mutual_fund','sip','fd','rd'];
// Investment types → 80CCD (NPS)
const TYPES_80CCD = ['nps'];

// ─── Pure Tax Math ────────────────────────────────────────────────────────────

/**
 * Compute tax for a given taxable income under old or new regime.
 * Returns { baseTax, surcharge, cess, totalTax }
 */
const computeTax = (taxableIncome, regime) => {
  let baseTax = 0;
  const t = Math.max(0, taxableIncome);

  if (regime === 'old') {
    if (t > 1500000)      baseTax = 187500 + (t - 1500000) * 0.30;
    else if (t > 1000000) baseTax = 112500 + (t - 1000000) * 0.20;
    else if (t > 500000)  baseTax = 12500  + (t - 500000)  * 0.20;
    else if (t > 250000)  baseTax = (t - 250000) * 0.05;
    else                  baseTax = 0;
    // 87A rebate: if taxable income <= 5L, tax = 0
    if (t <= 500000) baseTax = 0;
  } else {
    // New regime slabs (FY 2024-25, Budget 2024)
    if (t > 1500000)      baseTax = 150000 + (t - 1500000) * 0.30;
    else if (t > 1200000) baseTax = 90000  + (t - 1200000) * 0.20;
    else if (t > 900000)  baseTax = 45000  + (t - 900000)  * 0.15;
    else if (t > 600000)  baseTax = 15000  + (t - 600000)  * 0.10;
    else if (t > 300000)  baseTax = (t - 300000) * 0.05;
    else                  baseTax = 0;
    // 87A rebate: if taxable income <= 7L, tax = 0
    if (t <= 700000) baseTax = 0;
  }

  let surcharge = 0;
  if (t > 10000000)     surcharge = baseTax * 0.15;
  else if (t > 5000000) surcharge = baseTax * 0.10;
  else if (t > 1000000) surcharge = baseTax * 0.10;

  const cess     = (baseTax + surcharge) * 0.04;
  const totalTax = baseTax + surcharge + cess;

  return {
    baseTax:   Math.round(baseTax),
    surcharge: Math.round(surcharge),
    cess:      Math.round(cess),
    totalTax:  Math.round(totalTax),
  };
};

// ─── Auto-Detection: pull deductions from live DB data ───────────────────────

/**
 * Scan investments + insurance_policies + transactions for this user+FY.
 * Returns raw array of deduction objects (not yet capped).
 */
const detectDeductions = async (userId, fy) => {
  const { startDate, endDate } = getFYDateRange(fy);
  const deductions = [];

  // 1. Investments → 80C and 80CCD
  const [investments] = await db.query(
    `SELECT id, investment_type, asset_name, amount_invested
     FROM investments
     WHERE user_id = ? AND status != 'cancelled'
       AND investment_date BETWEEN ? AND ?`,
    [userId, startDate, endDate]
  );

  for (const inv of investments) {
    const type = (inv.investment_type || '').toLowerCase();
    const name = (inv.asset_name || '').toLowerCase();
    const amt  = parseFloat(inv.amount_invested || 0);
    if (amt <= 0) continue;

    if (TYPES_80CCD.some(t => type.includes(t) || name.includes(t))) {
      deductions.push({ section: '80CCD', amount: amt, source: 'investment',
        reference_id: inv.id, description: `NPS: ${inv.asset_name}` });
    } else if (TYPES_80C.some(t => type.includes(t) || name.includes(t))) {
      deductions.push({ section: '80C', amount: amt, source: 'investment',
        reference_id: inv.id, description: `${inv.investment_type?.toUpperCase()}: ${inv.asset_name}` });
    }
  }

  // 2. Insurance policies → 80D (health) or 80C (life/term)
  const [policies] = await db.query(
    `SELECT id, policy_name, insurance_type, premium_amount, premium_frequency
     FROM insurance_policies WHERE user_id = ? AND is_active = 1`,
    [userId]
  );

  for (const pol of policies) {
    let annual = parseFloat(pol.premium_amount || 0);
    if (annual <= 0) continue;
    if (pol.premium_frequency === 'monthly')      annual *= 12;
    else if (pol.premium_frequency === 'quarterly') annual *= 4;

    const itype = (pol.insurance_type || '').toLowerCase();
    if (['health','medical','mediclaim'].some(t => itype.includes(t))) {
      deductions.push({ section: '80D', amount: annual, source: 'insurance',
        reference_id: pol.id, description: `Health Insurance: ${pol.policy_name}` });
    } else if (['life','term','ulip','endowment'].some(t => itype.includes(t))) {
      deductions.push({ section: '80C', amount: annual, source: 'insurance',
        reference_id: pol.id, description: `Life Insurance: ${pol.policy_name}` });
    }
  }

  // 3. Transactions with category=investment or insurance (catch anything not in investments table)
  const [txns] = await db.query(
    `SELECT id, category, amount, decoded_description
     FROM transactions
     WHERE user_id = ? AND type = 'debit' AND status = 'success'
       AND transaction_date BETWEEN ? AND ?
       AND category IN ('investment','insurance')`,
    [userId, startDate, endDate]
  );

  for (const txn of txns) {
    const amt = parseFloat(txn.amount || 0);
    if (amt <= 0) continue;
    // Skip if already counted via investments/insurance tables
    const alreadyCounted = deductions.some(d => d.reference_id === txn.id);
    if (alreadyCounted) continue;

    if (txn.category === 'investment') {
      deductions.push({ section: '80C', amount: amt, source: 'transaction',
        reference_id: txn.id, description: `Investment: ${txn.decoded_description}` });
    } else if (txn.category === 'insurance') {
      deductions.push({ section: '80D', amount: amt, source: 'transaction',
        reference_id: txn.id, description: `Insurance: ${txn.decoded_description}` });
    }
  }

  return deductions;
};

// ─── Aggregate + Cap ──────────────────────────────────────────────────────────

/**
 * Sum raw deductions by section, apply caps, add standard deduction.
 * Returns { bySection, total }
 */
const aggregateDeductions = (rawDeductions, regime) => {
  if (regime === 'new') {
    return { bySection: { STD: LIMITS.STD_NEW }, total: LIMITS.STD_NEW };
  }

  const bySection = {};
  for (const d of rawDeductions) {
    bySection[d.section] = (bySection[d.section] || 0) + d.amount;
  }

  // Apply caps
  if (bySection['80C'])   bySection['80C']   = Math.min(bySection['80C'],   LIMITS['80C']);
  if (bySection['80CCD']) bySection['80CCD'] = Math.min(bySection['80CCD'], LIMITS['80CCD']);
  if (bySection['80D'])   bySection['80D']   = Math.min(bySection['80D'],   LIMITS['80D']);

  // Standard deduction always applies in old regime
  bySection['STD'] = LIMITS.STD_OLD;

  const total = Object.values(bySection).reduce((s, v) => s + v, 0);
  return { bySection, total };
};

// ─── Full Rebuild ─────────────────────────────────────────────────────────────

/**
 * Rebuild tax profile for a user for the given FY.
 * Upserts tax_profiles + replaces tax_deductions rows.
 */
const rebuildTaxProfile = async (userId, fy) => {
  fy = fy || getCurrentFY();
  const { startDate, endDate } = getFYDateRange(fy);

  // Step 1: Annual income — use higher of salary profile vs actual credits
  const [userRows] = await db.query('SELECT monthly_income FROM users WHERE id = ?', [userId]);
  const salaryIncome = parseFloat(userRows[0]?.monthly_income || 0) * 12;

  const [creditRows] = await db.query(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM transactions
     WHERE user_id = ? AND type = 'credit' AND status = 'success'
       AND transaction_date BETWEEN ? AND ?`,
    [userId, startDate, endDate]
  );
  const txnIncome  = parseFloat(creditRows[0]?.total || 0);
  const totalIncome = Math.max(salaryIncome, txnIncome);

  // Step 2: Get user's chosen regime (default old)
  const [profileRows] = await db.query(
    'SELECT regime FROM tax_profiles WHERE user_id = ? AND financial_year = ?',
    [userId, fy]
  );
  const regime = profileRows[0]?.regime || 'old';

  // Step 3: Detect + aggregate deductions
  const rawDeductions = await detectDeductions(userId, fy);
  const { bySection, total: totalDeductions } = aggregateDeductions(rawDeductions, regime);

  // Step 4: Compute tax
  const taxableIncome = Math.max(0, totalIncome - totalDeductions);
  const { baseTax, surcharge, cess, totalTax } = computeTax(taxableIncome, regime);
  const effectiveRate = totalIncome > 0
    ? parseFloat(((totalTax / totalIncome) * 100).toFixed(2)) : 0;

  // Step 5: Upsert tax_profiles
  await db.query(
    `INSERT INTO tax_profiles
       (user_id, financial_year, regime, total_income, total_deductions,
        taxable_income, estimated_tax, base_tax, surcharge, cess,
        effective_rate, monthly_tax)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE
       total_income     = VALUES(total_income),
       total_deductions = VALUES(total_deductions),
       taxable_income   = VALUES(taxable_income),
       estimated_tax    = VALUES(estimated_tax),
       base_tax         = VALUES(base_tax),
       surcharge        = VALUES(surcharge),
       cess             = VALUES(cess),
       effective_rate   = VALUES(effective_rate),
       monthly_tax      = VALUES(monthly_tax),
       last_updated     = NOW()`,
    [userId, fy, regime, totalIncome, totalDeductions,
     taxableIncome, totalTax, baseTax, surcharge, cess,
     effectiveRate, Math.round(totalTax / 12)]
  );

  // Step 6: Replace tax_deductions for this user+FY
  await db.query(
    'DELETE FROM tax_deductions WHERE user_id = ? AND financial_year = ?',
    [userId, fy]
  );
  if (rawDeductions.length > 0) {
    const rows = rawDeductions.map(d => [
      userId, fy, d.section, d.amount, d.source,
      d.reference_id || null, d.description || null,
    ]);
    await db.query(
      `INSERT INTO tax_deductions
         (user_id, financial_year, section, amount, source, reference_id, description)
       VALUES ?`,
      [rows]
    );
  }

  return {
    financial_year: fy, regime,
    total_income:     Math.round(totalIncome),
    total_deductions: Math.round(totalDeductions),
    deductions_by_section: bySection,
    taxable_income:   Math.round(taxableIncome),
    base_tax: baseTax, surcharge, cess,
    estimated_tax:    totalTax,
    effective_rate:   effectiveRate,
    monthly_tax:      Math.round(totalTax / 12),
  };
};

// ─── Non-blocking trigger ─────────────────────────────────────────────────────

/** Fire-and-forget. Call from addTransaction, addInvestment, addPolicy. */
const triggerRebuild = (userId) => {
  rebuildTaxProfile(userId).catch(err =>
    console.error('[TaxEngine] rebuild failed for user', userId, ':', err.message)
  );
};

// ─── Smart Suggestions ────────────────────────────────────────────────────────

const generateSuggestions = (profile, bySectionRaw) => {
  const suggestions = [];
  const { regime, total_income, estimated_tax } = profile;

  if (regime === 'new') {
    return [{
      priority: 'info', section: 'REGIME',
      title: 'You are on the New Regime',
      message: 'New regime has no deductions but lower slabs. Switch to Old Regime if your total deductions exceed ₹3.75L.',
      tax_saving: 0,
    }];
  }

  const marginalRate = total_income > 1000000 ? 0.30 : total_income > 500000 ? 0.20 : 0.05;
  const withCess = (amt) => Math.round(amt * marginalRate * 1.04);

  const used80C   = Math.min(bySectionRaw['80C']   || 0, LIMITS['80C']);
  const used80D   = Math.min(bySectionRaw['80D']   || 0, LIMITS['80D']);
  const used80CCD = Math.min(bySectionRaw['80CCD'] || 0, LIMITS['80CCD']);

  const rem80C   = LIMITS['80C']   - used80C;
  const rem80D   = LIMITS['80D']   - used80D;
  const rem80CCD = LIMITS['80CCD'] - used80CCD;

  if (rem80C > 0) {
    suggestions.push({
      priority: 'high', section: '80C',
      title: `Invest ₹${rem80C.toLocaleString('en-IN')} more in 80C`,
      message: `You've used ₹${used80C.toLocaleString('en-IN')} of ₹1,50,000 limit (${Math.round((used80C/LIMITS['80C'])*100)}%). Investing ₹${rem80C.toLocaleString('en-IN')} more saves ₹${withCess(rem80C).toLocaleString('en-IN')} in tax.`,
      tax_saving: withCess(rem80C),
      options: [
        { product: 'ELSS Mutual Fund', lock_in: '3 years',  returns: '12-15% p.a.' },
        { product: 'PPF',              lock_in: '15 years', returns: '7.1% p.a.'   },
        { product: 'Tax Saver FD',     lock_in: '5 years',  returns: '6-7% p.a.'   },
      ],
    });
  }

  if (rem80D > 0) {
    suggestions.push({
      priority: 'high', section: '80D',
      title: `Buy health insurance for ₹${rem80D.toLocaleString('en-IN')}`,
      message: `You've used ₹${used80D.toLocaleString('en-IN')} of ₹25,000 health insurance limit. Adding ₹${rem80D.toLocaleString('en-IN')} in premium saves ₹${withCess(rem80D).toLocaleString('en-IN')} in tax.`,
      tax_saving: withCess(rem80D),
      options: [
        { product: 'Family Floater Health Plan', coverage: '₹5-10L' },
        { product: 'Top-up Health Plan',         coverage: '₹10-20L' },
      ],
    });
  }

  if (rem80CCD > 0) {
    suggestions.push({
      priority: 'medium', section: '80CCD(1B)',
      title: `Invest ₹${rem80CCD.toLocaleString('en-IN')} in NPS`,
      message: `NPS gives an extra ₹50,000 deduction over 80C. Investing ₹${rem80CCD.toLocaleString('en-IN')} saves ₹${withCess(rem80CCD).toLocaleString('en-IN')} in tax.`,
      tax_saving: withCess(rem80CCD),
      options: [{ product: 'NPS Tier 1', lock_in: 'Till 60 years', returns: '9-12% p.a.' }],
    });
  }

  if (suggestions.length === 0) {
    suggestions.push({
      priority: 'info', section: 'ALL',
      title: '✅ All deductions maximized!',
      message: `You have fully utilized all available deductions. Your tax liability is ₹${estimated_tax.toLocaleString('en-IN')}.`,
      tax_saving: 0,
    });
  }

  return suggestions;
};

// ─── Ensure Tables ────────────────────────────────────────────────────────────

let _tablesReady = false;
const ensureTables = async () => {
  if (_tablesReady) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS tax_profiles (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      user_id          INT NOT NULL,
      financial_year   VARCHAR(10) NOT NULL DEFAULT '2025-26',
      regime           ENUM('old','new') NOT NULL DEFAULT 'old',
      total_income     DECIMAL(15,2) NOT NULL DEFAULT 0,
      total_deductions DECIMAL(15,2) NOT NULL DEFAULT 0,
      taxable_income   DECIMAL(15,2) NOT NULL DEFAULT 0,
      estimated_tax    DECIMAL(15,2) NOT NULL DEFAULT 0,
      base_tax         DECIMAL(15,2) NOT NULL DEFAULT 0,
      surcharge        DECIMAL(15,2) NOT NULL DEFAULT 0,
      cess             DECIMAL(15,2) NOT NULL DEFAULT 0,
      effective_rate   DECIMAL(5,2)  NOT NULL DEFAULT 0,
      monthly_tax      DECIMAL(15,2) NOT NULL DEFAULT 0,
      last_updated     TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_fy (user_id, financial_year),
      INDEX idx_tp_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS tax_deductions (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      user_id        INT NOT NULL,
      financial_year VARCHAR(10) NOT NULL DEFAULT '2025-26',
      section        VARCHAR(20) NOT NULL,
      amount         DECIMAL(15,2) NOT NULL DEFAULT 0,
      source         ENUM('investment','insurance','transaction','manual') NOT NULL,
      reference_id   INT DEFAULT NULL,
      description    VARCHAR(255) DEFAULT NULL,
      created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_td_user_fy (user_id, financial_year),
      INDEX idx_td_section (section),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  _tablesReady = true;
};

module.exports = {
  getCurrentFY, getFYDateRange, computeTax,
  detectDeductions, aggregateDeductions,
  rebuildTaxProfile, triggerRebuild,
  generateSuggestions, ensureTables, LIMITS,
};