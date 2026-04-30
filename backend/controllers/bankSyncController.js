'use strict';
/**
 * FINLIFE — Bank Account Sync Controller
 *
 * POST /api/bank/link-account      — link bank account (AA consent)
 * GET  /api/bank/linked-accounts   — list linked accounts
 * POST /api/transactions/sync      — sync transactions from all linked accounts
 * POST /api/transactions/review/approve-all — bulk approve all pending
 */

const db = require('../config/db');
const { ensureTables, syncAccount } = require('../services/bankSyncService');
const { triggerRebuild }            = require('../services/taxEngineService');
const { triggerRebuild: triggerCF } = require('../services/cashFlowService');
const { triggerEngine: triggerDE }  = require('../services/decisionEngineService');
const { triggerEvaluation: trigAU } = require('../services/automationService');
const { encrypt, decrypt }          = require('../utils/encryption');

// ─── POST /api/bank/link-account ─────────────────────────────────────────────
exports.linkAccount = async (req, res) => {
  try {
    await ensureTables();
    const { bank_name, account_number, account_type = 'savings', ifsc_code } = req.body;
    if (!bank_name || !account_number) return res.status(400).json({ error: 'bank_name and account_number required.' });

    // Simulate AA consent ID generation
    const consentId = `AA_CONSENT_${Date.now()}_${req.user.id}`;

    const [result] = await db.query(
      `INSERT INTO linked_bank_accounts (user_id, bank_name, account_number, account_type, ifsc_code, aa_consent_id)
       VALUES (?,?,?,?,?,?)`,
      [req.user.id, bank_name, encrypt(account_number), account_type, ifsc_code || null, consentId]
    );

    res.status(201).json({
      account_id:     result.insertId,
      bank_name,
      account_number: '****' + account_number.slice(-4),
      account_type,
      consent_id:     consentId,
      message:        'Account linked. Use POST /api/transactions/sync to fetch transactions.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── GET /api/bank/linked-accounts ───────────────────────────────────────────
exports.getLinkedAccounts = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query(
      'SELECT id, bank_name, account_type, ifsc_code, last_synced, sync_frequency, created_at FROM linked_bank_accounts WHERE user_id=? AND is_active=1',
      [req.user.id]
    );
    res.json({ accounts: rows, total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/transactions/sync ─────────────────────────────────────────────
exports.syncTransactions = async (req, res) => {
  try {
    await ensureTables();
    const { account_id, auto_approve_threshold = 80 } = req.body;

    let accounts;
    if (account_id) {
      const [rows] = await db.query('SELECT * FROM linked_bank_accounts WHERE id=? AND user_id=? AND is_active=1', [account_id, req.user.id]);
      accounts = rows;
    } else {
      const [rows] = await db.query('SELECT * FROM linked_bank_accounts WHERE user_id=? AND is_active=1', [req.user.id]);
      accounts = rows;
    }

    if (!accounts.length) return res.status(404).json({ error: 'No linked accounts found. Use POST /api/bank/link-account first.' });

    const results = [];
    let totalAutoApproved = 0;

    for (const acc of accounts) {
      try {
        const r = await syncAccount(req.user.id, acc.id, acc.bank_name, parseInt(auto_approve_threshold));
        results.push({ account_id: acc.id, bank_name: acc.bank_name, ...r, status: 'success' });
        totalAutoApproved += r.auto_approved;
      } catch (e) {
        results.push({ account_id: acc.id, bank_name: acc.bank_name, status: 'failed', error: e.message });
      }
    }

    // Trigger pipelines for auto-approved transactions
    if (totalAutoApproved > 0) {
      triggerRebuild(req.user.id);
      triggerCF(req.user.id);
      triggerDE(req.user.id);
      trigAU(req.user.id);
    }

    const totalStaged = results.reduce((s, r) => s + (r.staged || 0), 0);
    res.json({
      message:        `Sync complete. ${totalAutoApproved} auto-approved, ${totalStaged} staged for review.`,
      results,
      total_auto_approved: totalAutoApproved,
      total_staged:        totalStaged,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ─── POST /api/transactions/review/approve-all ───────────────────────────────
exports.approveAll = async (req, res) => {
  try {
    const { category_override } = req.body;

    const [pending] = await db.query(
      'SELECT * FROM upi_sync_staging WHERE user_id=? AND status="pending"',
      [req.user.id]
    );

    if (!pending.length) return res.json({ message: 'No pending transactions.', approved: 0 });

    let approved = 0;
    for (const s of pending) {
      const finalCategory = category_override || s.category;
      await db.query(
        `INSERT IGNORE INTO transactions (user_id, transaction_date, amount, type, raw_description, decoded_description, category, payment_method, transaction_id_external, status, needs_review)
         VALUES (?,?,?,?,?,?,?,?,?,'success',0)`,
        [req.user.id, s.transaction_date, s.amount, s.type, s.raw_description, s.decoded_description, finalCategory, s.payment_method, s.transaction_id_external || null]
      ).catch(() => {});
      await db.query("UPDATE upi_sync_staging SET status='approved' WHERE id=?", [s.id]);
      approved++;
    }

    triggerRebuild(req.user.id);
    triggerCF(req.user.id);
    triggerDE(req.user.id);
    trigAU(req.user.id);

    res.json({ message: `${approved} transaction(s) approved.`, approved });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
