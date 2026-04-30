'use strict';
/**
 * FINLIFE — UPI Auto-Sync Controller
 *
 * POST /api/transactions/auto-sync  — parse SMS batch, stage for review
 * GET  /api/transactions/review     — list staged transactions
 * POST /api/transactions/review/:id/approve — approve and insert
 * POST /api/transactions/review/:id/reject  — reject staged transaction
 */

const db = require('../config/db');
const { parseBatch, buildFingerprint } = require('../services/upiSyncService');
const { triggerRebuild }               = require('../services/taxEngineService');
const { triggerRebuild: triggerCF }    = require('../services/cashFlowService');
const { triggerEngine: triggerDE }     = require('../services/decisionEngineService');
const { triggerEvaluation: triggerAU } = require('../services/automationService');

// ─── Ensure staging table ─────────────────────────────────────────────────────
let _ready = false;
const ensureTable = async () => {
  if (_ready) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS upi_sync_staging (
      id                      INT AUTO_INCREMENT PRIMARY KEY,
      user_id                 INT NOT NULL,
      amount                  DECIMAL(12,2) NOT NULL,
      type                    ENUM('debit','credit') NOT NULL,
      raw_description         VARCHAR(255) DEFAULT NULL,
      decoded_description     VARCHAR(255) DEFAULT NULL,
      category                VARCHAR(50)  DEFAULT 'other',
      payment_method          VARCHAR(50)  DEFAULT 'upi',
      transaction_id_external VARCHAR(100) DEFAULT NULL,
      transaction_date        TIMESTAMP NOT NULL,
      fingerprint             VARCHAR(200) NOT NULL,
      source                  VARCHAR(50)  DEFAULT 'sms_parsed',
      original_sms            TEXT DEFAULT NULL,
      needs_review            TINYINT(1) DEFAULT 1,
      status                  ENUM('pending','approved','rejected') DEFAULT 'pending',
      created_at              TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_fingerprint (user_id, fingerprint),
      INDEX idx_uss_user_status (user_id, status),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  _ready = true;
};

// ─── POST /api/transactions/auto-sync ────────────────────────────────────────
exports.autoSync = async (req, res) => {
  try {
    await ensureTable();
    const { messages } = req.body;
    // messages: [{ text: "Rs.500 debited...", received_at: "2026-04-24T10:00:00Z" }]

    if (!messages || !Array.isArray(messages) || messages.length === 0)
      return res.status(400).json({ error: 'messages array required.' });

    if (messages.length > 100)
      return res.status(400).json({ error: 'Maximum 100 messages per sync.' });

    const { parsed, unparsed } = parseBatch(messages);

    let staged = 0, duplicates = 0, failed = 0;
    const stagedItems = [];

    for (const txn of parsed) {
      try {
        const fingerprint = buildFingerprint(txn);

        // Duplicate check
        const [existing] = await db.query(
          'SELECT id FROM upi_sync_staging WHERE user_id=? AND fingerprint=?',
          [req.user.id, fingerprint]
        );
        // Also check main transactions table
        const [inMain] = await db.query(
          'SELECT id FROM transactions WHERE user_id=? AND transaction_id_external=? AND transaction_id_external IS NOT NULL',
          [req.user.id, txn.transaction_id_external || '']
        );

        if (existing.length || (txn.transaction_id_external && inMain.length)) {
          duplicates++;
          continue;
        }

        const [result] = await db.query(
          `INSERT INTO upi_sync_staging
             (user_id, amount, type, raw_description, decoded_description, category,
              payment_method, transaction_id_external, transaction_date,
              fingerprint, source, original_sms, needs_review, status)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [req.user.id, txn.amount, txn.type, txn.raw_description,
           txn.decoded_description, txn.category, txn.payment_method,
           txn.transaction_id_external || null, txn.transaction_date,
           fingerprint, txn.source, txn.original_sms || null,
           txn.needs_review ? 1 : 0, 'pending']
        );
        staged++;
        stagedItems.push({ id: result.insertId, ...txn, fingerprint });
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') { duplicates++; }
        else { failed++; }
      }
    }

    res.json({
      message:    `Sync complete. ${staged} staged for review.`,
      staged,
      duplicates,
      failed,
      unparsed:   unparsed.length,
      items:      stagedItems,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/transactions/review ────────────────────────────────────────────
exports.getReview = async (req, res) => {
  try {
    await ensureTable();
    const [rows] = await db.query(
      `SELECT * FROM upi_sync_staging
       WHERE user_id=? AND status='pending'
       ORDER BY transaction_date DESC`,
      [req.user.id]
    );
    res.json({ pending: rows, count: rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/transactions/review/:id/approve ───────────────────────────────
exports.approveStaged = async (req, res) => {
  try {
    await ensureTable();
    const stageId = parseInt(req.params.id);
    const { category, decoded_description } = req.body; // allow override

    const [rows] = await db.query(
      'SELECT * FROM upi_sync_staging WHERE id=? AND user_id=? AND status="pending"',
      [stageId, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Staged transaction not found.' });

    const s = rows[0];
    const finalCategory = category || s.category;
    const finalDecoded  = decoded_description || s.decoded_description;

    // Insert into main transactions table
    const [result] = await db.query(
      `INSERT INTO transactions
         (user_id, transaction_date, amount, type, raw_description, decoded_description,
          category, payment_method, transaction_id_external, status, needs_review)
       VALUES (?,?,?,?,?,?,?,?,?,'success',0)`,
      [req.user.id, s.transaction_date, s.amount, s.type, s.raw_description,
       finalDecoded, finalCategory, s.payment_method, s.transaction_id_external || null]
    );

    // Mark staged as approved
    await db.query("UPDATE upi_sync_staging SET status='approved' WHERE id=?", [stageId]);

    // Trigger all pipelines
    triggerRebuild(req.user.id);
    triggerCF(req.user.id);
    triggerDE(req.user.id);
    triggerAU(req.user.id);

    res.json({
      message:        'Transaction approved and added.',
      transaction_id: result.insertId,
      category:       finalCategory,
      amount:         parseFloat(s.amount),
      type:           s.type,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/transactions/review/:id/reject ────────────────────────────────
exports.rejectStaged = async (req, res) => {
  try {
    await ensureTable();
    const stageId = parseInt(req.params.id);
    const [rows] = await db.query(
      'SELECT id FROM upi_sync_staging WHERE id=? AND user_id=? AND status="pending"',
      [stageId, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Staged transaction not found.' });

    await db.query("UPDATE upi_sync_staging SET status='rejected' WHERE id=?", [stageId]);
    res.json({ message: 'Transaction rejected.', id: stageId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
