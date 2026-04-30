const db = require('../config/db');
const { decodeInsurancePolicy, analyzePolicyDocument, chatWithPolicy, comparePolicies } = require('../utils/aiService');
const Groq = require('groq-sdk');
const { PDFParse } = require('pdf-parse');
const { triggerRebuild } = require('../services/taxEngineService');
// ── Per-policy claim readiness ──
const calcClaimReadiness = (policy) => {
  let score = 0;
  if (policy.coverage_details) score += 30;
  if (policy.sum_assured > 0) score += 30;
  if (policy.nominee_name) score += 40;
  return score;
};

// ── INSURANCE INTELLIGENCE ENGINE ──
const runInsuranceAnalysis = async (userId) => {
  const [policies] = await db.query('SELECT * FROM insurance_policies WHERE user_id=? AND is_active=1', [userId]);
  const [userRows] = await db.query('SELECT monthly_income, full_name FROM users WHERE id=?', [userId]);
  const u = userRows[0];
  const monthlyIncome = parseFloat(u.monthly_income || 0);
  const annualIncome = monthlyIncome * 12;

  // ── STEP 3: Core Metrics ──
  const totalCoverage = policies.reduce((s, p) => s + parseFloat(p.sum_assured || 0), 0);
  const totalPremiumMonthly = policies.reduce((s, p) => {
    const amt = parseFloat(p.premium_amount || 0);
    if (p.premium_frequency === 'yearly') return s + amt / 12;
    if (p.premium_frequency === 'quarterly') return s + amt / 3;
    return s + amt;
  }, 0);
  const totalPremiumAnnual = totalPremiumMonthly * 12;

  // ── STEP 4: Insurance Health Score (100 pts) ──
  // Coverage Score (40 pts)
  const coverageRatio = annualIncome > 0 ? totalCoverage / annualIncome : 0;
  const coverageScore = coverageRatio >= 10 ? 40 : coverageRatio >= 5 ? 25 : coverageRatio > 0 ? 10 : 0;

  // Policy Diversity (20 pts)
  const hasHealth = policies.some(p => p.insurance_type === 'health');
  const hasLife = policies.some(p => p.insurance_type === 'life' || p.insurance_type === 'term');
  const diversityScore = hasHealth && hasLife ? 20 : (hasHealth || hasLife) ? 10 : 0;

  // Claim Readiness (20 pts) — avg of all policy scores
  const avgClaimReadiness = policies.length > 0
    ? policies.reduce((s, p) => s + (p.claim_readiness_score || calcClaimReadiness(p)), 0) / policies.length
    : 0;
  const claimScore = Math.round(avgClaimReadiness * 0.2); // scale 0-100 to 0-20

  // Premium Efficiency (20 pts)
  const premiumRatio = annualIncome > 0 ? (totalPremiumAnnual / annualIncome) * 100 : 0;
  const premiumScore = premiumRatio < 10 ? 20 : premiumRatio <= 20 ? 10 : 5;

  const healthScore = coverageScore + diversityScore + claimScore + premiumScore;

  // ── STEP 5: Risk Detection ──
  const risks = [];
  const now = new Date();

  if (totalCoverage < annualIncome * 10 && annualIncome > 0)
    risks.push({ type: 'critical', code: 'underinsured', message: 'Underinsured — your total cover of ₹' + totalCoverage.toLocaleString('en-IN') + ' is below the recommended 10x annual income (₹' + (annualIncome * 10).toLocaleString('en-IN') + ').' });

  if (!hasHealth)
    risks.push({ type: 'critical', code: 'no_health', message: 'No health insurance — a single hospitalization can cost ₹2-10 lakhs.' });
  else {
    const hp = policies.find(p => p.insurance_type === 'health');
    if (hp && parseFloat(hp.sum_assured) < 500000)
      risks.push({ type: 'high', code: 'low_health_cover', message: 'Health cover of ₹' + parseFloat(hp.sum_assured).toLocaleString('en-IN') + ' is below recommended ₹5,00,000.' });
  }

  if (!hasLife)
    risks.push({ type: 'critical', code: 'no_life', message: 'No life insurance — your family has no financial protection.' });
  else {
    const lp = policies.find(p => p.insurance_type === 'life' || p.insurance_type === 'term');
    if (lp && annualIncome > 0 && parseFloat(lp.sum_assured) < annualIncome * 10)
      risks.push({ type: 'high', code: 'low_life_cover', message: 'Life cover of ₹' + parseFloat(lp.sum_assured).toLocaleString('en-IN') + ' is below recommended 10x income (₹' + (annualIncome * 10).toLocaleString('en-IN') + ').' });
  }

  const missingNominee = policies.filter(p => !p.nominee_name);
  if (missingNominee.length)
    risks.push({ type: 'high', code: 'no_nominee', message: missingNominee.length + ' policy(ies) missing nominee — family cannot claim without nominee.' });

  if (premiumRatio > 20)
    risks.push({ type: 'medium', code: 'high_premium', message: 'You are spending ' + premiumRatio.toFixed(1) + '% of annual income on premiums. Consider reviewing your policies.' });

  // Expiry within 30 days
  policies.forEach(p => {
    if (p.end_date) {
      const daysLeft = Math.ceil((new Date(p.end_date) - now) / 86400000);
      if (daysLeft > 0 && daysLeft <= 30)
        risks.push({ type: 'high', code: 'expiring_soon', message: p.policy_name + ' expires in ' + daysLeft + ' days. Renew immediately.' });
    }
  });

  // ── STEP 6: AI Portfolio Insight ──
  let insight = '';
  try {
    if (process.env.GROQ_API_KEY && policies.length > 0) {
      const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
      const res = await groq.chat.completions.create({
        model: 'llama-3.1-8b-instant',
        messages: [
          { role: 'system', content: 'You are an Indian insurance advisor. Write 2 sentences of personalized portfolio-level advice. Be specific with numbers. Do not calculate.' },
          { role: 'user', content: 'User: ' + u.full_name + ', Annual income: Rs.' + annualIncome.toLocaleString('en-IN') + ', Insurance score: ' + healthScore + '/100, Total coverage: Rs.' + totalCoverage.toLocaleString('en-IN') + ', Monthly premium: Rs.' + Math.round(totalPremiumMonthly).toLocaleString('en-IN') + ', Risks: ' + risks.map(r => r.code).join(', ') + '. Give portfolio advice.' }
        ],
        max_tokens: 120, temperature: 0.3
      });
      insight = res.choices[0].message.content.trim();
    }
  } catch (e) { /* fallback below */ }

  if (!insight) {
    if (healthScore >= 75) insight = 'Your insurance portfolio is well-structured with a score of ' + healthScore + '/100. Maintain your current coverage and review annually.';
    else if (healthScore >= 50) insight = 'Your insurance score is ' + healthScore + '/100. ' + (risks[0] ? risks[0].message : 'Consider improving your coverage.') + ' Review your policies to strengthen protection.';
    else insight = 'Your insurance score is ' + healthScore + '/100 — needs attention. ' + (risks[0] ? risks[0].message : '') + ' Prioritize getting ' + (!hasHealth ? 'health insurance' : 'life insurance') + ' immediately.';
  }

  // ── STEP 7: Auto-trigger alerts ──
  const criticalRisks = risks.filter(r => r.type === 'critical' || r.type === 'high');
  for (const risk of criticalRisks) {
    try {
      // Check if same alert already exists (avoid duplicates)
      const [existing] = await db.query(
        'SELECT id FROM notifications WHERE user_id=? AND type="insurance_alert" AND message LIKE ? AND is_read=0',
        [userId, '%' + risk.code + '%']
      );
      if (!existing.length) {
        await db.query(
          'INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)',
          [userId, 'Insurance Alert', risk.message, 'insurance_alert', risk.type === 'critical' ? 'critical' : 'high']
        );
      }
    } catch (e) { /* skip notification errors */ }
  }

  return {
    health_score: healthScore,
    score_breakdown: { coverage_score: coverageScore, diversity_score: diversityScore, claim_readiness_score: claimScore, premium_efficiency_score: premiumScore },
    total_coverage: Math.round(totalCoverage),
    total_premium_monthly: Math.round(totalPremiumMonthly),
    total_premium_annual: Math.round(totalPremiumAnnual),
    coverage_ratio: parseFloat(coverageRatio.toFixed(2)),
    premium_ratio: parseFloat(premiumRatio.toFixed(1)),
    annual_income: Math.round(annualIncome),
    coverage_gap: Math.max(0, Math.round(annualIncome * 10 - totalCoverage)),
    has_health: hasHealth,
    has_life: hasLife,
    total_policies: policies.length,
    risks,
    insight,
    grade: healthScore >= 80 ? 'Excellent' : healthScore >= 65 ? 'Good' : healthScore >= 50 ? 'Fair' : healthScore >= 35 ? 'Poor' : 'Critical'
  };
};

