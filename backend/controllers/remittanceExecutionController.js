'use strict';
/**
 * FINLIFE — Remittance Execution Controller
 *
 * POST /api/remittance/beneficiaries          — add international beneficiary
 * GET  /api/remittance/beneficiaries          — list beneficiaries
 * DELETE /api/remittance/beneficiaries/:id    — remove beneficiary
 * POST /api/remittance/initiate               — initiate transfer
 * GET  /api/remittance/status/:id             — transfer status
 * GET  /api/remittance/transactions           — transfer history
 * GET  /api/rates/live                        — live exchange rates
 * GET  /api/rates/history                     — rate history
 * POST /api/kyc/verify                        — submit KYC
 * GET  /api/kyc/status                        — KYC status
 * POST /api/compliance/check                  — run compliance check
 */

const db      = require('../config/db');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const { encrypt, decrypt } = require('../utils/encryption');
const {
  ensureTables, getLiveRate, runComplianceCheck,
  executeRemittance, PURPOSE_CODES, LRS_LIMIT_USD, getCurrentFY,
} = require('../services/remittanceExecutionService');

// ─── Multer for KYC docs ──────────────────────────────────────────────────────
const kycStorage = multer.diskStorage({
  destination: (req, file, cb) => { const d = path.join(__dirname, '../public/uploads/kyc'); fs.mkdirSync(d, { recursive: true }); cb(null, d); },
  filename:    (req, file, cb) => cb(null, `${req.user?.id || 'u'}_${file.fieldname}_${Date.now()}${path.extname(file.originalname)}`),
});
exports.kycUpload = multer({ storage: kycStorage, limits: { fileSize: 5 * 1024 * 1024 } });

