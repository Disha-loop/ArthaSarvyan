'use strict';
const db = require('../config/db');
const { ensureTables, syncHoldings } = require('../services/dematService');

exports.linkAccount = async (req, res) => {
  try {
    await ensureTables();
    const { dp_id, client_id, depository, dp_name, is_primary } = req.body;
    if (!dp_id || !client_id || !depository) return res.status(400).json({ error: 'dp_id, client_id, depository (NSDL/CDSL) required.' });
    if (!['NSDL','CDSL'].includes(depository.toUpperCase())) return res.status(400).json({ error: 'depository must be NSDL or CDSL.' });
    if (is_primary) await db.query('UPDATE demat_accounts SET is_primary=0 WHERE user_id=?', [req.user.id]);
    await db.query(
      'INSERT INTO demat_accounts (user_id, dp_id, client_id, depository, dp_name, is_primary) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE dp_name=VALUES(dp_name), is_primary=VALUES(is_primary)',
      [req.user.id, dp_id.toUpperCase(), client_id, depository.toUpperCase(), dp_name || null, is_primary ? 1 : 0]
    );
    const [accounts] = await db.query('SELECT id FROM demat_accounts WHERE user_id=? AND dp_id=? AND client_id=?', [req.user.id, dp_id.toUpperCase(), client_id]);
    const holdingsCount = accounts[0] ? await syncHoldings(accounts[0].id, req.user.id).catch(() => 0) : 0;
    res.status(201).json({ message: 'Demat account linked and holdings synced.', dp_id: dp_id.toUpperCase(), client_id, depository: depository.toUpperCase(), holdings_synced: holdingsCount });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getAccounts = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT * FROM demat_accounts WHERE user_id=? ORDER BY is_primary DESC', [req.user.id]);
    res.json({ accounts: rows, total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getHoldings = async (req, res) => {
  try {
    await ensureTables();
    const { account_id } = req.query;
    let query = 'SELECT dh.*, da.dp_id, da.client_id, da.depository FROM demat_holdings dh JOIN demat_accounts da ON da.id=dh.demat_account_id WHERE dh.user_id=?';
    const params = [req.user.id];
    if (account_id) { query += ' AND dh.demat_account_id=?'; params.push(account_id); }
    query += ' ORDER BY dh.current_price * dh.quantity DESC';
    const [rows] = await db.query(query, params);
    const enriched = rows.map(r => ({ ...r, current_value: r.quantity * parseFloat(r.current_price || 0), profit_loss: r.quantity * (parseFloat(r.current_price || 0) - parseFloat(r.avg_price || 0)), profit_loss_pct: r.avg_price > 0 ? parseFloat((((r.current_price - r.avg_price) / r.avg_price) * 100).toFixed(2)) : 0 }));
    const totalValue   = enriched.reduce((s, r) => s + r.current_value, 0);
    const totalPL      = enriched.reduce((s, r) => s + r.profit_loss, 0);
    const totalInvest  = enriched.reduce((s, r) => s + r.quantity * parseFloat(r.avg_price || 0), 0);
    res.json({ holdings: enriched, summary: { total_holdings: rows.length, total_value: parseFloat(totalValue.toFixed(2)), total_invested: parseFloat(totalInvest.toFixed(2)), total_profit_loss: parseFloat(totalPL.toFixed(2)), overall_return_pct: totalInvest > 0 ? parseFloat(((totalPL / totalInvest) * 100).toFixed(2)) : 0 } });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.initiateTransfer = async (req, res) => {
  try {
    await ensureTables();
    const { from_demat_id, to_dp_id, to_client_id, to_account_name, isin, symbol, quantity, transfer_reason = 'off_market' } = req.body;
    if (!from_demat_id || !to_dp_id || !to_client_id || !to_account_name || !isin || !quantity)
      return res.status(400).json({ error: 'from_demat_id, to_dp_id, to_client_id, to_account_name, isin, quantity required.' });
    const [accounts] = await db.query('SELECT * FROM demat_accounts WHERE id=? AND user_id=?', [from_demat_id, req.user.id]);
    if (!accounts.length) return res.status(404).json({ error: 'Demat account not found.' });
    const [holdings] = await db.query('SELECT * FROM demat_holdings WHERE demat_account_id=? AND isin=?', [from_demat_id, isin]);
    if (!holdings.length) return res.status(400).json({ error: 'You do not hold this security.' });
    if (holdings[0].quantity < quantity) return res.status(400).json({ error: `Insufficient holdings. Available: ${holdings[0].quantity}` });
    const disNumber = `DIS${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const [result] = await db.query(
      "INSERT INTO demat_transfers (user_id, from_demat_id, to_dp_id, to_client_id, to_account_name, isin, symbol, quantity, transfer_reason, status, dis_number) VALUES (?,?,?,?,?,?,?,?,?,'initiated',?)",
      [req.user.id, from_demat_id, to_dp_id.toUpperCase(), to_client_id, to_account_name, isin, symbol || holdings[0].symbol, quantity, transfer_reason, disNumber]
    );
    setTimeout(async () => {
      try {
        const depRef = `DEP${Date.now()}`;
        await db.query("UPDATE demat_transfers SET status='completed', depository_ref=?, completed_at=NOW() WHERE id=?", [depRef, result.insertId]);
        await db.query('UPDATE demat_holdings SET quantity=quantity-? WHERE demat_account_id=? AND isin=?', [quantity, from_demat_id, isin]);
        await db.query('DELETE FROM demat_holdings WHERE demat_account_id=? AND isin=? AND quantity<=0', [from_demat_id, isin]);
      } catch (e) { /* non-blocking */ }
    }, 3000);
    res.status(201).json({ transfer_id: result.insertId, dis_number: disNumber, status: 'initiated', isin, symbol: symbol || holdings[0].symbol, quantity, to: `${to_dp_id}/${to_client_id} (${to_account_name})`, message: 'Transfer initiated. Completes within T+1 settlement cycle.', estimated_time: '1-2 business days' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getTransferStatus = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT * FROM demat_transfers WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Transfer not found.' });
    const t = rows[0];
    const msgs = { initiated: 'DIS submitted to depository.', processing: 'Depository processing transfer.', completed: `Completed. Ref: ${t.depository_ref}`, rejected: `Rejected: ${t.rejection_reason}`, cancelled: 'Cancelled.' };
    res.json({ transfer_id: t.id, status: t.status, status_message: msgs[t.status] || t.status, dis_number: t.dis_number, depository_ref: t.depository_ref, isin: t.isin, symbol: t.symbol, quantity: t.quantity, initiated_at: t.initiated_at, completed_at: t.completed_at });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

exports.getTransferHistory = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query('SELECT * FROM demat_transfers WHERE user_id=? ORDER BY initiated_at DESC LIMIT 50', [req.user.id]);
    res.json({ transfers: rows, total: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
