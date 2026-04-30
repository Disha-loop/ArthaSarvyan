'use strict';
/**
 * FINLIFE — Automation Controller
 *
 * GET  /api/automation/rules       — list all rules
 * POST /api/automation/rules       — create custom rule
 * POST /api/automation/toggle      — enable/disable rule
 * DELETE /api/automation/rules/:id — delete rule
 * GET  /api/automation/logs        — recent automation logs
 */

const db = require('../config/db');
const { evaluateRules, ensureTables, seedDefaultRules } = require('../services/automationService');

// ─── GET /api/automation/rules ────────────────────────────────────────────────
exports.getRules = async (req, res) => {
  try {
    await ensureTables();
    await seedDefaultRules(req.user.id);

    const [rules] = await db.query(
      `SELECT * FROM automation_rules WHERE user_id=? ORDER BY is_active DESC, created_at DESC`,
      [req.user.id]
    );

    const [stats] = await db.query(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN reject_count >= 5 THEN 1 ELSE 0 END) AS auto_disabled
       FROM automation_rules WHERE user_id=?`,
      [req.user.id]
    );

    res.json({
      rules: rules.map(r => ({
        ...r,
        condition_json: typeof r.condition_json === 'string'
          ? JSON.parse(r.condition_json) : r.condition_json,
      })),
      stats: {
        total:         parseInt(stats[0]?.total || 0),
        active:        parseInt(stats[0]?.active || 0),
        auto_disabled: parseInt(stats[0]?.auto_disabled || 0),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/automation/rules ───────────────────────────────────────────────
exports.createRule = async (req, res) => {
  try {
    await ensureTables();
    const { rule_type, title, condition_json, action_type } = req.body;

    if (!rule_type || !title || !condition_json || !action_type)
      return res.status(400).json({ error: 'rule_type, title, condition_json, action_type required.' });

    const validTypes = ['low_balance','high_spending','unused_subscription','tax_saving','fraud_detected'];
    if (!validTypes.includes(rule_type))
      return res.status(400).json({ error: `rule_type must be one of: ${validTypes.join(', ')}` });

    const validActions = ['notify','create_decision','auto_execute'];
    if (!validActions.includes(action_type))
      return res.status(400).json({ error: `action_type must be one of: ${validActions.join(', ')}` });

    const [result] = await db.query(
      `INSERT INTO automation_rules (user_id, rule_type, title, condition_json, action_type)
       VALUES (?,?,?,?,?)`,
      [req.user.id, rule_type, title, JSON.stringify(condition_json), action_type]
    );

    res.status(201).json({
      message: 'Automation rule created.',
      rule_id: result.insertId,
      rule_type, title, action_type,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/automation/toggle ──────────────────────────────────────────────
exports.toggleRule = async (req, res) => {
  try {
    await ensureTables();
    const { rule_id, is_active } = req.body;

    if (!rule_id || is_active === undefined)
      return res.status(400).json({ error: 'rule_id and is_active required.' });

    const [rows] = await db.query(
      'SELECT * FROM automation_rules WHERE id=? AND user_id=?',
      [rule_id, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Rule not found.' });

    await db.query(
      'UPDATE automation_rules SET is_active=? WHERE id=?',
      [is_active ? 1 : 0, rule_id]
    );

    res.json({
      message: `Rule ${is_active ? 'enabled' : 'disabled'}.`,
      rule_id, is_active: !!is_active,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── DELETE /api/automation/rules/:id ─────────────────────────────────────────
exports.deleteRule = async (req, res) => {
  try {
    await ensureTables();
    const ruleId = parseInt(req.params.id);

    const [rows] = await db.query(
      'SELECT * FROM automation_rules WHERE id=? AND user_id=?',
      [ruleId, req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Rule not found.' });

    await db.query('DELETE FROM automation_rules WHERE id=?', [ruleId]);

    res.json({ message: 'Rule deleted.', rule_id: ruleId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/automation/logs ─────────────────────────────────────────────────
exports.getLogs = async (req, res) => {
  try {
    await ensureTables();
    const { limit = 50 } = req.query;

    const [logs] = await db.query(
      `SELECT al.*, ar.title AS rule_title, ar.rule_type
       FROM automation_logs al
       JOIN automation_rules ar ON ar.id = al.rule_id
       WHERE al.user_id=?
       ORDER BY al.created_at DESC
       LIMIT ?`,
      [req.user.id, parseInt(limit)]
    );

    const [stats] = await db.query(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status='success' THEN 1 ELSE 0 END) AS success,
         SUM(CASE WHEN status='failed'  THEN 1 ELSE 0 END) AS failed
       FROM automation_logs WHERE user_id=?`,
      [req.user.id]
    );

    res.json({
      logs: logs.map(l => ({
        ...l,
        trigger_data: typeof l.trigger_data === 'string'
          ? JSON.parse(l.trigger_data) : l.trigger_data,
      })),
      stats: {
        total:   parseInt(stats[0]?.total || 0),
        success: parseInt(stats[0]?.success || 0),
        failed:  parseInt(stats[0]?.failed || 0),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

module.exports = exports;