// POST /api/insurance
exports.addPolicy = async (req, res) => {
  try {
    const { policy_name, insurance_type, provider_name, policy_number, premium_amount, premium_frequency, sum_assured, start_date, end_date, nominee_name, coverage_details } = req.body;

    let plain_language_summary = null;
    if (coverage_details) {
      try { plain_language_summary = await decodeInsurancePolicy(coverage_details, policy_name); } catch (e) {}
    }

    const tempPolicy = { coverage_details, sum_assured: sum_assured || 0, nominee_name };
    const claim_readiness_score = calcClaimReadiness(tempPolicy);

    const [result] = await db.query(
      `INSERT INTO insurance_policies (user_id, policy_name, insurance_type, provider_name, policy_number, premium_amount, premium_frequency, sum_assured, start_date, end_date, nominee_name, coverage_details, plain_language_summary, claim_readiness_score)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [req.user.id, policy_name, insurance_type, provider_name || null, policy_number || null, premium_amount || null, premium_frequency || 'yearly', sum_assured || 0, start_date || null, end_date || null, nominee_name || null, coverage_details || null, plain_language_summary, claim_readiness_score]
    );

    // Auto-trigger analysis after adding policy
    let analysis = null;
    try { analysis = await runInsuranceAnalysis(req.user.id); } catch (e) {}

    // Rebuild tax profile non-blocking (new policy may qualify for 80C/80D)
    triggerRebuild(req.user.id);

    res.status(201).json({ id: result.insertId, plain_language_summary, claim_readiness_score, analysis });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/insurance
exports.getPolicies = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM insurance_policies WHERE user_id=? AND is_active=1 ORDER BY created_at DESC', [req.user.id]);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/insurance/analysis — Full Intelligence Engine
exports.getAnalysis = async (req, res) => {
  try {
    const analysis = await runInsuranceAnalysis(req.user.id);
    res.json(analysis);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/insurance/gap-analysis (kept for backward compat)
exports.getGapAnalysis = async (req, res) => {
  try {
    const analysis = await runInsuranceAnalysis(req.user.id);
    res.json({ gaps: analysis.risks, total_policies: analysis.total_policies });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// DELETE /api/insurance/:id
exports.deletePolicy = async (req, res) => {
  try {
    await db.query('UPDATE insurance_policies SET is_active=0 WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Policy removed.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/insurance/analyze-document
exports.analyzeDocument = async (req, res) => {
  try {
    let policyText = '';

    if (req.file) {
      const parser = new PDFParse({ data: req.file.buffer });
      const pdfData = await parser.getText();
      policyText = pdfData.text;
    } else if (req.body.pastedText) {
      policyText = req.body.pastedText;
    } else {
      return res.status(400).json({ error: 'No document or text provided.' });
    }

    // Clean text and truncate to avoid exceeding token limits (~30,000 chars)
    policyText = policyText.replace(/\s+/g, ' ').trim();
    if (policyText.length > 30000) {
      policyText = policyText.substring(0, 30000) + '... [TRUNCATED]';
    }

    const analysis = await analyzePolicyDocument(policyText);
    res.json({ ...analysis, extracted_text: policyText });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/insurance/chat-policy
exports.chatPolicy = async (req, res) => {
  try {
    const { policyText, message, history } = req.body;
    if (!policyText || !message) return res.status(400).json({ error: 'policyText and message required.' });

    const reply = await chatWithPolicy(policyText, message, history || []);
    res.json({ reply });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/insurance/compare-documents
exports.compareDocuments = async (req, res) => {
  try {
    let text1 = req.body.pastedText1 || '';
    let text2 = req.body.pastedText2 || '';

    if (req.files) {
      if (req.files.document1) {
        const parser1 = new PDFParse({ data: req.files.document1[0].buffer });
        const data1 = await parser1.getText();
        text1 = data1.text;
      }
      if (req.files.document2) {
        const parser2 = new PDFParse({ data: req.files.document2[0].buffer });
        const data2 = await parser2.getText();
        text2 = data2.text;
      }
    }

    if (!text1 || !text2) return res.status(400).json({ error: 'Both documents must be provided.' });

    text1 = text1.replace(/\s+/g, ' ').trim().substring(0, 30000);
    text2 = text2.replace(/\s+/g, ' ').trim().substring(0, 30000);

    const comparison = await comparePolicies(text1, text2);
    res.json(comparison);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// POST /api/insurance/sync-policies
// Fetch and sync policies from insurer APIs (mock + real abstraction)
// Body: { identifier, provider_codes[] }
// ═══════════════════════════════════════════════════════════════════════════
exports.syncPolicies = async (req, res) => {
  try {
    const { identifier, provider_codes } = req.body;
    if (!identifier)
      return res.status(400).json({ error: 'identifier (PAN / phone / policy number) required.' });

    // Ensure insurance_providers table exists
    await db.query(`
      CREATE TABLE IF NOT EXISTS insurance_providers (
        id              INT AUTO_INCREMENT PRIMARY KEY,
        provider_code   VARCHAR(20)  NOT NULL UNIQUE,
        provider_name   VARCHAR(150) NOT NULL,
        irda_reg_number VARCHAR(50)  DEFAULT NULL,
        provider_type   ENUM('life','health','general','composite') NOT NULL,
        api_endpoint    VARCHAR(300) DEFAULT NULL,
        api_key_env     VARCHAR(100) DEFAULT NULL,
        is_active       TINYINT(1)   NOT NULL DEFAULT 1,
        logo_url        VARCHAR(300) DEFAULT NULL,
        helpline        VARCHAR(30)  DEFAULT NULL,
        claim_email     VARCHAR(150) DEFAULT NULL,
        created_at      TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_prov_type (provider_type)
      )
    `).catch(() => {});

    // Seed providers if empty
    const [cnt] = await db.query('SELECT COUNT(*) AS c FROM insurance_providers');
    if (parseInt(cnt[0]?.c || 0) === 0) {
      await db.query(`
        INSERT IGNORE INTO insurance_providers
          (provider_code, provider_name, irda_reg_number, provider_type, helpline, claim_email)
        VALUES
          ('LIC',          'Life Insurance Corporation of India', '512', 'life',    '022-68276827',  'bo@licindia.com'),
          ('HDFC_LIFE',    'HDFC Life Insurance',                 '101', 'life',    '1800-266-9777', 'service@hdfclife.com'),
          ('ICICI_PRU',    'ICICI Prudential Life Insurance',     '105', 'life',    '1860-266-7766', 'lifeline@iciciprulife.com'),
          ('SBI_LIFE',     'SBI Life Insurance',                  '111', 'life',    '1800-267-9090', 'info@sbilife.co.in'),
          ('STAR_HEALTH',  'Star Health and Allied Insurance',    '129', 'health',  '1800-425-2255', 'support@starhealth.in'),
          ('NIVA_BUPA',    'Niva Bupa Health Insurance',          '145', 'health',  '1800-200-8888', 'care@nivabupa.com'),
          ('BAJAJ_ALLIANZ','Bajaj Allianz General Insurance',     '113', 'general', '1800-209-5858', 'bagichelp@bajajallianz.co.in'),
          ('NEW_INDIA',    'New India Assurance',                 '190', 'general', '1800-209-1415', 'ho@newindia.co.in')
      `).catch(() => {});
    }

    // Ensure new columns exist on insurance_policies
    await db.query(`ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renewal_status ENUM('active','expiring_soon','expired','renewed','cancelled') NOT NULL DEFAULT 'active'`).catch(() => {});
    await db.query(`ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renewal_reminder_sent TINYINT(1) NOT NULL DEFAULT 0`).catch(() => {});
    await db.query(`ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS synced_from_provider TINYINT(1) NOT NULL DEFAULT 0`).catch(() => {});
    await db.query(`ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS provider_policy_id VARCHAR(100) DEFAULT NULL`).catch(() => {});

    const { syncPolicies } = require('../services/insurerApiService');
    const results = await syncPolicies(req.user.id, identifier, provider_codes || null);

    // Notify user
    if (results.total_new > 0) {
      await db.query(
        `INSERT INTO notifications (user_id, title, message, type, priority, action_url)
         VALUES (?,?,?,?,?,?)`,
        [req.user.id,
         `${results.total_new} new policy(ies) synced`,
         `We found and synced ${results.total_new} new insurance policy(ies) from your insurers.`,
         'insurance_alert', 'medium', '/pages/insurance.html']
      ).catch(() => {});
    }

    res.json({
      message:       `Sync complete. ${results.total_new} new, ${results.total_updated} updated.`,
      total_new:     results.total_new,
      total_updated: results.total_updated,
      synced:        results.synced,
      failed:        results.failed,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// GET /api/insurance/renewal-alerts
// Returns policies expiring in 30/15/7 days with renewal suggestions
// ═══════════════════════════════════════════════════════════════════════════
exports.getRenewalAlerts = async (req, res) => {
  try {
    // Ensure columns exist
    await db.query(`ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renewal_status ENUM('active','expiring_soon','expired','renewed','cancelled') NOT NULL DEFAULT 'active'`).catch(() => {});

    const [policies] = await db.query(
      `SELECT *, DATEDIFF(end_date, CURDATE()) AS days_left
       FROM insurance_policies
       WHERE user_id=? AND is_active=1 AND end_date IS NOT NULL
         AND end_date >= CURDATE()
       ORDER BY end_date ASC`,
      [req.user.id]
    );

    const critical = [];  // ≤ 7 days
    const urgent   = [];  // 8–15 days
    const upcoming = [];  // 16–30 days
    const safe     = [];  // > 30 days

    for (const p of policies) {
      const days = parseInt(p.days_left);
      const entry = {
        id:               p.id,
        policy_name:      p.policy_name,
        insurance_type:   p.insurance_type,
        provider_name:    p.provider_name,
        policy_number:    p.policy_number,
        end_date:         p.end_date,
        days_left:        days,
        premium_amount:   parseFloat(p.premium_amount || 0),
        sum_assured:      parseFloat(p.sum_assured || 0),
        renewal_status:   p.renewal_status || 'active',
        action:           days <= 7  ? 'RENEW IMMEDIATELY'
                        : days <= 15 ? 'Renew this week'
                        : days <= 30 ? 'Plan renewal soon'
                        : 'No action needed',
        suggestion: days <= 30
          ? `Contact ${p.provider_name || 'your insurer'} to renew ${p.policy_name}. Premium: ₹${parseFloat(p.premium_amount || 0).toLocaleString('en-IN')}/${p.premium_frequency || 'year'}.`
          : null,
      };

      if (days <= 7)       critical.push(entry);
      else if (days <= 15) urgent.push(entry);
      else if (days <= 30) upcoming.push(entry);
      else                 safe.push(entry);
    }

    res.json({
      summary: {
        critical_count: critical.length,
        urgent_count:   urgent.length,
        upcoming_count: upcoming.length,
        total_expiring: critical.length + urgent.length + upcoming.length,
      },
      critical,
      urgent,
      upcoming,
      safe,
      message: critical.length > 0
        ? `🚨 ${critical.length} policy(ies) expire within 7 days — renew immediately!`
        : urgent.length > 0
        ? `⚠️ ${urgent.length} policy(ies) expire within 15 days.`
        : upcoming.length > 0
        ? `📅 ${upcoming.length} policy(ies) expire within 30 days.`
        : '✅ All policies are active with no immediate renewals needed.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// GET /api/insurance/providers
// List all IRDA-registered providers in the system
// ═══════════════════════════════════════════════════════════════════════════
exports.getProviders = async (req, res) => {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS insurance_providers (
        id              INT AUTO_INCREMENT PRIMARY KEY,
        provider_code   VARCHAR(20)  NOT NULL UNIQUE,
        provider_name   VARCHAR(150) NOT NULL,
        irda_reg_number VARCHAR(50)  DEFAULT NULL,
        provider_type   ENUM('life','health','general','composite') NOT NULL,
        is_active       TINYINT(1)   NOT NULL DEFAULT 1,
        helpline        VARCHAR(30)  DEFAULT NULL,
        claim_email     VARCHAR(150) DEFAULT NULL,
        created_at      TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(() => {});

    const [rows] = await db.query(
      'SELECT id, provider_code, provider_name, irda_reg_number, provider_type, helpline, claim_email FROM insurance_providers WHERE is_active=1 ORDER BY provider_type, provider_name'
    );
    res.json({ providers: rows, total: rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