// ─── POST /api/remittance/beneficiaries ──────────────────────────────────────
exports.addBeneficiary = async (req, res) => {
  try {
    await ensureTables();
    const { nickname, full_name, country, currency = 'USD', bank_name, account_number, iban, swift_bic, bank_address, routing_number } = req.body;
    if (!nickname || !full_name || !country || !bank_name || !swift_bic)
      return res.status(400).json({ error: 'nickname, full_name, country, bank_name, swift_bic required.' });
    if (!account_number && !iban)
      return res.status(400).json({ error: 'Either account_number or iban required.' });
    if (!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/i.test(swift_bic))
      return res.status(400).json({ error: 'Invalid SWIFT/BIC code format.' });

    const [result] = await db.query(
      `INSERT INTO international_beneficiaries (user_id, nickname, full_name, country, currency, bank_name, account_number, iban, swift_bic, bank_address, routing_number)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [req.user.id, nickname, full_name, country, currency.toUpperCase(), bank_name,
       account_number ? encrypt(account_number) : null,
       iban ? iban.toUpperCase() : null,
       swift_bic.toUpperCase(), bank_address || null, routing_number || null]
    );
    res.status(201).json({ beneficiary_id: result.insertId, nickname, full_name, country, swift_bic: swift_bic.toUpperCase(), message: 'International beneficiary added.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/remittance/beneficiaries ───────────────────────────────────────
exports.getBeneficiaries = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT * FROM international_beneficiaries WHERE user_id=? AND is_active=1 ORDER BY nickname', [req.user.id]);
    res.json({ beneficiaries: rows.map(r => ({ ...r, account_number: r.account_number ? '****' + decrypt(r.account_number).slice(-4) : null })) });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── DELETE /api/remittance/beneficiaries/:id ─────────────────────────────────
exports.deleteBeneficiary = async (req, res) => {
  try {
    await ensureTables();
    await db.query('UPDATE international_beneficiaries SET is_active=0 WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Beneficiary removed.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/remittance/initiate ───────────────────────────────────────────
exports.initiateTransfer = async (req, res) => {
  try {
    await ensureTables();
    const { beneficiary_id, amount_inr, currency_to = 'USD', provider = 'Wise', purpose_code, notes,
            receiver_name, receiver_bank, receiver_swift, receiver_account, receiver_iban } = req.body;

    if (!amount_inr || parseFloat(amount_inr) <= 0) return res.status(400).json({ error: 'Valid amount_inr required.' });
    if (!purpose_code) return res.status(400).json({ error: 'purpose_code required (RBI A2 form). See /api/remittance/purpose-codes.' });
    if (!PURPOSE_CODES[purpose_code]) return res.status(400).json({ error: `Invalid purpose_code. Valid codes: ${Object.keys(PURPOSE_CODES).slice(0,5).join(', ')}...` });

    const amt = parseFloat(amount_inr);
    if (amt < 100) return res.status(400).json({ error: 'Minimum transfer: ₹100.' });
    if (amt > 20000000) return res.status(400).json({ error: 'Maximum single transfer: ₹2,00,00,000.' });

    // Resolve beneficiary
    let toName, toBank, toSwift, toAccount, toIban;
    if (beneficiary_id) {
      const [bens] = await db.query('SELECT * FROM international_beneficiaries WHERE id=? AND user_id=? AND is_active=1', [beneficiary_id, req.user.id]);
      if (!bens.length) return res.status(404).json({ error: 'Beneficiary not found.' });
      toName    = bens[0].full_name;
      toBank    = bens[0].bank_name;
      toSwift   = bens[0].swift_bic;
      toAccount = bens[0].account_number ? decrypt(bens[0].account_number) : null;
      toIban    = bens[0].iban;
    } else {
      if (!receiver_name || !receiver_bank || !receiver_swift)
        return res.status(400).json({ error: 'beneficiary_id or (receiver_name, receiver_bank, receiver_swift) required.' });
      toName = receiver_name; toBank = receiver_bank; toSwift = receiver_swift;
      toAccount = receiver_account || null; toIban = receiver_iban || null;
    }

    // Get live exchange rate
    const liveRate = await getLiveRate('INR', currency_to);
    const rate = liveRate || 83.50;

    // Get service rates from DB
    const [svcRates] = await db.query(
      'SELECT * FROM remittance_service_rates WHERE service_name=? AND currency_from=? AND currency_to=?',
      [provider, 'INR', currency_to.toUpperCase()]
    );
    const svc = svcRates[0];
    const feePercent = svc ? parseFloat(svc.fee_percent) : 0.0065;
    const flatFee    = svc ? parseFloat(svc.flat_fee)    : 149;
    const fees       = parseFloat((flatFee + amt * feePercent).toFixed(2));
    const totalDeducted = parseFloat((amt + fees).toFixed(2));
    const amountForeign = parseFloat(((amt - fees) * rate).toFixed(6));
    const fy = getCurrentFY();

    const [result] = await db.query(
      `INSERT INTO remittance_transactions
         (user_id, beneficiary_id, provider, amount_inr, amount_foreign, currency_to, exchange_rate, fees_inr, total_deducted_inr, purpose_code, purpose_description, receiver_name, receiver_bank, receiver_swift, receiver_account, receiver_iban, status, lrs_year)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'initiated',?)`,
      [req.user.id, beneficiary_id || null, provider, amt, amountForeign, currency_to.toUpperCase(), rate, fees, totalDeducted, purpose_code, PURPOSE_CODES[purpose_code], toName, toBank, toSwift, toAccount, toIban, fy]
    );

    // Execute async
    executeRemittance(result.insertId, req.user.id).catch(() => {});

    res.status(201).json({
      transfer_id:       result.insertId,
      status:            'initiated',
      provider,
      amount_inr:        amt,
      fees_inr:          fees,
      total_deducted:    totalDeducted,
      exchange_rate:     rate,
      amount_foreign:    amountForeign,
      currency_to:       currency_to.toUpperCase(),
      receiver:          toName,
      purpose:           PURPOSE_CODES[purpose_code],
      lrs_year:          fy,
      message:           `Transfer initiated. Check status at /api/remittance/status/${result.insertId}`,
      estimated_time:    '1-3 business days',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/remittance/status/:id ──────────────────────────────────────────
exports.getTransferStatus = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT * FROM remittance_transactions WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Transfer not found.' });
    const t = rows[0];
    const STATUS_MSG = {
      initiated:        'Transfer initiated. Compliance check in progress.',
      compliance_check: 'Running KYC and FEMA compliance checks.',
      processing:       `Being processed by ${t.provider}.`,
      completed:        `Completed. Provider ref: ${t.provider_ref}`,
      failed:           `Failed: ${t.failure_reason}`,
      cancelled:        'Cancelled.',
    };
    res.json({ transfer_id: t.id, status: t.status, status_message: STATUS_MSG[t.status] || t.status, provider: t.provider, amount_inr: parseFloat(t.amount_inr), amount_foreign: parseFloat(t.amount_foreign), currency_to: t.currency_to, exchange_rate: parseFloat(t.exchange_rate), fees_inr: parseFloat(t.fees_inr), receiver: t.receiver_name, purpose: t.purpose_description, provider_ref: t.provider_ref, initiated_at: t.initiated_at, completed_at: t.completed_at });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/remittance/transactions ────────────────────────────────────────
exports.getTransactions = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT * FROM remittance_transactions WHERE user_id=? ORDER BY initiated_at DESC LIMIT 50', [req.user.id]);
    res.json({ transactions: rows, total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/remittance/purpose-codes ───────────────────────────────────────
exports.getPurposeCodes = (req, res) => res.json({ purpose_codes: PURPOSE_CODES });

// ─── GET /api/rates/live ─────────────────────────────────────────────────────
exports.getLiveRates = async (req, res) => {
  try {
    await ensureTables();
    const { from = 'INR', to } = req.query;
    const COMMON_PAIRS = to ? [to.toUpperCase()] : ['USD','EUR','GBP','AED','SGD','CAD','AUD','JPY'];
    const rates = {};
    for (const currency of COMMON_PAIRS) {
      rates[currency] = await getLiveRate(from.toUpperCase(), currency).catch(() => null);
    }
    res.json({ base: from.toUpperCase(), rates, fetched_at: new Date().toISOString(), source: 'exchangerate-api.com' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/rates/history ──────────────────────────────────────────────────
exports.getRateHistory = async (req, res) => {
  try {
    await ensureTables();
    const { from = 'INR', to = 'USD', days = 30 } = req.query;
    const [rows] = await db.query(
      `SELECT rate, recorded_at FROM rate_history WHERE currency_from=? AND currency_to=? AND recorded_at >= DATE_SUB(NOW(), INTERVAL ? DAY) ORDER BY recorded_at ASC`,
      [from.toUpperCase(), to.toUpperCase(), parseInt(days)]
    );
    const current = await getLiveRate(from.toUpperCase(), to.toUpperCase()).catch(() => null);
    res.json({ currency_from: from.toUpperCase(), currency_to: to.toUpperCase(), current_rate: current, history: rows, data_points: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/kyc/verify ────────────────────────────────────────────────────
exports.submitKyc = async (req, res) => {
  try {
    await ensureTables();
    const { full_name, pan_number, aadhaar_last4, passport_number, date_of_birth, address } = req.body;
    if (!full_name || !pan_number) return res.status(400).json({ error: 'full_name and pan_number required.' });
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(pan_number)) return res.status(400).json({ error: 'Invalid PAN format (e.g. ABCDE1234F).' });

    const panDocPath      = req.files?.pan_doc?.[0]      ? '/uploads/kyc/' + req.files.pan_doc[0].filename      : null;
    const passportDocPath = req.files?.passport_doc?.[0] ? '/uploads/kyc/' + req.files.passport_doc[0].filename : null;
    const addressDocPath  = req.files?.address_doc?.[0]  ? '/uploads/kyc/' + req.files.address_doc[0].filename  : null;

    await db.query(
      `INSERT INTO kyc_profiles (user_id, full_name, pan_number, aadhaar_last4, passport_number, date_of_birth, address, kyc_status, pan_doc_path, passport_doc_path, address_doc_path, submitted_at)
       VALUES (?,?,?,?,?,?,?,'submitted',?,?,?,NOW())
       ON DUPLICATE KEY UPDATE full_name=VALUES(full_name), pan_number=VALUES(pan_number), aadhaar_last4=VALUES(aadhaar_last4), passport_number=VALUES(passport_number), date_of_birth=VALUES(date_of_birth), address=VALUES(address), kyc_status='submitted', pan_doc_path=COALESCE(VALUES(pan_doc_path),pan_doc_path), passport_doc_path=COALESCE(VALUES(passport_doc_path),passport_doc_path), address_doc_path=COALESCE(VALUES(address_doc_path),address_doc_path), submitted_at=NOW()`,
      [req.user.id, full_name, pan_number.toUpperCase(), aadhaar_last4 || null, passport_number || null, date_of_birth || null, address || null, panDocPath, passportDocPath, addressDocPath]
    );

    // Auto-verify for simulation (in production: manual review or Aadhaar API)
    setTimeout(async () => {
      await db.query("UPDATE kyc_profiles SET kyc_status='verified', verified_at=NOW(), verification_note='Auto-verified (simulation)' WHERE user_id=? AND kyc_status='submitted'", [req.user.id]).catch(() => {});
      await db.query(`INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)`,
        [req.user.id, '✅ KYC Verified', 'Your KYC has been verified. You can now initiate international transfers.', 'general', 'high']).catch(() => {});
    }, 3000);

    res.json({ message: 'KYC submitted. Verification typically takes 1-2 business days (auto-verified in simulation).', kyc_status: 'submitted', pan_number: pan_number.toUpperCase() });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/kyc/status ─────────────────────────────────────────────────────
exports.getKycStatus = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT kyc_status, full_name, pan_number, passport_number, submitted_at, verified_at, verification_note FROM kyc_profiles WHERE user_id=?', [req.user.id]);
    if (!rows.length) return res.json({ kyc_status: 'not_submitted', message: 'Submit KYC via POST /api/kyc/verify to enable international transfers.' });
    res.json({ ...rows[0], can_transfer: rows[0].kyc_status === 'verified' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/compliance/check ──────────────────────────────────────────────
exports.complianceCheck = async (req, res) => {
  try {
    await ensureTables();
    const { amount_inr, currency_to = 'USD', purpose_code } = req.body;
    if (!amount_inr || !purpose_code) return res.status(400).json({ error: 'amount_inr and purpose_code required.' });
    const result = await runComplianceCheck(req.user.id, parseFloat(amount_inr), currency_to, purpose_code);
    res.json({ ...result, message: result.overall === 'passed' ? '✅ All compliance checks passed. You can proceed with the transfer.' : `❌ Compliance failed: ${result.failures.join(' | ')}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/compliance/lrs-status ─────────────────────────────────────────
exports.getLrsStatus = async (req, res) => {
  try {
    await ensureTables();
    const fy = getCurrentFY();
    const [rows] = await db.query('SELECT used_usd, limit_usd FROM user_lrs_limits WHERE user_id=? AND financial_year=?', [req.user.id, fy]);
    const usedUsd  = parseFloat(rows[0]?.used_usd  || 0);
    const limitUsd = parseFloat(rows[0]?.limit_usd || LRS_LIMIT_USD);
    const usdRate  = await getLiveRate('INR', 'USD').catch(() => 0.012);
    res.json({ financial_year: fy, used_usd: usedUsd, limit_usd: limitUsd, remaining_usd: limitUsd - usedUsd, used_inr: Math.round(usedUsd / (usdRate || 0.012)), remaining_inr: Math.round((limitUsd - usedUsd) / (usdRate || 0.012)), utilization_pct: parseFloat(((usedUsd / limitUsd) * 100).toFixed(1)), can_transfer: usedUsd < limitUsd });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
