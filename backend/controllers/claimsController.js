'use strict';
/**
 * FINLIFE — Claims Controller
 *
 * POST /api/claims/create          — start a claim
 * GET  /api/claims                 — list user's claims
 * GET  /api/claims/:id             — claim detail + documents + logs
 * POST /api/claims/:id/upload-doc  — upload a document
 * GET  /api/claims/:id/status      — current status + timeline
 * POST /api/claims/:id/submit      — submit draft claim
 * POST /api/claims/:id/withdraw    — withdraw a claim
 */

const db     = require('../config/db');
const multer = require('multer');
const path   = require('path');
const fs     = require('fs');
const { getRequiredDocs } = require('../services/insurerApiService');

// ─── Multer config for claim documents ───────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '../public/uploads/claims');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname.replace(/\s+/g, '_')}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.jpg', '.jpeg', '.png'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  },
});
exports.upload = upload;

// ─── Ensure tables ────────────────────────────────────────────────────────────
let _tablesReady = false;
const ensureTables = async () => {
  if (_tablesReady) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS claims (
      id                INT AUTO_INCREMENT PRIMARY KEY,
      user_id           INT NOT NULL,
      policy_id         INT NOT NULL,
      claim_type        ENUM('health','life','vehicle','home','travel','other') NOT NULL,
      claim_reason      VARCHAR(300) NOT NULL,
      incident_date     DATE NOT NULL,
      claim_amount      DECIMAL(15,2) DEFAULT NULL,
      approved_amount   DECIMAL(15,2) DEFAULT NULL,
      status            ENUM('draft','submitted','under_review','approved','rejected','settled','withdrawn') NOT NULL DEFAULT 'draft',
      rejection_reason  TEXT DEFAULT NULL,
      insurer_claim_ref VARCHAR(100) DEFAULT NULL,
      hospital_name     VARCHAR(200) DEFAULT NULL,
      hospital_address  TEXT DEFAULT NULL,
      treating_doctor   VARCHAR(150) DEFAULT NULL,
      notes             TEXT DEFAULT NULL,
      submitted_at      TIMESTAMP NULL DEFAULT NULL,
      settled_at        TIMESTAMP NULL DEFAULT NULL,
      created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_claim_user   (user_id),
      INDEX idx_claim_policy (policy_id),
      INDEX idx_claim_status (status),
      FOREIGN KEY (user_id)   REFERENCES users(id)              ON DELETE CASCADE,
      FOREIGN KEY (policy_id) REFERENCES insurance_policies(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS claim_documents (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      claim_id    INT NOT NULL,
      user_id     INT NOT NULL,
      doc_type    VARCHAR(100) NOT NULL,
      doc_label   VARCHAR(200) NOT NULL,
      file_path   VARCHAR(500) DEFAULT NULL,
      file_name   VARCHAR(255) DEFAULT NULL,
      file_size   INT          DEFAULT NULL,
      mime_type   VARCHAR(100) DEFAULT NULL,
      is_required TINYINT(1)   NOT NULL DEFAULT 1,
      is_uploaded TINYINT(1)   NOT NULL DEFAULT 0,
      verified    TINYINT(1)   NOT NULL DEFAULT 0,
      uploaded_at TIMESTAMP NULL DEFAULT NULL,
      created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cd_claim (claim_id),
      FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id)  REFERENCES users(id)  ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS claim_status_logs (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      claim_id   INT NOT NULL,
      user_id    INT NOT NULL,
      old_status VARCHAR(50) DEFAULT NULL,
      new_status VARCHAR(50) NOT NULL,
      changed_by ENUM('user','system','insurer','admin') NOT NULL DEFAULT 'system',
      note       TEXT DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_csl_claim (claim_id),
      FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  _tablesReady = true;
};

// ─── Status log helper ────────────────────────────────────────────────────────
const logStatus = async (claimId, userId, oldStatus, newStatus, changedBy = 'system', note = null) => {
  await db.query(
    `INSERT INTO claim_status_logs (claim_id, user_id, old_status, new_status, changed_by, note)
     VALUES (?,?,?,?,?,?)`,
    [claimId, userId, oldStatus, newStatus, changedBy, note]
  );
};

// ─── POST /api/claims/create ──────────────────────────────────────────────────
exports.createClaim = async (req, res) => {
  try {
    await ensureTables();
    const {
      policy_id, claim_type, claim_reason, incident_date,
      claim_amount, hospital_name, hospital_address, treating_doctor, notes,
    } = req.body;

    if (!policy_id || !claim_type || !claim_reason || !incident_date)
      return res.status(400).json({ error: 'policy_id, claim_type, claim_reason, incident_date required.' });

    // Verify policy belongs to user
    const [policies] = await db.query(
      'SELECT * FROM insurance_policies WHERE id=? AND user_id=? AND is_active=1',
      [policy_id, req.user.id]
    );
    if (!policies.length)
      return res.status(404).json({ error: 'Policy not found or not active.' });

    const policy = policies[0];

    // Create claim
    const [result] = await db.query(
      `INSERT INTO claims
         (user_id, policy_id, claim_type, claim_reason, incident_date,
          claim_amount, hospital_name, hospital_address, treating_doctor, notes, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,'draft')`,
      [req.user.id, policy_id, claim_type, claim_reason, incident_date,
       claim_amount || null, hospital_name || null, hospital_address || null,
       treating_doctor || null, notes || null]
    );
    const claimId = result.insertId;

    // Log status
    await logStatus(claimId, req.user.id, null, 'draft', 'user', 'Claim created');

    // Create required document slots
    const requiredDocs = getRequiredDocs(claim_type);
    if (requiredDocs.length > 0) {
      const docRows = requiredDocs.map(d => [
        claimId, req.user.id, d.doc_type, d.doc_label, d.is_required ? 1 : 0
      ]);
      await db.query(
        `INSERT INTO claim_documents (claim_id, user_id, doc_type, doc_label, is_required)
         VALUES ?`,
        [docRows]
      );
    }

    // In-app notification
    await db.query(
      `INSERT INTO notifications (user_id, title, message, type, priority, action_url)
       VALUES (?,?,?,?,?,?)`,
      [req.user.id,
       'Claim Created',
       `Your ${claim_type} claim for ${policy.policy_name} has been created. Upload required documents to proceed.`,
       'insurance_alert', 'medium', '/pages/insurance.html']
    ).catch(() => {});

    res.status(201).json({
      claim_id:       claimId,
      status:         'draft',
      policy_name:    policy.policy_name,
      claim_type,
      required_docs:  requiredDocs,
      message:        'Claim created. Upload all required documents before submitting.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/claims ──────────────────────────────────────────────────────────
exports.getClaims = async (req, res) => {
  try {
    await ensureTables();
    const { status } = req.query;

    let query = `
      SELECT c.*, p.policy_name, p.insurance_type, p.provider_name,
             COUNT(cd.id) AS total_docs,
             SUM(cd.is_uploaded) AS uploaded_docs,
             SUM(cd.is_required AND NOT cd.is_uploaded) AS missing_required
      FROM claims c
      JOIN insurance_policies p ON p.id = c.policy_id
      LEFT JOIN claim_documents cd ON cd.claim_id = c.id
      WHERE c.user_id = ?`;
    const params = [req.user.id];

    if (status) { query += ' AND c.status = ?'; params.push(status); }
    query += ' GROUP BY c.id ORDER BY c.created_at DESC';

    const [rows] = await db.query(query, params);

    res.json({
      claims: rows.map(r => ({
        ...r,
        claim_amount:    r.claim_amount    ? parseFloat(r.claim_amount)    : null,
        approved_amount: r.approved_amount ? parseFloat(r.approved_amount) : null,
        total_docs:      parseInt(r.total_docs || 0),
        uploaded_docs:   parseInt(r.uploaded_docs || 0),
        missing_required: parseInt(r.missing_required || 0),
        is_complete:     parseInt(r.missing_required || 0) === 0,
      })),
      total: rows.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/claims/:id ──────────────────────────────────────────────────────
exports.getClaimDetail = async (req, res) => {
  try {
    await ensureTables();
    const claimId = parseInt(req.params.id);

    const [claims] = await db.query(
      `SELECT c.*, p.policy_name, p.insurance_type, p.provider_name, p.sum_assured
       FROM claims c
       JOIN insurance_policies p ON p.id = c.policy_id
       WHERE c.id=? AND c.user_id=?`,
      [claimId, req.user.id]
    );
    if (!claims.length) return res.status(404).json({ error: 'Claim not found.' });

    const [docs] = await db.query(
      'SELECT * FROM claim_documents WHERE claim_id=? ORDER BY is_required DESC, doc_type ASC',
      [claimId]
    );

    const [logs] = await db.query(
      'SELECT * FROM claim_status_logs WHERE claim_id=? ORDER BY created_at ASC',
      [claimId]
    );

    const missingRequired = docs.filter(d => d.is_required && !d.is_uploaded).length;

    res.json({
      claim:         { ...claims[0], claim_amount: claims[0].claim_amount ? parseFloat(claims[0].claim_amount) : null },
      documents:     docs,
      status_logs:   logs,
      is_complete:   missingRequired === 0,
      missing_count: missingRequired,
      can_submit:    claims[0].status === 'draft' && missingRequired === 0,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/claims/:id/upload-doc ─────────────────────────────────────────
exports.uploadDocument = async (req, res) => {
  try {
    await ensureTables();
    const claimId = parseInt(req.params.id);
    const { doc_type } = req.body;

    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
    if (!doc_type)  return res.status(400).json({ error: 'doc_type required.' });

    // Verify claim belongs to user
    const [claims] = await db.query(
      'SELECT * FROM claims WHERE id=? AND user_id=?',
      [claimId, req.user.id]
    );
    if (!claims.length) return res.status(404).json({ error: 'Claim not found.' });
    if (!['draft', 'under_review'].includes(claims[0].status))
      return res.status(400).json({ error: 'Cannot upload documents for a ' + claims[0].status + ' claim.' });

    const filePath = '/uploads/claims/' + req.file.filename;

    // Update or insert document record
    const [existing] = await db.query(
      'SELECT id FROM claim_documents WHERE claim_id=? AND doc_type=?',
      [claimId, doc_type]
    );

    if (existing.length) {
      await db.query(
        `UPDATE claim_documents SET
           file_path=?, file_name=?, file_size=?, mime_type=?,
           is_uploaded=1, uploaded_at=NOW()
         WHERE id=?`,
        [filePath, req.file.originalname, req.file.size, req.file.mimetype, existing[0].id]
      );
    } else {
      await db.query(
        `INSERT INTO claim_documents
           (claim_id, user_id, doc_type, doc_label, file_path, file_name,
            file_size, mime_type, is_uploaded, is_required, uploaded_at)
         VALUES (?,?,?,?,?,?,?,?,1,0,NOW())`,
        [claimId, req.user.id, doc_type, doc_type.replace(/_/g, ' '),
         filePath, req.file.originalname, req.file.size, req.file.mimetype]
      );
    }

    // Check if all required docs are now uploaded
    const [remaining] = await db.query(
      'SELECT COUNT(*) AS cnt FROM claim_documents WHERE claim_id=? AND is_required=1 AND is_uploaded=0',
      [claimId]
    );
    const missingCount = parseInt(remaining[0]?.cnt || 0);

    res.json({
      message:       'Document uploaded successfully.',
      doc_type,
      file_path:     filePath,
      missing_required: missingCount,
      ready_to_submit:  missingCount === 0 && claims[0].status === 'draft',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/claims/:id/status ───────────────────────────────────────────────
exports.getClaimStatus = async (req, res) => {
  try {
    await ensureTables();
    const claimId = parseInt(req.params.id);

    const [claims] = await db.query(
      `SELECT c.status, c.insurer_claim_ref, c.claim_amount, c.approved_amount,
              c.rejection_reason, c.submitted_at, c.settled_at, c.updated_at,
              p.policy_name, p.provider_name
       FROM claims c
       JOIN insurance_policies p ON p.id = c.policy_id
       WHERE c.id=? AND c.user_id=?`,
      [claimId, req.user.id]
    );
    if (!claims.length) return res.status(404).json({ error: 'Claim not found.' });

    const [logs] = await db.query(
      'SELECT new_status, changed_by, note, created_at FROM claim_status_logs WHERE claim_id=? ORDER BY created_at ASC',
      [claimId]
    );

    const STATUS_MESSAGES = {
      draft:        'Claim is being prepared. Upload all required documents.',
      submitted:    'Claim submitted to insurer. Awaiting acknowledgement.',
      under_review: 'Insurer is reviewing your claim. This typically takes 7-15 working days.',
      approved:     'Claim approved! Settlement will be processed within 3-5 working days.',
      rejected:     'Claim rejected. See rejection reason for details.',
      settled:      'Claim settled. Amount credited to your registered bank account.',
      withdrawn:    'Claim withdrawn by you.',
    };

    const c = claims[0];
    res.json({
      claim_id:        claimId,
      status:          c.status,
      status_message:  STATUS_MESSAGES[c.status] || c.status,
      policy_name:     c.policy_name,
      provider_name:   c.provider_name,
      insurer_ref:     c.insurer_claim_ref,
      claim_amount:    c.claim_amount    ? parseFloat(c.claim_amount)    : null,
      approved_amount: c.approved_amount ? parseFloat(c.approved_amount) : null,
      rejection_reason: c.rejection_reason,
      submitted_at:    c.submitted_at,
      settled_at:      c.settled_at,
      last_updated:    c.updated_at,
      timeline:        logs,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/claims/:id/submit ──────────────────────────────────────────────
exports.submitClaim = async (req, res) => {
  try {
    await ensureTables();
    const claimId = parseInt(req.params.id);

    const [claims] = await db.query(
      'SELECT * FROM claims WHERE id=? AND user_id=?',
      [claimId, req.user.id]
    );
    if (!claims.length) return res.status(404).json({ error: 'Claim not found.' });
    if (claims[0].status !== 'draft')
      return res.status(400).json({ error: 'Only draft claims can be submitted.' });

    // Validate all required docs are uploaded
    const [missing] = await db.query(
      `SELECT doc_label FROM claim_documents
       WHERE claim_id=? AND is_required=1 AND is_uploaded=0`,
      [claimId]
    );
    if (missing.length) {
      return res.status(400).json({
        error: 'Missing required documents.',
        missing_docs: missing.map(d => d.doc_label),
      });
    }

    // Generate insurer reference number (mock)
    const insurerRef = `FINLIFE-${Date.now()}-${claimId}`;

    await db.query(
      `UPDATE claims SET status='submitted', insurer_claim_ref=?, submitted_at=NOW() WHERE id=?`,
      [insurerRef, claimId]
    );
    await logStatus(claimId, req.user.id, 'draft', 'submitted', 'user', 'All documents uploaded. Claim submitted.');

    // Simulate insurer acknowledgement (in production: webhook)
    setTimeout(async () => {
      try {
        await db.query(
          "UPDATE claims SET status='under_review' WHERE id=? AND status='submitted'",
          [claimId]
        );
        await logStatus(claimId, req.user.id, 'submitted', 'under_review', 'insurer', 'Claim received and under review.');
        await db.query(
          `INSERT INTO notifications (user_id, title, message, type, priority, action_url)
           VALUES (?,?,?,?,?,?)`,
          [req.user.id, 'Claim Under Review',
           `Your claim ${insurerRef} is now under review. Expected resolution: 7-15 working days.`,
           'insurance_alert', 'medium', '/pages/insurance.html']
        ).catch(() => {});
      } catch (e) { /* non-blocking */ }
    }, 3000);

    res.json({
      message:      'Claim submitted successfully.',
      claim_id:     claimId,
      insurer_ref:  insurerRef,
      status:       'submitted',
      next_step:    'Insurer will review within 7-15 working days. You will be notified of updates.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/claims/:id/withdraw ───────────────────────────────────────────
exports.withdrawClaim = async (req, res) => {
  try {
    await ensureTables();
    const claimId = parseInt(req.params.id);

    const [claims] = await db.query(
      'SELECT * FROM claims WHERE id=? AND user_id=?',
      [claimId, req.user.id]
    );
    if (!claims.length) return res.status(404).json({ error: 'Claim not found.' });
    if (['settled', 'withdrawn'].includes(claims[0].status))
      return res.status(400).json({ error: 'Cannot withdraw a ' + claims[0].status + ' claim.' });

    const oldStatus = claims[0].status;
    await db.query("UPDATE claims SET status='withdrawn' WHERE id=?", [claimId]);
    await logStatus(claimId, req.user.id, oldStatus, 'withdrawn', 'user', req.body.reason || 'Withdrawn by user.');

    res.json({ message: 'Claim withdrawn.', claim_id: claimId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
