/**
 * Transaction Lifecycle Service
 *
 * Owns all status transitions for the transactions table.
 * Controllers never write raw status SQL — they call these methods.
 *
 * Lifecycle:
 *   pending → success   (payment captured / transfer completed)
 *   pending → failed    (gateway failure / validation error)
 *   success → refunded  (refund issued)
 */

const db = require('../config/db');

// ── Create a pending transaction row (payment initiated) ──────────────────────
exports.createPending = async ({
  userId,
  amount,
  type = 'debit',
  rawDescription,
  decodedDescription,
  category = 'other',
  paymentMethod = 'upi',
  transactionIdExternal = null,
  referenceId = null,
  notes = null,
}) => {
  const [result] = await db.query(
    `INSERT INTO transactions
       (user_id, transaction_date, amount, type, raw_description, decoded_description,
        category, payment_method, transaction_id_external, reference_id, notes, status)
     VALUES (?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [userId, amount, type, rawDescription, decodedDescription,
     category, paymentMethod, transactionIdExternal, referenceId, notes]
  );
  return result.insertId;
};

// ── Mark a transaction as success ─────────────────────────────────────────────
exports.markSuccess = async (transactionId, transactionIdExternal = null) => {
  await db.query(
    `UPDATE transactions
     SET status = 'success'
       ${transactionIdExternal ? ', transaction_id_external = ?' : ''}
     WHERE id = ?`,
    transactionIdExternal
      ? [transactionIdExternal, transactionId]
      : [transactionId]
  );
};

// ── Mark a transaction as failed ──────────────────────────────────────────────
exports.markFailed = async (transactionId, reason = 'Unknown error') => {
  await db.query(
    `UPDATE transactions SET status = 'failed', failure_reason = ? WHERE id = ?`,
    [reason, transactionId]
  );
};

// ── Mark a transaction as refunded ───────────────────────────────────────────
exports.markRefunded = async (transactionId) => {
  await db.query(
    `UPDATE transactions SET status = 'refunded' WHERE id = ? AND status = 'success'`,
    [transactionId]
  );
};

// ── Sync a captured payment_transaction → transactions (idempotent) ───────────
// Used by verifyPayment and webhook. Creates success row directly (no pending step
// needed since Razorpay already confirmed capture before we call this).
exports.syncCapturedPayment = async ({ userId, amount, description, razorpayPaymentId, createdAt = null }) => {
  // Idempotency: skip if already synced
  const [existing] = await db.query(
    'SELECT id FROM transactions WHERE transaction_id_external = ? AND user_id = ?',
    [razorpayPaymentId, userId]
  );
  if (existing.length) return existing[0].id;

  const desc = description || 'Payment via Razorpay';

  // ── Auto-detect bank account from Razorpay payment details ───────────────
  let bankAccountId = null;
  let paymentMethod = 'upi';
  try {
    const Razorpay = require('razorpay');
    const rzp = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
    const payment = await rzp.payments.fetch(razorpayPaymentId);

    paymentMethod = payment.method || 'upi'; // card, upi, netbanking, wallet

    // Fetch user's linked bank accounts
    const [accounts] = await db.query(
      'SELECT id, bank_name, upi_id FROM user_bank_accounts WHERE user_id=?',
      [userId]
    );

    if (accounts.length) {
      // Match by UPI ID
      if (payment.method === 'upi' && payment.vpa) {
        const vpa = payment.vpa.toLowerCase();
        const match = accounts.find(a => a.upi_id && a.upi_id.toLowerCase() === vpa);
        if (match) bankAccountId = match.id;
      }

      // Match by bank name (netbanking)
      if (!bankAccountId && payment.method === 'netbanking' && payment.bank) {
        const rzpBank = payment.bank.toLowerCase();
        const match = accounts.find(a => {
          const bn = a.bank_name.toLowerCase();
          return bn.includes(rzpBank) || rzpBank.includes(bn.split(' ')[0]);
        });
        if (match) bankAccountId = match.id;
      }

      // Match by card issuer bank (card payments)
      if (!bankAccountId && payment.method === 'card' && payment.card) {
        const issuer = (payment.card.issuer || payment.card.name || '').toLowerCase();
        const match = accounts.find(a => {
          const bn = a.bank_name.toLowerCase().split(' ')[0];
          return issuer.includes(bn) || bn.includes(issuer.split(' ')[0]);
        });
        if (match) bankAccountId = match.id;
      }

      // Fallback: use primary account
      if (!bankAccountId) {
        const primary = accounts.find(a => a.is_primary);
        if (primary) bankAccountId = primary.id;
      }
    }
  } catch (_) { /* Razorpay fetch failed — proceed without bank match */ }

  const [result] = await db.query(
    `INSERT INTO transactions
       (user_id, transaction_date, amount, type, raw_description, decoded_description,
        category, payment_method, transaction_id_external, bank_account_id, status)
     VALUES (?, ?, ?, 'debit', ?, ?, 'other', ?, ?, ?, 'success')`,
    [userId, createdAt || new Date(), amount, desc, desc, paymentMethod, razorpayPaymentId, bankAccountId]
  );
  return result.insertId;
};

// ── Update payment_transactions status + optional failure_reason ──────────────
exports.updatePaymentTxnStatus = async (razorpayOrderId, status, { razorpayPaymentId = null, failureReason = null } = {}) => {
  // Get current record for history tracking
  const [existing] = await db.query(
    'SELECT status, status_history, retry_count FROM payment_transactions WHERE razorpay_order_id = ?',
    [razorpayOrderId]
  );

  let sql = 'UPDATE payment_transactions SET status = ?';
  const params = [status];

  if (razorpayPaymentId) { sql += ', razorpay_payment_id = ?'; params.push(razorpayPaymentId); }
  if (failureReason)     { sql += ', failure_reason = ?';      params.push(failureReason); }

  // Append to status history
  if (existing.length) {
    const history = (() => { try { return JSON.parse(existing[0].status_history || '[]'); } catch(e) { return []; } })();
    history.push({ from: existing[0].status, to: status, at: new Date().toISOString(), reason: failureReason || null });
    sql += ', status_history = ?';
    params.push(JSON.stringify(history));
  }

  sql += ' WHERE razorpay_order_id = ?';
  params.push(razorpayOrderId);

  await db.query(sql, params);
};

// ── Retry a failed payment (creates new order) ────────────────────────────────
exports.retryPayment = async (razorpayOrderId, userId, latitude = null, longitude = null) => {
  const [rows] = await db.query(
    'SELECT * FROM payment_transactions WHERE razorpay_order_id = ? AND user_id = ?',
    [razorpayOrderId, userId]
  );
  if (!rows.length) throw new Error('Payment not found.');
  const pt = rows[0];
  if (pt.status !== 'failed') throw new Error('Only failed payments can be retried.');
  if (pt.retry_count >= 3) throw new Error('Maximum retry attempts (3) reached.');

  await db.query(
    `UPDATE payment_transactions
     SET retry_count = retry_count + 1,
         last_retry_at = NOW(),
         retry_latitude = ?,
         retry_longitude = ?
     WHERE razorpay_order_id = ?`,
    [latitude || null, longitude || null, razorpayOrderId]
  );

  return { amount: pt.amount, description: pt.description, retry_count: pt.retry_count + 1 };
};

// ── Get payment status with full history ─────────────────────────────────────
exports.getPaymentStatus = async (razorpayOrderId, userId) => {
  const [rows] = await db.query(
    'SELECT * FROM payment_transactions WHERE razorpay_order_id = ? AND user_id = ?',
    [razorpayOrderId, userId]
  );
  if (!rows.length) return null;
  const pt = rows[0];
  pt.status_history = (() => { try { return JSON.parse(pt.status_history || '[]'); } catch(e) { return []; } })();
  return pt;
};
