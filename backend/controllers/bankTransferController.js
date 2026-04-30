'use strict';
const db = require('../config/db');
const { ensureTables, executeTransfer, TRANSFER_MODES } = require('../services/bankTransferService');
const { encrypt, decrypt } = require('../utils/encryption');

exports.getTransferModes = (req, res) => res.json({ modes: TRANSFER_MODES });

exports.addBeneficiary = async (req, res) => {
  try {
    await ensureTables();
    const { nickname, account_name, account_number, ifsc_code, bank_name, upi_id } = req.body;
    if (!nickname || !account_name || !account_number || !ifsc_code)
      return res.status(400).json({ error: 'nickname, account_name, account_number, ifsc_code required.' });
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(ifsc_code))
      return res.status(400).json({ error: 'Invalid IFSC code format (e.g. SBIN0001234).' });
    const [result] = await db.query(
      'INSERT INTO beneficiaries (user_id, nickname, account_name, account_number, ifsc_code, bank_name, upi_id) VALUES (?,?,?,?,?,?,?)',
      [req.user.id, nickname, account_name, encrypt(account_number), ifsc_code.toUpperCase(), bank_name || null, upi_id || null]
    );
    res.status(201).json({ beneficiary_id: result.insertId, nickname, account_name, account_number: '****' + account_number.slice(-4), ifsc_code: ifsc_code.toUpperCase(), message: 'Beneficiary added.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getBeneficiaries = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT * FROM beneficiaries WHERE user_id=? AND is_active=1 ORDER BY nickname', [req.user.id]);
    res.json({ beneficiaries: rows.map(r => ({ ...r, account_number: '****' + decrypt(r.account_number).slice(-4) })) });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.deleteBeneficiary = async (req, res) => {
  try {
    await ensureTables();
    await db.query('UPDATE beneficiaries SET is_active=0 WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Beneficiary removed.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.initiateTransfer = async (req, res) => {
  try {
    await ensureTables();
    const { beneficiary_id, from_account_id, transfer_mode = 'IMPS', amount, remarks, to_account_name, to_account_number, to_ifsc, to_upi_id } = req.body;
    if (!amount || parseFloat(amount) <= 0) return res.status(400).json({ error: 'Valid amount required.' });
    const mode = TRANSFER_MODES[transfer_mode?.toUpperCase()];
    if (!mode) return res.status(400).json({ error: `Invalid transfer_mode. Use: ${Object.keys(TRANSFER_MODES).join(', ')}` });
    const amt = parseFloat(amount);
    if (amt < mode.min) return res.status(400).json({ error: `Minimum ${transfer_mode} transfer: ₹${mode.min}` });
    if (amt > mode.max) return res.status(400).json({ error: `Maximum ${transfer_mode} transfer: ₹${mode.max.toLocaleString('en-IN')}` });

    let toName, toAccNum, toIfsc, toUpi;
    if (beneficiary_id) {
      const [bens] = await db.query('SELECT * FROM beneficiaries WHERE id=? AND user_id=? AND is_active=1', [beneficiary_id, req.user.id]);
      if (!bens.length) return res.status(404).json({ error: 'Beneficiary not found.' });
      toName = bens[0].account_name; toAccNum = decrypt(bens[0].account_number); toIfsc = bens[0].ifsc_code; toUpi = bens[0].upi_id;
    } else {
      if (!to_account_name || !to_account_number || !to_ifsc)
        return res.status(400).json({ error: 'beneficiary_id or (to_account_name, to_account_number, to_ifsc) required.' });
      toName = to_account_name; toAccNum = to_account_number; toIfsc = to_ifsc; toUpi = to_upi_id || null;
    }

    const fee = mode.fee;
    const gst = parseFloat((fee * mode.gst_rate).toFixed(2));
    const totalDeducted = parseFloat((amt + fee + gst).toFixed(2));

    const [result] = await db.query(
      `INSERT INTO fund_transfers (user_id, beneficiary_id, from_account_id, transfer_mode, amount, fee, gst, total_deducted, to_account_name, to_account_number, to_ifsc, to_upi_id, remarks, status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'initiated')`,
      [req.user.id, beneficiary_id || null, from_account_id || null, transfer_mode.toUpperCase(), amt, fee, gst, totalDeducted, toName, toAccNum, toIfsc, toUpi, remarks || null]
    );

    executeTransfer(result.insertId, req.user.id).catch(() => {});

    res.status(201).json({ transfer_id: result.insertId, status: 'initiated', transfer_mode: transfer_mode.toUpperCase(), amount: amt, fee, gst, total_deducted: totalDeducted, to: toName, estimated_time: mode.instant ? 'Instant (within 30 seconds)' : '30 min – 2 hours', message: `Transfer initiated. Check status at /api/bank/transfer-status/${result.insertId}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getTransferStatus = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query(
      'SELECT ft.*, b.nickname FROM fund_transfers ft LEFT JOIN beneficiaries b ON b.id=ft.beneficiary_id WHERE ft.id=? AND ft.user_id=?',
      [req.params.id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Transfer not found.' });
    const t = rows[0];
    const msgs = { initiated: 'Processing will begin shortly.', processing: 'Being processed by the bank.', success: `Successful. UTR: ${t.utr_number}`, failed: `Failed: ${t.failure_reason}`, reversed: 'Reversed. Amount will be credited back.' };
    res.json({ transfer_id: t.id, status: t.status, status_message: msgs[t.status] || t.status, transfer_mode: t.transfer_mode, amount: parseFloat(t.amount), total_deducted: parseFloat(t.total_deducted), to: t.to_account_name, utr_number: t.utr_number, bank_ref: t.bank_ref, initiated_at: t.initiated_at, processed_at: t.processed_at });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getTransferHistory = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT ft.*, b.nickname FROM fund_transfers ft LEFT JOIN beneficiaries b ON b.id=ft.beneficiary_id WHERE ft.user_id=? ORDER BY ft.initiated_at DESC LIMIT 50', [req.user.id]);
    res.json({ transfers: rows.map(r => ({ ...r, amount: parseFloat(r.amount), total_deducted: parseFloat(r.total_deducted) })), total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
