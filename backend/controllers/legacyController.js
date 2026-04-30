const db = require('../config/db');
const { encrypt, decrypt } = require('../utils/encryption');
const {
  sendHeirAccessRequestNotification,
  sendHeirRequestApprovedNotification,
  sendOtpToNominee
} = require('../utils/emailService');
const generateOtp = () => Math.floor(100000 + Math.random() * 900000).toString();
// POST /api/legacy/assets
exports.addAsset = async (req, res) => {
  try {
    const { asset_type, asset_name, institution_name, account_reference, nominee_name,
            nominee_relationship, nominee_contact, estimated_value, location_notes,
            important_contacts, notes } = req.body;
    const [result] = await db.query(
      `INSERT INTO legacy_vault (user_id, asset_type, asset_name, institution_name,
        account_reference, nominee_name, nominee_relationship, nominee_contact,
        estimated_value, location_notes, important_contacts, notes, is_nominee_updated)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [req.user.id, asset_type, asset_name, institution_name || null,
       encrypt(account_reference) || null, nominee_name || null,
       nominee_relationship || null, nominee_contact || null, estimated_value || 0,
       encrypt(location_notes) || null, important_contacts || null,
       encrypt(notes) || null, nominee_name ? 1 : 0]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// GET /api/legacy/assets
exports.getAssets = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM legacy_vault WHERE user_id=? ORDER BY asset_type', [req.user.id]);
    res.json(rows.map(r => ({
      ...r,
      account_reference: decrypt(r.account_reference),
      location_notes:    decrypt(r.location_notes),
      notes:             decrypt(r.notes)
    })));
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// GET /api/legacy/nominee-health
exports.getNomineeHealth = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT id, asset_name, asset_type, nominee_name FROM legacy_vault WHERE user_id=?',
      [req.user.id]
    );
    const total = rows.length;
    const withNominee = rows.filter(r => r.nominee_name).length;
    res.json({
      score:               total > 0 ? Math.round((withNominee / total) * 100) : 0,
      total_assets:        total,
      assets_with_nominee: withNominee,
      missing_nominee:     rows.filter(r => !r.nominee_name)
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// GET /api/legacy/nomination-analysis  ── MODULE 2: Nomination Gap Intelligence Engine
exports.getNominationAnalysis = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT id, asset_name, asset_type, nominee_name, institution_name, estimated_value FROM legacy_vault WHERE user_id=?',
      [req.user.id]
    );

    // ── Legal cost + delay + fix instructions per asset type ──
    const ASSET_RULES = {
      bank_account:  { cost: 30000, months: 6,  risk: 'high',   form: 'DA1/DA2 Form', fix: 'Visit your bank branch with your Aadhaar and PAN. Ask for the Nomination Registration form (DA1). Takes 15 minutes.', court_needed: true  },
      mutual_fund:   { cost: 5000,  months: 2,  risk: 'medium', form: 'Nomination Form (AMC)', fix: 'Log in to your AMC portal (e.g. HDFC MF, SBI MF) → Profile → Nominee. Or visit the nearest AMC branch.', court_needed: false },
      insurance:     { cost: 10000, months: 3,  risk: 'high',   form: 'Nomination Change Form', fix: 'Contact your insurance company branch or call their helpline. Carry your policy document and Aadhaar.', court_needed: false },
      property:      { cost: 50000, months: 12, risk: 'critical', form: 'Will / Succession Certificate', fix: 'Consult a lawyer to draft a Will immediately. Without a Will, your family needs a court-issued Succession Certificate (6-12 months, ₹30,000-50,000).', court_needed: true  },
      demat:         { cost: 15000, months: 4,  risk: 'high',   form: 'Nomination Form (DP)', fix: 'Log in to your broker (Zerodha/Groww/Upstox) → Profile → Nominee Registration. Or visit your DP branch.', court_needed: true  },
      vehicle:       { cost: 5000,  months: 2,  risk: 'low',    form: 'RC Transfer Form 31', fix: 'Visit your nearest RTO with the vehicle RC. Nominee transfer is straightforward with Form 31.', court_needed: false },
      locker:        { cost: 20000, months: 6,  risk: 'high',   form: 'Locker Nominee Form', fix: 'Visit your bank branch and fill the Safe Deposit Locker Nomination form. Carry Aadhaar and PAN.', court_needed: true  },
      other:         { cost: 20000, months: 6,  risk: 'medium', form: 'Succession Certificate', fix: 'Consult a lawyer to understand the specific nomination/transfer process for this asset type.', court_needed: true  },
    };

    const total = rows.length;
    const withNominee = rows.filter(r => r.nominee_name).length;
    const missing = rows.filter(r => !r.nominee_name);

    // ── Per-asset analysis ──
    let totalLegalCost = 0;
    let maxDelayMonths = 0;
    let totalValueAtRisk = 0;

    const assetAnalysis = rows.map(r => {
      const rule = ASSET_RULES[r.asset_type] || ASSET_RULES.other;
      const value = parseFloat(r.estimated_value || 0);
      const hasMissing = !r.nominee_name;

      if (hasMissing) {
        totalLegalCost  += rule.cost;
        totalValueAtRisk += value;
        if (rule.months > maxDelayMonths) maxDelayMonths = rule.months;
      }

      return {
        id:               r.id,
        asset_name:       r.asset_name,
        asset_type:       r.asset_type,
        institution_name: r.institution_name,
        estimated_value:  value,
        has_nominee:      !!r.nominee_name,
        nominee_name:     r.nominee_name || null,
        risk_level:       hasMissing ? rule.risk : 'none',
        legal_cost:       hasMissing ? rule.cost : 0,
        delay_months:     hasMissing ? rule.months : 0,
        court_needed:     hasMissing ? rule.court_needed : false,
        form_needed:      hasMissing ? rule.form : null,
        fix_instructions: hasMissing ? rule.fix : null,
        warning:          hasMissing
          ? `⚠️ ${r.asset_name} (${r.asset_type.replace('_',' ')}) worth ₹${value.toLocaleString('en-IN')} has no nominee — your family may need ${rule.court_needed ? 'a court order' : 'extra paperwork'} (est. ₹${rule.cost.toLocaleString('en-IN')}, ${rule.months} months)`
          : null
      };
    });

    // ── Weighted health score ──
    // Weight by value: assets with nominees contribute their value to the "safe" pool
    const totalValue = rows.reduce((s, r) => s + parseFloat(r.estimated_value || 0), 0);
    const safeValue  = rows.filter(r => r.nominee_name).reduce((s, r) => s + parseFloat(r.estimated_value || 0), 0);
    const weightedScore = totalValue > 0 ? Math.round((safeValue / totalValue) * 100) : (total > 0 ? Math.round((withNominee / total) * 100) : 100);

    // ── Risk summary ──
    const criticalCount = assetAnalysis.filter(a => a.risk_level === 'critical').length;
    const highCount     = assetAnalysis.filter(a => a.risk_level === 'high').length;
    const mediumCount   = assetAnalysis.filter(a => a.risk_level === 'medium').length;

    // ── Overall verdict ──
    let verdict, verdict_color;
    if (weightedScore === 100)      { verdict = '✅ Excellent — All assets are nomination-ready'; verdict_color = 'green'; }
    else if (weightedScore >= 75)   { verdict = '🟡 Good — A few assets need attention'; verdict_color = 'yellow'; }
    else if (weightedScore >= 50)   { verdict = '🟠 Fair — Significant gaps exist'; verdict_color = 'orange'; }
    else if (weightedScore >= 25)   { verdict = '🔴 Poor — Most assets are unprotected'; verdict_color = 'red'; }
    else                            { verdict = '🚨 Critical — Immediate action required'; verdict_color = 'red'; }

    res.json({
      health_score:        weightedScore,
      simple_score:        total > 0 ? Math.round((withNominee / total) * 100) : 100,
      verdict,
      verdict_color,
      total_assets:        total,
      assets_with_nominee: withNominee,
      assets_missing:      missing.length,
      total_value:         Math.round(totalValue),
      value_at_risk:       Math.round(totalValueAtRisk),
      safe_value:          Math.round(safeValue),
      estimated_legal_cost: totalLegalCost,
      max_delay_months:    maxDelayMonths,
      risk_summary:        { critical: criticalCount, high: highCount, medium: mediumCount },
      assets:              assetAnalysis,
      top_priority:        assetAnalysis.filter(a => !a.has_nominee).sort((a,b) => b.estimated_value - a.estimated_value)[0] || null,
      simulated:           true
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/contacts
exports.addContact = async (req, res) => {
  try {
    const { contact_name, relationship, email, phone, access_level, is_emergency_contact } = req.body;
    const [result] = await db.query(
      `INSERT INTO trusted_contacts (user_id, contact_name, relationship, email, phone, access_level, is_emergency_contact)
       VALUES (?,?,?,?,?,?,?)`,
      [req.user.id, contact_name, relationship || null, email || null, phone || null,
       access_level || 'view_summary', is_emergency_contact || 0]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// GET /api/legacy/contacts
exports.getContacts = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM trusted_contacts WHERE user_id=?', [req.user.id]);
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// DELETE /api/legacy/assets/:id
exports.deleteAsset = async (req, res) => {
  try {
    await db.query('DELETE FROM legacy_vault WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Asset removed.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/emergency-note
exports.saveEmergencyNote = async (req, res) => {
  try {
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS emergency_note TEXT DEFAULT NULL`).catch(() => {});
    await db.query('UPDATE users SET emergency_note=? WHERE id=?', [encrypt(req.body.note), req.user.id]);
    res.json({ message: 'Emergency note saved securely.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// GET /api/legacy/emergency-note
exports.getEmergencyNote = async (req, res) => {
  try {
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS emergency_note TEXT DEFAULT NULL`).catch(() => {});
    const [rows] = await db.query('SELECT emergency_note FROM users WHERE id=?', [req.user.id]);
    res.json({ note: decrypt(rows[0]?.emergency_note) || '' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/checkin
exports.checkIn = async (req, res) => {
  try {
    await db.query('UPDATE users SET last_checkin=NOW(), deadman_warned=0 WHERE id=?', [req.user.id]);
    res.json({ message: 'Check-in recorded. Your Legacy Vault is secure.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/deadman-settings
exports.updateDeadmanSettings = async (req, res) => {
  try {
    const { enabled, interval_days } = req.body;
    await db.query(
      'UPDATE users SET deadman_enabled=?, checkin_interval_days=?, last_checkin=NOW() WHERE id=?',
      [enabled ? 1 : 0, interval_days || 30, req.user.id]
    );
    res.json({ message: 'Dead-Man Switch settings updated.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// GET /api/legacy/deadman-settings
exports.getDeadmanSettings = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT deadman_enabled, checkin_interval_days, last_checkin, deadman_warned FROM users WHERE id=?',
      [req.user.id]
    );
    res.json(rows[0] || {});
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/request-access (PUBLIC - multipart/form-data)
exports.requestAccess = async (req, res) => {
  try {
    const { owner_email, requester_email, requester_name, relationship } = req.body;
    if (!owner_email || !requester_email || !requester_name) {
      return res.status(400).json({ error: 'owner_email, requester_email and requester_name are required.' });
    }
    const [owners] = await db.query('SELECT id, full_name, email FROM users WHERE email=?', [owner_email]);
    if (!owners.length) return res.status(404).json({ error: 'No FINLIFE account found for that email.' });
    const deathCertUrl = req.files && req.files.death_certificate && req.files.death_certificate[0]
      ? '/uploads/legacy/' + req.files.death_certificate[0].filename : null;
    const idProofUrl = req.files && req.files.id_proof && req.files.id_proof[0]
      ? '/uploads/legacy/' + req.files.id_proof[0].filename : null;
    if (!deathCertUrl || !idProofUrl) {
      return res.status(400).json({ error: 'Both death_certificate and id_proof documents are required.' });
    }
    const [result] = await db.query(
      `INSERT INTO legacy_access_requests
         (user_id, requester_email, requester_name, relationship, death_certificate_url, id_proof_url)
       VALUES (?,?,?,?,?,?)`,
      [owners[0].id, requester_email, requester_name, relationship, deathCertUrl, idProofUrl]
    );
    sendHeirAccessRequestNotification(
      owners[0].email, owners[0].full_name, requester_name, relationship
    ).catch(() => {});
    res.status(201).json({
      message: 'Request submitted. An admin will verify your documents before access is granted.',
      request_id: result.insertId
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// GET /api/legacy/requests
exports.getAccessRequests = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE user_id=? ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/requests/:id/approve
exports.approveRequest = async (req, res) => {
  try {
    const { status } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'status must be approved or rejected' });
    }
    const [rows] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND user_id=?',
      [req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });
    if (status === 'approved' && !rows[0].verified_by_admin) {
      return res.status(403).json({
        error: 'Admin must verify the documents before you can approve this request.'
      });
    }
    await db.query('UPDATE legacy_access_requests SET status=? WHERE id=?', [status, req.params.id]);
    if (status === 'approved') {
      const otp     = generateOtp();
      const expires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes per spec
      await db.query(
        'UPDATE legacy_access_requests SET otp_code=?, otp_expires_at=?, otp_verified=0 WHERE id=?',
        [otp, expires, req.params.id]
      );
      sendOtpToNominee(rows[0].requester_email, rows[0].requester_name, otp).catch(() => {});
      sendHeirRequestApprovedNotification(rows[0].requester_email, rows[0].requester_name, req.params.id).catch(() => {});
    }
    res.json({ message: 'Request ' + status + '.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/requests/:id/resend-otp
exports.resendOtp = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND user_id=? AND status="approved"',
      [req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Approved request not found.' });
    const otp     = generateOtp();
    const expires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes per spec
    await db.query(
      'UPDATE legacy_access_requests SET otp_code=?, otp_expires_at=?, otp_verified=0 WHERE id=?',
      [otp, expires, req.params.id]
    );
    sendOtpToNominee(rows[0].requester_email, rows[0].requester_name, otp).catch(() => {});
    res.json({ message: 'OTP resent to nominee.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// GET /api/legacy/admin/requests
exports.adminGetAllRequests = async (req, res) => {
  try {
    const [admin] = await db.query('SELECT is_admin FROM users WHERE id=?', [req.user.id]);
    if (!admin[0] || !admin[0].is_admin) return res.status(403).json({ error: 'Admin access required.' });
    const [rows] = await db.query(
      `SELECT r.*, u.full_name AS owner_name, u.email AS owner_email
       FROM legacy_access_requests r
       JOIN users u ON u.id = r.user_id
       ORDER BY r.created_at DESC`
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/admin/verify/:id
exports.adminVerifyRequest = async (req, res) => {
  try {
    const [admin] = await db.query('SELECT is_admin FROM users WHERE id=?', [req.user.id]);
    if (!admin[0] || !admin[0].is_admin) return res.status(403).json({ error: 'Admin access required.' });

    // Accept both { verified, notes } and { admin_notes } body shapes
    const verified = req.body.verified !== undefined ? req.body.verified : true;
    const notes    = req.body.admin_notes || req.body.notes || null;

    const [rows] = await db.query('SELECT * FROM legacy_access_requests WHERE id=?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });

    // Ensure verified_at column exists (safe ALTER — ignored if already present)
    await db.query(
      'ALTER TABLE legacy_access_requests ADD COLUMN IF NOT EXISTS verified_at DATETIME DEFAULT NULL'
    ).catch(() => {});

    if (verified) {
      // Generate OTP immediately on admin verification
      const otp     = generateOtp();
      const expires = new Date(Date.now() + 10 * 60 * 1000);

      await db.query(
        `UPDATE legacy_access_requests
         SET verified_by_admin = 1,
             admin_notes       = ?,
             verified_at       = NOW(),
             status            = 'approved',
             otp_code          = ?,
             otp_expires_at    = ?,
             otp_verified      = 0
         WHERE id = ?`,
        [notes, otp, expires, req.params.id]
      );

      // Send OTP to nominee
      sendOtpToNominee(rows[0].requester_email, rows[0].requester_name, otp).catch(() => {});
      sendHeirRequestApprovedNotification(rows[0].requester_email, rows[0].requester_name, req.params.id).catch(() => {});

      res.json({ message: 'Documents verified and request approved. OTP sent to nominee.' });
    } else {
      await db.query(
        `UPDATE legacy_access_requests
         SET status      = 'rejected',
             admin_notes = ?,
             verified_at = NOW()
         WHERE id = ?`,
        [notes || 'Documents rejected by admin.', req.params.id]
      );
      res.json({ message: 'Request rejected by admin.' });
    }
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// POST /api/legacy/verify-otp (PUBLIC)
exports.verifyOtp = async (req, res) => {
  try {
    const { request_id, otp } = req.body;
    if (!request_id || !otp) {
      return res.status(400).json({ error: 'request_id and otp are required.' });
    }

    const [rows] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved"',
      [request_id]
    );
    if (!rows.length) {
      return res.status(403).json({ error: 'Invalid or unapproved request. Make sure the request has been approved first.' });
    }

    const r = rows[0];

    // Already verified — allow through
    if (r.otp_verified) {
      return res.json({ verified: true, message: 'Already verified.' });
    }

    // Check expiry FIRST (before OTP match) — gives correct error message
    if (!r.otp_expires_at || new Date() > new Date(r.otp_expires_at)) {
      return res.status(400).json({
        error: 'OTP has expired. Contact the account owner to resend.',
        expired: true
      });
    }

    // Check OTP match
    if (!r.otp_code || r.otp_code !== String(otp).trim()) {
      return res.status(400).json({ error: 'Invalid OTP.' });
    }

    // Valid — mark verified
    await db.query(
      'UPDATE legacy_access_requests SET otp_verified=1 WHERE id=?',
      [request_id]
    );
    res.json({ verified: true, message: '✅ Identity Verified. You may now access the asset data.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
// GET /api/legacy/heir-assets/:requestId (PUBLIC)
exports.getHeirAssets = async (req, res) => {
  try {
    const [requests] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved"',
      [req.params.requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Invalid or unapproved request ID.' });
    if (!requests[0].otp_verified) {
      return res.status(403).json({
        error: 'Identity not verified. Please complete OTP verification first.',
        needs_otp: true
      });
    }
    const userId = requests[0].user_id;
    const [assets] = await db.query(
      'SELECT asset_name, asset_type, institution_name, account_reference, important_contacts FROM legacy_vault WHERE user_id=?',
      [userId]
    );
    const [users] = await db.query('SELECT emergency_note FROM users WHERE id=?', [userId]);
    const maskedAssets = assets.map(a => {
      const ref = decrypt(a.account_reference);
      return {
        asset_name:       a.asset_name,
        asset_type:       a.asset_type,
        institution_name: a.institution_name,
        reference:        ref ? '****' + ref.slice(-4) : '',
        instructions:     'Please contact ' + (a.important_contacts || 'the institution') +
                          ' with the original death certificate to claim this asset.'
      };
    });
    res.json({
      emergency_note: decrypt(users[0] && users[0].emergency_note) || 'No emergency note provided.',
      assets: maskedAssets
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ═══════════════════════════════════════════════════════════════════════════
// MODULE 4 — Proactive Institutional Notification System
// ═══════════════════════════════════════════════════════════════════════════

// ── Institution email directory (top Indian banks/AMCs/insurers) ──
const INSTITUTION_DIRECTORY = {
  // Banks
  'hdfc':          { email: 'claims@hdfcbank.com',        helpline: '1800-202-6161' },
  'sbi':           { email: 'customercare@sbi.co.in',     helpline: '1800-425-3800' },
  'icici':         { email: 'customer.care@icicibank.com',helpline: '1800-200-3344' },
  'axis':          { email: 'support@axisbank.com',       helpline: '1800-419-5959' },
  'kotak':         { email: 'customercare@kotak.com',     helpline: '1800-209-0000' },
  'pnb':           { email: 'ho.customercare@pnb.co.in',  helpline: '1800-180-2222' },
  'bob':           { email: 'headoffice@bankofbaroda.com',helpline: '1800-258-4455' },
  // Brokers / Demat
  'zerodha':       { email: 'support@zerodha.com',        helpline: '080-40402020'  },
  'groww':         { email: 'support@groww.in',           helpline: '1800-267-1234' },
  'upstox':        { email: 'support@upstox.com',         helpline: '022-61542300'  },
  'angel':         { email: 'support@angelbroking.com',   helpline: '1800-209-0000' },
  // Insurance
  'lic':           { email: 'bo@licindia.com',            helpline: '022-68276827'  },
  'hdfc life':     { email: 'service@hdfclife.com',       helpline: '1800-266-9777' },
  'icici prudential':{ email: 'lifeline@iciciprulife.com',helpline: '1860-266-7766' },
  'sbi life':      { email: 'info@sbilife.co.in',         helpline: '1800-267-9090' },
  // Mutual Funds
  'hdfc mf':       { email: 'claimsettlement@hdfcfund.com', helpline: '1800-3010-6767' },
  'sbi mf':        { email: 'investor@sbimf.com',           helpline: '1800-425-5425' },
  'icici mf':      { email: 'enquiry@icicipruamc.com',      helpline: '1800-222-999'  },
  'axis mf':       { email: 'investor@axismf.com',          helpline: '1800-221-322'  },
};

const getInstitutionInfo = (institutionName) => {
  if (!institutionName) return null;
  const lower = institutionName.toLowerCase();
  for (const [key, val] of Object.entries(INSTITUTION_DIRECTORY)) {
    if (lower.includes(key)) return { ...val, matched_key: key };
  }
  return null;
};

// ── Letter templates ──
const buildNoticeOfDeath = (asset, deceased, nominee, requestId) => `
NOTICE OF DEATH AND CLAIM INITIATION

Date: ${new Date().toLocaleDateString('en-IN', { day:'numeric', month:'long', year:'numeric' })}

To,
The Branch Manager / Claims Department
${asset.institution_name || 'Concerned Institution'}

Subject: Notice of Death of Account Holder — ${asset.asset_name}

Dear Sir/Madam,

I, ${nominee.requester_name}, ${nominee.relationship || 'nominee'} of the late ${deceased.full_name}, 
hereby inform you of the unfortunate demise of ${deceased.full_name} on [Date of Death].

The deceased held the following account/policy with your institution:
  Asset Name    : ${asset.asset_name}
  Asset Type    : ${asset.asset_type.replace(/_/g,' ').toUpperCase()}
  Institution   : ${asset.institution_name || 'N/A'}
  Reference No. : [As per your records]

I am the registered nominee/legal heir and wish to initiate the claim/transfer process.

I am attaching the following documents:
  1. Death Certificate (attested copy)
  2. My Identity Proof (Aadhaar/PAN)
  3. Nominee declaration / Succession Certificate (if applicable)

Kindly acknowledge receipt of this notice and guide me on the next steps.

Contact Details:
  Name    : ${nominee.requester_name}
  Email   : ${nominee.requester_email}
  Ref ID  : FINLIFE-${requestId}

Yours sincerely,
${nominee.requester_name}
(Nominee / Legal Heir)
`.trim();

const buildStopDebitRequest = (asset, deceased, nominee) => `
REQUEST TO STOP ALL DEBITS / AUTO-PAYMENTS

Date: ${new Date().toLocaleDateString('en-IN', { day:'numeric', month:'long', year:'numeric' })}

To,
The Branch Manager
${asset.institution_name || 'Concerned Institution'}

Subject: Request to Stop All Auto-Debits on Account of Late ${deceased.full_name}

Dear Sir/Madam,

This is to inform you that ${deceased.full_name}, holder of ${asset.asset_name} with your institution, 
has passed away.

I request you to IMMEDIATELY:
  1. Stop all standing instructions / auto-debits on the account
  2. Stop all EMI deductions linked to this account
  3. Stop all subscription charges
  4. Freeze the account pending claim settlement

This will prevent unauthorized deductions from the estate.

Submitted by: ${nominee.requester_name} (${nominee.relationship || 'Nominee'})
Email: ${nominee.requester_email}

Yours sincerely,
${nominee.requester_name}
`.trim();

const buildConsolidatedNotice = (assets, deceased, nominee, requestId) => `
CONSOLIDATED NOTICE OF DEATH — ALL INSTITUTIONS

Date: ${new Date().toLocaleDateString('en-IN', { day:'numeric', month:'long', year:'numeric' })}

This notice is being sent to all financial institutions where the late ${deceased.full_name} 
held accounts, policies, or investments.

DECEASED DETAILS:
  Full Name : ${deceased.full_name}
  Email     : ${deceased.email}

CLAIMANT DETAILS:
  Name         : ${nominee.requester_name}
  Relationship : ${nominee.relationship || 'Nominee/Legal Heir'}
  Email        : ${nominee.requester_email}
  Reference ID : FINLIFE-${requestId}

ASSETS TO BE CLAIMED:
${assets.map((a, i) => `  ${i+1}. ${a.asset_name} — ${a.institution_name || 'N/A'} (${a.asset_type.replace(/_/g,' ')})`).join('\n')}

I request each institution to:
  1. Acknowledge this notice
  2. Stop all auto-debits immediately
  3. Initiate the claim/transfer process
  4. Contact me at ${nominee.requester_email} with required documents list

Documents available: Death Certificate, Claimant ID Proof, Nominee Declaration

Yours sincerely,
${nominee.requester_name}
`.trim();

// ── POST /api/legacy/heir-assets/:requestId/notifications/generate ────────────
exports.generateNotifications = async (req, res) => {
  try {
    const [requests] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [req.params.requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Verified approved request required.' });

    const nominee  = requests[0];
    const userId   = nominee.user_id;

    const [assets]  = await db.query('SELECT * FROM legacy_vault WHERE user_id=?', [userId]);
    const [userRows]= await db.query('SELECT full_name, email FROM users WHERE id=?', [userId]);
    const deceased  = userRows[0];

    if (!assets.length) return res.json({ notifications: [], message: 'No assets found.' });

    // Create table if not exists
    await db.query(`CREATE TABLE IF NOT EXISTS legacy_notifications (
      id                INT AUTO_INCREMENT PRIMARY KEY,
      request_id        INT NOT NULL,
      asset_id          INT,
      institution_name  VARCHAR(150),
      institution_email VARCHAR(150),
      institution_phone VARCHAR(50),
      notification_type ENUM('notice_of_death','stop_debit','consolidated') NOT NULL,
      letter_content    LONGTEXT,
      status            ENUM('draft','sent','responded','escalated') DEFAULT 'draft',
      sent_at           DATETIME DEFAULT NULL,
      response_deadline DATETIME DEFAULT NULL,
      created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (request_id) REFERENCES legacy_access_requests(id) ON DELETE CASCADE
    )`);

    // Clear old drafts for this request
    await db.query('DELETE FROM legacy_notifications WHERE request_id=? AND status="draft"', [req.params.requestId]);

    const notifications = [];

    // Per-asset: Notice of Death + Stop Debit
    for (const asset of assets) {
      const info = getInstitutionInfo(asset.institution_name);
      const deadline = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

      // Notice of Death
      const nodLetter = buildNoticeOfDeath(asset, deceased, nominee, req.params.requestId);
      const [r1] = await db.query(
        `INSERT INTO legacy_notifications (request_id, asset_id, institution_name, institution_email, institution_phone, notification_type, letter_content, response_deadline)
         VALUES (?,?,?,?,?,?,?,?)`,
        [req.params.requestId, asset.id, asset.institution_name, info?.email || null, info?.helpline || null, 'notice_of_death', nodLetter, deadline]
      );
      notifications.push({ id: r1.insertId, type: 'notice_of_death', asset: asset.asset_name, institution: asset.institution_name, institution_email: info?.email, helpline: info?.helpline });

      // Stop Debit (only for bank accounts and subscriptions)
      if (['bank_account','demat','locker'].includes(asset.asset_type)) {
        const sdLetter = buildStopDebitRequest(asset, deceased, nominee);
        const [r2] = await db.query(
          `INSERT INTO legacy_notifications (request_id, asset_id, institution_name, institution_email, institution_phone, notification_type, letter_content, response_deadline)
           VALUES (?,?,?,?,?,?,?,?)`,
          [req.params.requestId, asset.id, asset.institution_name, info?.email || null, info?.helpline || null, 'stop_debit', sdLetter, deadline]
        );
        notifications.push({ id: r2.insertId, type: 'stop_debit', asset: asset.asset_name, institution: asset.institution_name });
      }
    }

    // One consolidated notice covering all institutions
    const consolidatedLetter = buildConsolidatedNotice(assets, deceased, nominee, req.params.requestId);
    const [r3] = await db.query(
      `INSERT INTO legacy_notifications (request_id, asset_id, institution_name, institution_email, notification_type, letter_content, response_deadline)
       VALUES (?,NULL,'ALL INSTITUTIONS',NULL,'consolidated',?,?)`,
      [req.params.requestId, consolidatedLetter, new Date(Date.now() + 30*24*60*60*1000)]
    );
    notifications.push({ id: r3.insertId, type: 'consolidated', institution: 'ALL INSTITUTIONS' });

    res.json({ notifications, total: notifications.length, message: `${notifications.length} notification letters generated.` });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/legacy/heir-assets/:requestId/notifications ─────────────────────
exports.getNotifications = async (req, res) => {
  try {
    const [requests] = await db.query(
      'SELECT id FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [req.params.requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Verified approved request required.' });

    await db.query(`CREATE TABLE IF NOT EXISTS legacy_notifications (
      id INT AUTO_INCREMENT PRIMARY KEY, request_id INT NOT NULL,
      asset_id INT, institution_name VARCHAR(150), institution_email VARCHAR(150),
      institution_phone VARCHAR(50), notification_type ENUM('notice_of_death','stop_debit','consolidated') NOT NULL,
      letter_content LONGTEXT, status ENUM('draft','sent','responded','escalated') DEFAULT 'draft',
      sent_at DATETIME DEFAULT NULL, response_deadline DATETIME DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);

    const [rows] = await db.query(
      'SELECT * FROM legacy_notifications WHERE request_id=? ORDER BY notification_type, created_at',
      [req.params.requestId]
    );

    // Flag overdue (sent > 30 days ago, no response)
    const enriched = rows.map(n => ({
      ...n,
      is_overdue: n.status === 'sent' && n.response_deadline && new Date() > new Date(n.response_deadline),
      days_until_deadline: n.response_deadline
        ? Math.ceil((new Date(n.response_deadline) - Date.now()) / 86400000)
        : null
    }));

    res.json({ notifications: enriched, total: enriched.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/legacy/heir-assets/:requestId/notifications/:id/mark-sent ───────
exports.markNotificationSent = async (req, res) => {
  try {
    await db.query(
      'UPDATE legacy_notifications SET status="sent", sent_at=NOW() WHERE id=? AND request_id=?',
      [req.params.id, req.params.requestId]
    );
    res.json({ message: 'Marked as sent.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/legacy/heir-assets/:requestId/notifications/:id/letter ───────────
exports.getNotificationLetter = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM legacy_notifications WHERE id=? AND request_id=?',
      [req.params.id, req.params.requestId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ letter: rows[0].letter_content, type: rows[0].notification_type, institution: rows[0].institution_name });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ═══════════════════════════════════════════════════════════════════════════
// MODULE 3 — Digital Succession Dossier (Legal Templates)
// ═══════════════════════════════════════════════════════════════════════════
const { generateTemplatePDF, getTemplateList } = require('../services/legalTemplateService');

// ── GET /api/legacy/legal-templates — list all available templates ────────────
exports.getLegalTemplates = (req, res) => {
  res.json({ templates: getTemplateList() });
};

// ── GET /api/legacy/heir-assets/:requestId/legal-docs/:templateKey ────────────
// Generates and streams a PDF for the given template + asset
exports.generateLegalDoc = async (req, res) => {
  try {
    const { requestId, templateKey } = req.params;
    const { asset_id } = req.query;

    // Verify request is approved + OTP verified
    const [requests] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Verified approved request required.' });

    const nominee = requests[0];
    const userId  = nominee.user_id;

    // Get deceased user info
    const [userRows] = await db.query('SELECT full_name, email FROM users WHERE id=?', [userId]);
    const deceased = userRows[0];

    // Get asset (specific or first matching)
    let assetQuery = 'SELECT * FROM legacy_vault WHERE user_id=?';
    const assetParams = [userId];
    if (asset_id) { assetQuery += ' AND id=?'; assetParams.push(asset_id); }
    assetQuery += ' LIMIT 1';

    const [assets] = await db.query(assetQuery, assetParams);
    const asset = assets[0] || {};

    // Build template data
    const data = {
      deceased_name:        deceased?.full_name || 'Deceased',
      nominee_name:         nominee.requester_name,
      nominee_relationship: nominee.relationship || '',
      nominee_email:        nominee.requester_email,
      asset_name:           asset.asset_name || 'Asset',
      asset_type:           asset.asset_type || 'other',
      institution_name:     asset.institution_name || '',
      account_ref:          asset.account_reference ? '****' + String(asset.account_reference).slice(-4) : '',
      estimated_value:      asset.estimated_value || 0,
      will_exists:          false,
      reference_id:         `${requestId}-${asset_id || 'ALL'}`,
    };

    const pdfBuffer = await generateTemplatePDF(templateKey, data);

    const filename = `${templateKey}_${deceased?.full_name?.replace(/\s+/g,'_') || 'document'}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(pdfBuffer);

  } catch (err) {
    if (err.message.includes('not found')) return res.status(404).json({ error: err.message });
    res.status(500).json({ error: err.message });
  }
};

// ── GET /api/legacy/heir-assets/:requestId/legal-docs — list all docs for all assets
exports.getLegalDocsForRequest = async (req, res) => {
  try {
    const [requests] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [req.params.requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Verified approved request required.' });

    const userId = requests[0].user_id;
    const [assets] = await db.query('SELECT id, asset_name, asset_type, institution_name, nominee_name, estimated_value FROM legacy_vault WHERE user_id=?', [userId]);

    // Map asset type → relevant templates
    const ASSET_TEMPLATES = {
      bank_account:  ['bank_claim', 'indemnity_bond', 'affidavit_heirship'],
      mutual_fund:   ['mf_transmission', 'affidavit_heirship'],
      insurance:     ['insurance_claim', 'affidavit_heirship'],
      demat:         ['demat_transmission', 'indemnity_bond', 'affidavit_heirship'],
      property:      ['affidavit_heirship'],
      locker:        ['bank_claim', 'indemnity_bond'],
      vehicle:       ['affidavit_heirship'],
      other:         ['affidavit_heirship', 'indemnity_bond'],
    };

    const allTemplates = getTemplateList();
    const templateMap  = Object.fromEntries(allTemplates.map(t => [t.key, t]));

    const result = assets.map(a => {
      const relevantKeys = ASSET_TEMPLATES[a.asset_type] || ASSET_TEMPLATES.other;
      return {
        asset_id:         a.id,
        asset_name:       a.asset_name,
        asset_type:       a.asset_type,
        institution_name: a.institution_name,
        has_nominee:      !!a.nominee_name,
        documents:        relevantKeys.map(key => ({
          key,
          ...templateMap[key],
          download_url: `/api/legacy/heir-assets/${req.params.requestId}/legal-docs/${key}?asset_id=${a.id}`
        }))
      };
    });

    res.json({ assets: result, total_documents: result.reduce((s, a) => s + a.documents.length, 0) });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ═══════════════════════════════════════════════════════════════════════════
// MODULE 1 — One-Click Claim Readiness Kit (PDF Generator)
// ═══════════════════════════════════════════════════════════════════════════
const { generateClaimKit } = require('../services/claimKitService');

// ── GET /api/legacy/heir-assets/:requestId/claim-kit ─────────────────────────
exports.generateClaimKitPDF = async (req, res) => {
  try {
    // Verify request is approved + OTP verified
    const [requests] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [req.params.requestId]
    );
    if (!requests.length) {
      return res.status(403).json({ error: 'Verified approved request required. Complete OTP verification first.' });
    }

    const nominee = requests[0];
    const userId  = nominee.user_id;

    // Get deceased user info
    const [userRows] = await db.query(
      'SELECT full_name, email FROM users WHERE id=?', [userId]
    );
    if (!userRows.length) return res.status(404).json({ error: 'User not found.' });
    const deceased = userRows[0];

    // Get all assets
    const [assets] = await db.query(
      'SELECT * FROM legacy_vault WHERE user_id=? ORDER BY asset_type',
      [userId]
    );

    // Decrypt sensitive fields
    const decryptedAssets = assets.map(a => ({
      ...a,
      account_reference: decrypt(a.account_reference),
      location_notes:    decrypt(a.location_notes),
      notes:             decrypt(a.notes),
    }));

    // Get emergency note
    const [noteRows] = await db.query(
      'SELECT emergency_note FROM users WHERE id=?', [userId]
    );
    const emergencyNote = decrypt(noteRows[0]?.emergency_note) || '';

    // Generate PDF
    const pdfBuffer = await generateClaimKit({
      deceased,
      nominee,
      assets:        decryptedAssets,
      emergencyNote,
      requestId:     req.params.requestId,
    });

    const filename = `ClaimKit_${deceased.full_name.replace(/\s+/g,'_')}_FINLIFE${req.params.requestId}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(pdfBuffer);

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// FEATURE 1 — Claim Progress Tracker
// ═══════════════════════════════════════════════════════════════════════════

const ensureClaimProgressTable = async () => {
  await db.query(`CREATE TABLE IF NOT EXISTS legacy_claim_progress (
    id              INT AUTO_INCREMENT PRIMARY KEY,
    request_id      INT NOT NULL,
    asset_id        INT,
    asset_name      VARCHAR(150),
    institution_name VARCHAR(150),
    estimated_value DECIMAL(15,2) DEFAULT 0,
    milestone       VARCHAR(100) NOT NULL,
    notes           TEXT,
    reference_number VARCHAR(100),
    receipt_url     VARCHAR(500),
    completed       TINYINT(1) DEFAULT 0,
    completed_at    DATETIME DEFAULT NULL,
    settled_amount  DECIMAL(15,2) DEFAULT NULL,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`).catch(() => {});
};

// ── GET /api/legacy/heir-assets/:requestId/claim-progress ────────────────────
exports.getClaimProgress = async (req, res) => {
  try {
    const [requests] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [req.params.requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Verified approved request required.' });

    await ensureClaimProgressTable();

    const userId = requests[0].user_id;
    const [assets] = await db.query(
      'SELECT id, asset_name, asset_type, institution_name, estimated_value, nominee_name FROM legacy_vault WHERE user_id=?',
      [userId]
    );

    // Default milestones per asset if none exist yet
    const DEFAULT_MILESTONES = [
      'Documents collected',
      'Documents submitted to institution',
      'Acknowledgement received',
      'Institution processing',
      'Amount credited / Asset transferred',
    ];

    const result = [];
    for (const asset of assets) {
      const [milestones] = await db.query(
        'SELECT * FROM legacy_claim_progress WHERE request_id=? AND asset_id=? ORDER BY id ASC',
        [req.params.requestId, asset.id]
      );

      // If no milestones exist yet, return defaults as uncompleted
      const trackingData = milestones.length > 0
        ? milestones
        : DEFAULT_MILESTONES.map((m, i) => ({
            id: null, request_id: req.params.requestId, asset_id: asset.id,
            milestone: m, notes: null, reference_number: null,
            completed: 0, completed_at: null, settled_amount: null,
            is_default: true, order: i
          }));

      const completedCount = trackingData.filter(m => m.completed).length;
      const totalCount     = trackingData.length;
      const pct            = Math.round((completedCount / totalCount) * 100);
      const isSettled      = completedCount === totalCount;

      // Days elapsed since request was approved
      const daysElapsed = Math.floor(
        (Date.now() - new Date(requests[0].created_at).getTime()) / 86400000
      );

      result.push({
        asset_id:         asset.id,
        asset_name:       asset.asset_name,
        asset_type:       asset.asset_type,
        institution_name: asset.institution_name,
        estimated_value:  parseFloat(asset.estimated_value || 0),
        has_nominee:      !!asset.nominee_name,
        milestones:       trackingData,
        progress_pct:     pct,
        completed_steps:  completedCount,
        total_steps:      totalCount,
        is_settled:       isSettled,
        days_elapsed:     daysElapsed,
        is_overdue:       daysElapsed > 30 && !isSettled,
      });
    }

    res.json({ assets: result, request_id: req.params.requestId });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/legacy/heir-assets/:requestId/claim-progress ───────────────────
exports.addClaimMilestone = async (req, res) => {
  try {
    const [requests] = await db.query(
      'SELECT id FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [req.params.requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Verified approved request required.' });

    await ensureClaimProgressTable();

    const { asset_id, asset_name, institution_name, estimated_value, milestone, notes, reference_number, completed } = req.body;
    if (!milestone) return res.status(400).json({ error: 'milestone is required.' });

    const [result] = await db.query(
      `INSERT INTO legacy_claim_progress
         (request_id, asset_id, asset_name, institution_name, estimated_value, milestone, notes, reference_number, completed, completed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [req.params.requestId, asset_id || null, asset_name || null, institution_name || null,
       estimated_value || 0, milestone, notes || null, reference_number || null,
       completed ? 1 : 0, completed ? new Date() : null]
    );
    res.status(201).json({ id: result.insertId, message: 'Milestone added.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── PUT /api/legacy/heir-assets/:requestId/claim-progress/:id ────────────────
exports.updateClaimMilestone = async (req, res) => {
  try {
    await ensureClaimProgressTable();
    const { completed, notes, reference_number, settled_amount } = req.body;
    await db.query(
      `UPDATE legacy_claim_progress
       SET completed=?, completed_at=?, notes=?, reference_number=?, settled_amount=?
       WHERE id=? AND request_id=?`,
      [completed ? 1 : 0, completed ? new Date() : null,
       notes || null, reference_number || null,
       settled_amount || null, req.params.id, req.params.requestId]
    );
    res.json({ message: 'Milestone updated.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/legacy/heir-assets/:requestId/claim-progress/init ──────────────
// Initialize default milestones for all assets at once
exports.initClaimProgress = async (req, res) => {
  try {
    const [requests] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [req.params.requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Verified approved request required.' });

    await ensureClaimProgressTable();
    const userId = requests[0].user_id;
    const [assets] = await db.query('SELECT * FROM legacy_vault WHERE user_id=?', [userId]);

    const DEFAULT_MILESTONES = [
      'Documents collected',
      'Documents submitted to institution',
      'Acknowledgement received',
      'Institution processing',
      'Amount credited / Asset transferred',
    ];

    let created = 0;
    for (const asset of assets) {
      const [existing] = await db.query(
        'SELECT id FROM legacy_claim_progress WHERE request_id=? AND asset_id=?',
        [req.params.requestId, asset.id]
      );
      if (existing.length) continue; // already initialized

      for (const m of DEFAULT_MILESTONES) {
        await db.query(
          `INSERT INTO legacy_claim_progress (request_id, asset_id, asset_name, institution_name, estimated_value, milestone)
           VALUES (?,?,?,?,?,?)`,
          [req.params.requestId, asset.id, asset.asset_name, asset.institution_name, asset.estimated_value || 0, m]
        );
        created++;
      }
    }
    res.json({ message: `Initialized ${created} milestones for ${assets.length} assets.` });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ═══════════════════════════════════════════════════════════════════════════
// FEATURE 2 — Encrypted Video/Audio Will
// ═══════════════════════════════════════════════════════════════════════════

// ── POST /api/legacy/video-will  (authenticated user saves their will) ────────
exports.saveVideoWill = async (req, res) => {
  try {
    const { video_data, media_type, duration_seconds, title } = req.body;
    if (!video_data) return res.status(400).json({ error: 'video_data (base64) is required.' });

    // 50MB limit (base64 is ~33% larger than binary)
    if (video_data.length > 70 * 1024 * 1024)
      return res.status(400).json({ error: 'File too large. Maximum 50MB.' });

    // Ensure column exists
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will        LONGTEXT    DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_type   VARCHAR(50) DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_title  VARCHAR(200) DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_duration INT DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_saved_at DATETIME DEFAULT NULL`).catch(() => {});

    // Encrypt the video data
    const encryptedData = encrypt(video_data);

    await db.query(
      `UPDATE users SET
         video_will          = ?,
         video_will_type     = ?,
         video_will_title    = ?,
         video_will_duration = ?,
         video_will_saved_at = NOW()
       WHERE id = ?`,
      [encryptedData, media_type || 'video/webm', title || 'Personal Message', duration_seconds || null, req.user.id]
    );

    res.json({ message: '🔐 Your personal message has been encrypted and saved securely.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/legacy/video-will  (authenticated user checks if they have one) ──
exports.getVideoWillStatus = async (req, res) => {
  try {
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will LONGTEXT DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_saved_at DATETIME DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_duration INT DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_title VARCHAR(200) DEFAULT NULL`).catch(() => {});

    const [rows] = await db.query(
      'SELECT video_will_title, video_will_duration, video_will_saved_at FROM users WHERE id=?',
      [req.user.id]
    );
    const u = rows[0];
    res.json({
      has_video_will:   !!u?.video_will_saved_at,
      title:            u?.video_will_title || null,
      duration_seconds: u?.video_will_duration || null,
      saved_at:         u?.video_will_saved_at || null,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── DELETE /api/legacy/video-will  (user deletes their will) ─────────────────
exports.deleteVideoWill = async (req, res) => {
  try {
    await db.query(
      'UPDATE users SET video_will=NULL, video_will_type=NULL, video_will_title=NULL, video_will_duration=NULL, video_will_saved_at=NULL WHERE id=?',
      [req.user.id]
    );
    res.json({ message: 'Personal message deleted.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/legacy/heir-assets/:requestId/video-will  (nominee views after OTP)
exports.getVideoWillForHeir = async (req, res) => {
  try {
    const [requests] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=? AND status="approved" AND otp_verified=1',
      [req.params.requestId]
    );
    if (!requests.length) return res.status(403).json({ error: 'Verified approved request required.' });

    const userId = requests[0].user_id;
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will LONGTEXT DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_type VARCHAR(50) DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_title VARCHAR(200) DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_duration INT DEFAULT NULL`).catch(() => {});
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS video_will_saved_at DATETIME DEFAULT NULL`).catch(() => {});

    const [rows] = await db.query(
      'SELECT video_will, video_will_type, video_will_title, video_will_duration, video_will_saved_at FROM users WHERE id=?',
      [userId]
    );
    const u = rows[0];
    if (!u?.video_will) return res.json({ has_video_will: false });

    const decryptedData = decrypt(u.video_will);
    res.json({
      has_video_will:   true,
      title:            u.video_will_title || 'Personal Message',
      duration_seconds: u.video_will_duration,
      saved_at:         u.video_will_saved_at,
      media_type:       u.video_will_type || 'video/webm',
      video_data:       decryptedData, // base64 data URL
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
