'use strict';
/**
 * FINLIFE — Financial Decision Controller
 *
 * GET  /api/decisions              — all suggested decisions, ranked by priority
 * POST /api/decisions/:id/accept   — mark accepted
 * POST /api/decisions/:id/reject   — mark rejected
 * POST /api/decisions/auto-execute — run all safe auto-executable decisions
 * POST /api/decisions/rebuild      — force-rebuild decisions from latest data
 */

const db = require('../config/db');
const { runDecisionEngine, ensureTable } = require('../services/decisionEngineService');

// ─── GET /api/decisions ───────────────────────────────────────────────────────
exports.getDecisions = async (req, res) => {
  try {
    await ensureTable();
    const userId = req.user.id;
    const { status = 'suggested', type, limit = 20 } = req.query;

    // Rebuild if no decisions today
    const [todayCount] = await db.query(
      `SELECT COUNT(*) AS cnt FROM financial_decisions
       WHERE user_id=? AND DATE(created_at)=CURDATE()`,
      [userId]
    );
    if (parseInt(todayCount[0]?.cnt || 0) === 0) {
      await runDecisionEngine(userId);
    }

    let query = `
      SELECT * FROM financial_decisions
      WHERE user_id=? AND status=?`;
    const params = [userId, status];

    if (type) { query += ' AND decision_type=?'; params.push(type); }
    query += ' ORDER BY priority_score DESC, created_at DESC LIMIT ?';
    params.push(parseInt(limit));

    const [rows] = await db.query(query, params);

    // Summary stats
    const [stats] = await db.query(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status='suggested' THEN 1 ELSE 0 END) AS pending,
         SUM(CASE WHEN urgency='critical' THEN 1 ELSE 0 END) AS critical,
         SUM(CASE WHEN urgency='high'     THEN 1 ELSE 0 END) AS high_urgency,
         SUM(CASE WHEN auto_executable=1 AND status='suggested' THEN 1 ELSE 0 END) AS auto_executable,
         COALESCE(SUM(CASE WHEN status='suggested' THEN impact_amount ELSE 0 END),0) AS total_potential_impact
       FROM financial_decisions WHERE user_id=?`,
      [userId]
    );

    res.json({
      decisions: rows.map(r => ({
        ...r,
        impact_amount:   parseFloat(r.impact_amount),
        priority_score:  parseFloat(r.priority_score),
      })),
      stats: {
        total:                parseInt(stats[0]?.total || 0),
        pending:              parseInt(stats[0]?.pending || 0),
        critical:             parseInt(stats[0]?.critical || 0),
        high_urgency:         parseInt(stats[0]?.high_urgency || 0),
        auto_executable:      parseInt(stats[0]?.auto_executable || 0),
        total_potential_impact: Math.round(parseFloat(stats[0]?.total_potential_impact || 0)),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/decisions/:id/accept ──────────────────────────────────────────
exports.acceptDecision = async (req, res) => {
  try {
    await ensureTable();
    const userId = req.user.id;
    const id     = parseInt(req.params.id);

    const [rows] = await db.query(
      'SELECT * FROM financial_decisions WHERE id=? AND user_id=?',
      [id, userId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Decision not found.' });
    if (rows[0].status !== 'suggested')
      return res.status(400).json({ error: `Decision is already ${rows[0].status}.` });

    await db.query(
      "UPDATE financial_decisions SET status='accepted', updated_at=NOW() WHERE id=?",
      [id]
    );

    res.json({
      message: 'Decision accepted.',
      decision_id: id,
      title: rows[0].title,
      impact_amount: parseFloat(rows[0].impact_amount),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/decisions/:id/reject ──────────────────────────────────────────
exports.rejectDecision = async (req, res) => {
  try {
    await ensureTable();
    const userId = req.user.id;
    const id     = parseInt(req.params.id);

    const [rows] = await db.query(
      'SELECT * FROM financial_decisions WHERE id=? AND user_id=?',
      [id, userId]
    );
    if (!rows.length) return res.status(404).json({ error: 'Decision not found.' });
    if (rows[0].status !== 'suggested')
      return res.status(400).json({ error: `Decision is already ${rows[0].status}.` });

    await db.query(
      "UPDATE financial_decisions SET status='rejected', updated_at=NOW() WHERE id=?",
      [id]
    );

    // Rejection learning: increment reject_count on matching automation rule
    await db.query(
      `UPDATE automation_rules
       SET reject_count = reject_count + 1,
           is_active = CASE WHEN reject_count + 1 >= 5 THEN 0 ELSE is_active END
       WHERE user_id=? AND rule_type IN (
         SELECT CASE decision_type
           WHEN 'save_money'          THEN 'low_balance'
           WHEN 'reduce_spending'     THEN 'high_spending'
           WHEN 'cancel_subscription' THEN 'unused_subscription'
           WHEN 'tax_saving'          THEN 'tax_saving'
           WHEN 'fraud_alert_action'  THEN 'fraud_detected'
           ELSE NULL END
         FROM financial_decisions WHERE id=?
       )`,
      [userId, id]
    ).catch(() => {});

    res.json({ message: 'Decision rejected.', decision_id: id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/decisions/auto-execute ────────────────────────────────────────
exports.autoExecute = async (req, res) => {
  try {
    await ensureTable();
    const userId = req.user.id;

    // Only auto-execute safe, low-risk decisions
    const [autoRows] = await db.query(
      `SELECT * FROM financial_decisions
       WHERE user_id=? AND status='suggested' AND auto_executable=1
       ORDER BY priority_score DESC`,
      [userId]
    );

    const executed = [];
    const failed   = [];

    for (const d of autoRows) {
      try {
        // Auto-execute: pause subscription
        if (d.decision_type === 'cancel_subscription' && d.reference_type === 'subscription' && d.reference_id) {
          await db.query(
            'UPDATE subscriptions SET pause_requested=1, pause_request_sent_at=NOW() WHERE id=? AND user_id=?',
            [d.reference_id, userId]
          );
          await db.query(
            "UPDATE financial_decisions SET status='auto_executed', updated_at=NOW() WHERE id=?",
            [d.id]
          );
          executed.push({ id: d.id, title: d.title, action: 'subscription_paused' });
        }
        // Future: add more auto-executable types here
      } catch (execErr) {
        failed.push({ id: d.id, title: d.title, error: execErr.message });
      }
    }

    res.json({
      message: `Auto-executed ${executed.length} decision(s).`,
      executed,
      failed,
      total_eligible: autoRows.length,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/decisions/rebuild ─────────────────────────────────────────────
exports.rebuildDecisions = async (req, res) => {
  try {
    await ensureTable();
    const result = await runDecisionEngine(req.user.id);
    res.json({ message: 'Decision engine rebuilt.', ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
