const db = require('../config/db');

/**
 * Generate a unique reference ID for linking both sides of a P2P transfer.
 * Format: p2p_<timestamp>_<6-char random hex>
 */
const generateReferenceId = () => {
  const rand = Math.random().toString(16).slice(2, 8);
  return `p2p_${Date.now()}_${rand}`;
};

/**
 * Transfer money between two app users atomically.
 *
 * Creates a DEBIT row for the sender and a CREDIT row for the receiver
 * inside a single DB transaction. Both rows share the same reference_id.
 * If either insert fails the entire transaction is rolled back.
 *
 * @param {number} senderId   - Authenticated user's ID
 * @param {number} receiverId - Target user's ID
 * @param {number} amount     - Transfer amount (positive decimal)
 * @param {string} [note]     - Optional note/description
 * @returns {{ reference_id, sender_tx_id, receiver_tx_id }}
 */
exports.transferMoney = async (senderId, receiverId, amount, note = '') => {
  // ── Input validation ──────────────────────────────────────────────────────
  if (!senderId || !receiverId) throw new Error('Sender and receiver are required.');
  if (senderId === receiverId)  throw new Error('Cannot transfer money to yourself.');

  const parsedAmount = parseFloat(amount);
  if (isNaN(parsedAmount) || parsedAmount <= 0) {
    throw new Error('Amount must be a positive number.');
  }

  // ── Verify receiver exists ────────────────────────────────────────────────
  const [receiverRows] = await db.query(
    'SELECT id FROM users WHERE id = ?',
    [receiverId]
  );
  if (!receiverRows.length) throw new Error('Receiver not found.');

  // ── Build descriptions ────────────────────────────────────────────────────
  const noteText        = note ? ` — ${note}` : '';
  const senderRaw       = `P2P Transfer to user #${receiverId}${noteText}`;
  const receiverRaw     = `P2P Transfer from user #${senderId}${noteText}`;
  const senderDecoded   = note ? `Sent to user #${receiverId}: ${note}` : `Sent to user #${receiverId}`;
  const receiverDecoded = note ? `Received from user #${senderId}: ${note}` : `Received from user #${senderId}`;

  const referenceId = generateReferenceId();

  // ── Acquire a dedicated connection for the DB transaction ─────────────────
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Debit sender
    const [senderResult] = await conn.query(
      `INSERT INTO transactions
         (user_id, transaction_date, amount, type, raw_description, decoded_description,
          category, payment_method, reference_id, transaction_id_external, status)
       VALUES (?, NOW(), ?, 'debit', ?, ?, 'transfer', 'upi', ?, ?, 'success')`,
      [senderId, parsedAmount, senderRaw, senderDecoded, referenceId, referenceId]
    );

    // 2. Credit receiver
    const [receiverResult] = await conn.query(
      `INSERT INTO transactions
         (user_id, transaction_date, amount, type, raw_description, decoded_description,
          category, payment_method, reference_id, transaction_id_external, status)
       VALUES (?, NOW(), ?, 'credit', ?, ?, 'transfer', 'upi', ?, ?, 'success')`,
      [receiverId, parsedAmount, receiverRaw, receiverDecoded, referenceId, referenceId]
    );

    await conn.commit();

    return {
      reference_id:    referenceId,
      sender_tx_id:    senderResult.insertId,
      receiver_tx_id:  receiverResult.insertId,
    };
  } catch (err) {
    await conn.rollback();
    throw err; // re-throw so controller can respond with the error
  } finally {
    conn.release();
  }
};
