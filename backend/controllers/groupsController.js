'use strict';
/**
 * FINLIFE — Group Expense Splitting Controller
 *
 * POST /api/groups                — create group
 * GET  /api/groups                — list user's groups
 * POST /api/groups/:id/members    — add member
 * POST /api/groups/:id/expense    — add shared expense
 * GET  /api/groups/:id/balance    — who owes whom (simplified)
 * POST /api/groups/:id/settle     — record settlement payment
 * GET  /api/groups/:id/history    — expense + settlement history
 */

const db = require('../config/db');
const { simplifyDebts } = require('../services/debtSimplifierService');

// ─── Ensure tables ────────────────────────────────────────────────────────────
let _ready = false;
const ensureTables = async () => {
  if (_ready) return;

  await db.query(`
    CREATE TABLE IF NOT EXISTS groups_table (
      id          INT AUTO_INCREMENT PRIMARY KEY,
      creator_id  INT NOT NULL,
      group_name  VARCHAR(200) NOT NULL,
      description TEXT DEFAULT NULL,
      created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_grp_creator (creator_id),
      FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS group_members (
      id         INT AUTO_INCREMENT PRIMARY KEY,
      group_id   INT NOT NULL,
      user_id    INT DEFAULT NULL,
      name       VARCHAR(100) NOT NULL,
      phone      VARCHAR(15)  DEFAULT NULL,
      email      VARCHAR(150) DEFAULT NULL,
      is_active  TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_grp_user (group_id, user_id),
      INDEX idx_gm_group (group_id),
      FOREIGN KEY (group_id) REFERENCES groups_table(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id)  REFERENCES users(id)        ON DELETE SET NULL
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS group_expenses (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      group_id      INT NOT NULL,
      paid_by_user_id INT DEFAULT NULL,
      paid_by_name  VARCHAR(100) NOT NULL,
      description   VARCHAR(300) NOT NULL,
      total_amount  DECIMAL(12,2) NOT NULL,
      split_type    ENUM('equal','custom') NOT NULL DEFAULT 'equal',
      splits_json   JSON NOT NULL,
      expense_date  DATE NOT NULL,
      created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ge_group (group_id),
      FOREIGN KEY (group_id)        REFERENCES groups_table(id) ON DELETE CASCADE,
      FOREIGN KEY (paid_by_user_id) REFERENCES users(id)        ON DELETE SET NULL
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS group_settlements (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      group_id      INT NOT NULL,
      from_user_id  INT DEFAULT NULL,
      from_name     VARCHAR(100) NOT NULL,
      to_user_id    INT DEFAULT NULL,
      to_name       VARCHAR(100) NOT NULL,
      amount        DECIMAL(12,2) NOT NULL,
      settled_date  DATE NOT NULL,
      notes         VARCHAR(300) DEFAULT NULL,
      created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_gs_group (group_id),
      FOREIGN KEY (group_id)     REFERENCES groups_table(id) ON DELETE CASCADE,
      FOREIGN KEY (from_user_id) REFERENCES users(id)        ON DELETE SET NULL,
      FOREIGN KEY (to_user_id)   REFERENCES users(id)        ON DELETE SET NULL
    )
  `).catch(() => {});

  _ready = true;
};

