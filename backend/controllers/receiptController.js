'use strict';
/**
 * FINLIFE — Receipt OCR Controller
 *
 * POST /api/receipts/upload  — upload receipt image, run OCR
 * GET  /api/receipts         — list user's receipts
 * POST /api/receipts/:id/confirm — confirm OCR result → create transaction
 * POST /api/receipts/:id/correct — correct OCR fields manually
 * DELETE /api/receipts/:id   — delete receipt
 */

const db     = require('../config/db');
const multer = require('multer');
const path   = require('path');
const fs     = require('fs');
const { parseReceipt } = require('../services/ocrService');
const { triggerRebuild }            = require('../services/taxEngineService');
const { triggerRebuild: triggerCF } = require('../services/cashFlowService');
const { triggerEngine: triggerDE }  = require('../services/decisionEngineService');
const { triggerEvaluation: trigAU } = require('../services/automationService');

// ─── Multer config ────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const d = path.join(__dirname, '../public/uploads/receipts');
    fs.mkdirSync(d, { recursive: true });
    cb(null, d);
  },
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname.replace(/\s+/g, '_')}`),
});
exports.upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.pdf', '.webp'];
    cb(null, allowed.includes(path.extname(file.originalname).toLowerCase()));
  },
});

// ─── Ensure tables ────────────────────────────────────────────────────────────
let _ready = false;
const ensureTables = async () => {
  if (_ready) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS receipts (
      id               INT AUTO_INCREMENT PRIMARY KEY,
      user_id          INT NOT NULL,
      file_path        VARCHAR(500) NOT NULL,
      file_name        VARCHAR(255) NOT NULL,
      file_size        INT DEFAULT NULL,
      ocr_text         TEXT DEFAULT NULL,
      merchant         VARCHAR(200) DEFAULT NULL,
      amount           DECIMAL(12,2) DEFAULT NULL,
      receipt_date     DATE DEFAULT NULL,
      category         VARCHAR(50)  DEFAULT 'other',
      decoded_desc     VARCHAR(255) DEFAULT NULL,
      items_json       JSON DEFAULT NULL,
      confidence_score INT NOT NULL DEFAULT 0,
      needs_review     TINYINT(1)   NOT NULL DEFAULT 1,
      status           ENUM('pending','confirmed','rejected') NOT NULL DEFAULT 'pending',
      transaction_id   INT DEFAULT NULL,
      created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_rec_user (user_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});
  _ready = true;
};

// ─── POST /api/receipts/upload ────────────────────────────────────────────────
exports.uploadReceipt = async (req, res) => {
  try {
    await ensureTables();
    if (!req.file) return res.status(400).json({ error: 'No image uploaded. Supported: jpg, png, pdf, webp.' });

    // Run OCR
    const ocrResult = parseReceipt(req.file.buffer || fs.readFileSync(req.file.path), req.file.originalname);
    const { extracted, confidence_score, needs_review, ocr_text } = ocrResult;

    const filePath = '/uploads/receipts/' + req.file.filename;

    const [result] = await db.query(
      `INSERT INTO receipts (user_id, file_path, file_name, file_size, ocr_text, merchant, amount, receipt_date, category, decoded_desc, items_json, confidence_score, needs_review, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'pending')`,
      [req.user.id, filePath, req.file.originalname, req.file.size, ocr_text,
       extracted.merchant, extracted.amount, extracted.date,
       extracted.category, extracted.decoded_description,
       JSON.stringify(extracted.items), confidence_score, needs_review ? 1 : 0]
    );

    res.status(201).json({
      receipt_id:       result.insertId,
      file_path:        filePath,
      extracted,
      confidence_score,
      needs_review,
      message:          confidence_score >= 70
        ? `OCR successful (${confidence_score}% confidence). Confirm to create transaction.`
        : `Low confidence (${confidence_score}%). Please review and correct before confirming.`,
      next_step:        `POST /api/receipts/${result.insertId}/confirm`,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/receipts ────────────────────────────────────────────────────────
exports.getReceipts = async (req, res) => {
  try {
    await ensureTables();
    const { status } = req.query;
    let query = 'SELECT * FROM receipts WHERE user_id=?';
    const params = [req.user.id];
    if (status) { query += ' AND status=?'; params.push(status); }
    query += ' ORDER BY created_at DESC LIMIT 50';
    const [rows] = await db.query(query, params);
    res.json({ receipts: rows.map(r => ({ ...r, items_json: typeof r.items_json === 'string' ? JSON.parse(r.items_json || '[]') : r.items_json })), total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/receipts/:id/confirm ──────────────────────────────────────────
exports.confirmReceipt = async (req, res) => {
  try {
    await ensureTables();
    const receiptId = parseInt(req.params.id);
    const [rows] = await db.query('SELECT * FROM receipts WHERE id=? AND user_id=? AND status="pending"', [receiptId, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Receipt not found or already processed.' });

    const r = rows[0];
    if (!r.amount || r.amount <= 0) return res.status(400).json({ error: 'Amount not extracted. Use /correct to set it manually.' });

    // Create transaction
    const [txnResult] = await db.query(
      `INSERT INTO transactions (user_id, transaction_date, amount, type, raw_description, decoded_description, category, payment_method, status, needs_review)
       VALUES (?,?,?,'debit',?,?,?,?,'success',0)`,
      [req.user.id, r.receipt_date || new Date().toISOString().split('T')[0], r.amount, r.merchant, r.decoded_desc || r.merchant, r.category, 'upi']
    );

    await db.query("UPDATE receipts SET status='confirmed', transaction_id=? WHERE id=?", [txnResult.insertId, receiptId]);

    triggerRebuild(req.user.id);
    triggerCF(req.user.id);
    triggerDE(req.user.id);
    trigAU(req.user.id);

    res.json({ message: 'Receipt confirmed. Transaction created.', transaction_id: txnResult.insertId, amount: parseFloat(r.amount), merchant: r.merchant, category: r.category });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/receipts/:id/correct ──────────────────────────────────────────
exports.correctReceipt = async (req, res) => {
  try {
    await ensureTables();
    const receiptId = parseInt(req.params.id);
    const { merchant, amount, receipt_date, category } = req.body;

    const [rows] = await db.query('SELECT id FROM receipts WHERE id=? AND user_id=?', [receiptId, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Receipt not found.' });

    const updates = [];
    const params  = [];
    if (merchant)      { updates.push('merchant=?');      params.push(merchant); }
    if (amount)        { updates.push('amount=?');        params.push(parseFloat(amount)); }
    if (receipt_date)  { updates.push('receipt_date=?');  params.push(receipt_date); }
    if (category)      { updates.push('category=?');      params.push(category); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update.' });

    updates.push('needs_review=0');
    params.push(receiptId);
    await db.query(`UPDATE receipts SET ${updates.join(',')} WHERE id=?`, params);

    res.json({ message: 'Receipt corrected. Use /confirm to create transaction.', receipt_id: receiptId });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── DELETE /api/receipts/:id ─────────────────────────────────────────────────
exports.deleteReceipt = async (req, res) => {
  try {
    await ensureTables();
    await db.query('DELETE FROM receipts WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Receipt deleted.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