// ─── POST /api/groups ─────────────────────────────────────────────────────────
exports.createGroup = async (req, res) => {
  try {
    await ensureTables();
    const { group_name, description } = req.body;
    if (!group_name) return res.status(400).json({ error: 'group_name required.' });

    const [result] = await db.query(
      'INSERT INTO groups_table (creator_id, group_name, description) VALUES (?,?,?)',
      [req.user.id, group_name, description || null]
    );

    // Auto-add creator as first member
    await db.query(
      'INSERT INTO group_members (group_id, user_id, name) VALUES (?,?,?)',
      [result.insertId, req.user.id, req.user.full_name || 'You']
    ).catch(() => {});

    res.status(201).json({
      group_id:   result.insertId,
      group_name,
      message:    'Group created. Add members to start splitting expenses.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/groups ──────────────────────────────────────────────────────────
exports.getGroups = async (req, res) => {
  try {
    await ensureTables();
    const [rows] = await db.query(
      `SELECT g.*, COUNT(gm.id) AS member_count
       FROM groups_table g
       LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.is_active=1
       WHERE g.creator_id=?
       GROUP BY g.id
       ORDER BY g.created_at DESC`,
      [req.user.id]
    );
    res.json({ groups: rows, total: rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/groups/:id/members ────────────────────────────────────────────
exports.addMember = async (req, res) => {
  try {
    await ensureTables();
    const groupId = parseInt(req.params.id);
    const { user_id, name, phone, email } = req.body;
    if (!name) return res.status(400).json({ error: 'name required.' });

    // Verify group belongs to user
    const [groups] = await db.query(
      'SELECT id FROM groups_table WHERE id=? AND creator_id=?',
      [groupId, req.user.id]
    );
    if (!groups.length) return res.status(404).json({ error: 'Group not found.' });

    const [result] = await db.query(
      'INSERT INTO group_members (group_id, user_id, name, phone, email) VALUES (?,?,?,?,?)',
      [groupId, user_id || null, name, phone || null, email || null]
    );

    res.status(201).json({ member_id: result.insertId, name });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/groups/:id/expense ────────────────────────────────────────────
exports.addExpense = async (req, res) => {
  try {
    await ensureTables();
    const groupId = parseInt(req.params.id);
    const { paid_by_user_id, paid_by_name, description, total_amount, split_type, splits, expense_date } = req.body;

    if (!paid_by_name || !description || !total_amount || !splits || !Array.isArray(splits))
      return res.status(400).json({ error: 'paid_by_name, description, total_amount, splits[] required.' });

    // Verify group
    const [groups] = await db.query(
      'SELECT id FROM groups_table WHERE id=? AND creator_id=?',
      [groupId, req.user.id]
    );
    if (!groups.length) return res.status(404).json({ error: 'Group not found.' });

    const [result] = await db.query(
      `INSERT INTO group_expenses
         (group_id, paid_by_user_id, paid_by_name, description, total_amount,
          split_type, splits_json, expense_date)
       VALUES (?,?,?,?,?,?,?,?)`,
      [groupId, paid_by_user_id || null, paid_by_name, description,
       total_amount, split_type || 'equal', JSON.stringify(splits),
       expense_date || new Date().toISOString().split('T')[0]]
    );

    res.status(201).json({
      expense_id:  result.insertId,
      message:     'Expense added. Check balance to see who owes whom.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/groups/:id/balance ─────────────────────────────────────────────
exports.getBalance = async (req, res) => {
  try {
    await ensureTables();
    const groupId = parseInt(req.params.id);

    // Verify group
    const [groups] = await db.query(
      'SELECT id FROM groups_table WHERE id=? AND creator_id=?',
      [groupId, req.user.id]
    );
    if (!groups.length) return res.status(404).json({ error: 'Group not found.' });

    // Get members
    const [members] = await db.query(
      'SELECT user_id, name FROM group_members WHERE group_id=? AND is_active=1',
      [groupId]
    );

    // Get expenses
    const [expenses] = await db.query(
      'SELECT paid_by_user_id, splits_json FROM group_expenses WHERE group_id=?',
      [groupId]
    );

    const expensesFormatted = expenses.map(e => ({
      paid_by_user_id: e.paid_by_user_id,
      splits: typeof e.splits_json === 'string' ? JSON.parse(e.splits_json) : e.splits_json,
    }));

    // Get settlements
    const [settlements] = await db.query(
      'SELECT from_user_id, to_user_id, amount FROM group_settlements WHERE group_id=?',
      [groupId]
    );

    // Apply settlements to expenses (subtract settled amounts)
    for (const settle of settlements) {
      expensesFormatted.push({
        paid_by_user_id: settle.to_user_id,
        splits: [{ user_id: settle.from_user_id, amount: settle.amount }],
      });
    }

    // Simplify debts
    const simplified = simplifyDebts(members, expensesFormatted);

    res.json({
      group_id:    groupId,
      members,
      settlements: simplified,
      total_transactions_needed: simplified.length,
      message: simplified.length === 0
        ? '✅ All settled! No one owes anyone.'
        : `${simplified.length} payment(s) needed to settle all debts.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/groups/:id/settle ─────────────────────────────────────────────
exports.recordSettlement = async (req, res) => {
  try {
    await ensureTables();
    const groupId = parseInt(req.params.id);
    const { from_user_id, from_name, to_user_id, to_name, amount, settled_date, notes } = req.body;

    if (!from_name || !to_name || !amount)
      return res.status(400).json({ error: 'from_name, to_name, amount required.' });

    // Verify group
    const [groups] = await db.query(
      'SELECT id FROM groups_table WHERE id=? AND creator_id=?',
      [groupId, req.user.id]
    );
    if (!groups.length) return res.status(404).json({ error: 'Group not found.' });

    const [result] = await db.query(
      `INSERT INTO group_settlements
         (group_id, from_user_id, from_name, to_user_id, to_name, amount, settled_date, notes)
       VALUES (?,?,?,?,?,?,?,?)`,
      [groupId, from_user_id || null, from_name, to_user_id || null, to_name,
       amount, settled_date || new Date().toISOString().split('T')[0], notes || null]
    );

    res.json({
      settlement_id: result.insertId,
      message:       `₹${parseFloat(amount).toLocaleString('en-IN')} settlement recorded from ${from_name} to ${to_name}.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/groups/:id/history ─────────────────────────────────────────────
exports.getHistory = async (req, res) => {
  try {
    await ensureTables();
    const groupId = parseInt(req.params.id);

    const [expenses] = await db.query(
      'SELECT * FROM group_expenses WHERE group_id=? ORDER BY expense_date DESC',
      [groupId]
    );

    const [settlements] = await db.query(
      'SELECT * FROM group_settlements WHERE group_id=? ORDER BY settled_date DESC',
      [groupId]
    );

    res.json({
      expenses:    expenses.map(e => ({
        ...e,
        splits_json: typeof e.splits_json === 'string' ? JSON.parse(e.splits_json) : e.splits_json,
      })),
      settlements,
      total_expenses:    expenses.length,
      total_settlements: settlements.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
