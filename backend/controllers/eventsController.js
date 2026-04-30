'use strict';
/**
 * FINLIFE — Calendar Events & Expense Prediction Controller
 *
 * POST /api/events/sync        — sync from calendar (mock Google Calendar)
 * GET  /api/events             — list user's events
 * POST /api/events             — manually add event
 * GET  /api/events/predictions — expense predictions for upcoming events
 * DELETE /api/events/:id       — delete event
 */

const db = require('../config/db');
const { fetchCalendarEvents, detectEventType, predictExpenses } = require('../services/calendarService');

// ─── Ensure tables ────────────────────────────────────────────────────────────
let _ready = false;
const ensureTables = async () => {
  if (_ready) return;

  await db.query(`
    CREATE TABLE IF NOT EXISTS events (
      id            INT AUTO_INCREMENT PRIMARY KEY,
      user_id       INT NOT NULL,
      external_id   VARCHAR(200) DEFAULT NULL,
      title         VARCHAR(200) NOT NULL,
      event_type    ENUM('wedding','birthday','anniversary','festival','trip','housewarming','baby_shower','other') NOT NULL DEFAULT 'other',
      event_date    DATE NOT NULL,
      location      VARCHAR(200) DEFAULT NULL,
      description   TEXT DEFAULT NULL,
      source        ENUM('manual','google_calendar','mock') DEFAULT 'manual',
      created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_ext (user_id, external_id),
      INDEX idx_ev_user_date (user_id, event_date),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  await db.query(`
    CREATE TABLE IF NOT EXISTS event_expense_predictions (
      id                   INT AUTO_INCREMENT PRIMARY KEY,
      user_id              INT NOT NULL,
      event_id             INT NOT NULL,
      predicted_categories JSON NOT NULL,
      budget_min           DECIMAL(12,2) NOT NULL DEFAULT 0,
      budget_max           DECIMAL(12,2) NOT NULL DEFAULT 0,
      suggested_budget     DECIMAL(12,2) NOT NULL DEFAULT 0,
      days_until           INT NOT NULL DEFAULT 0,
      alert_level          ENUM('low','medium','high','critical') DEFAULT 'medium',
      created_at           TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_pred_event (user_id, event_id),
      FOREIGN KEY (user_id)  REFERENCES users(id)  ON DELETE CASCADE,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    )
  `).catch(() => {});

  _ready = true;
};

// ─── POST /api/events/sync ────────────────────────────────────────────────────
exports.syncEvents = async (req, res) => {
  try {
    await ensureTables();
    const { access_token } = req.body; // optional real token

    const calEvents = await fetchCalendarEvents(req.user.id, access_token);

    let synced = 0, skipped = 0;
    const syncedItems = [];

    for (const ev of calEvents) {
      const eventType = ev.event_type || detectEventType(ev.title, ev.description);

      try {
        const [result] = await db.query(
          `INSERT INTO events (user_id, external_id, title, event_type, event_date, location, description, source)
           VALUES (?,?,?,?,?,?,?,'mock')
           ON DUPLICATE KEY UPDATE
             title=VALUES(title), event_type=VALUES(event_type),
             event_date=VALUES(event_date), location=VALUES(location)`,
          [req.user.id, ev.external_id, ev.title, eventType,
           ev.event_date, ev.location || null, ev.description || null]
        );

        if (result.affectedRows > 0) {
          synced++;
          syncedItems.push({ title: ev.title, event_type: eventType, event_date: ev.event_date });
        } else {
          skipped++;
        }
      } catch (e) {
        skipped++;
      }
    }

    res.json({
      message: `Synced ${synced} event(s) from calendar.`,
      synced, skipped,
      events: syncedItems,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/events ──────────────────────────────────────────────────────────
exports.getEvents = async (req, res) => {
  try {
    await ensureTables();
    const { upcoming_only } = req.query;

    let query = 'SELECT * FROM events WHERE user_id=?';
    const params = [req.user.id];
    if (upcoming_only === 'true') {
      query += ' AND event_date >= CURDATE()';
    }
    query += ' ORDER BY event_date ASC';

    const [rows] = await db.query(query, params);
    res.json({ events: rows, total: rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── POST /api/events ─────────────────────────────────────────────────────────
exports.addEvent = async (req, res) => {
  try {
    await ensureTables();
    const { title, event_type, event_date, location, description } = req.body;
    if (!title || !event_date)
      return res.status(400).json({ error: 'title and event_date required.' });

    const detectedType = event_type || detectEventType(title, description);

    const [result] = await db.query(
      `INSERT INTO events (user_id, title, event_type, event_date, location, description, source)
       VALUES (?,?,?,?,?,?,'manual')`,
      [req.user.id, title, detectedType, event_date, location || null, description || null]
    );

    res.status(201).json({
      id:         result.insertId,
      title,
      event_type: detectedType,
      event_date,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── GET /api/events/predictions ─────────────────────────────────────────────
exports.getPredictions = async (req, res) => {
  try {
    await ensureTables();

    // Get upcoming events (next 90 days)
    const [events] = await db.query(
      `SELECT * FROM events
       WHERE user_id=? AND event_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 90 DAY)
       ORDER BY event_date ASC`,
      [req.user.id]
    );

    const [userRows] = await db.query('SELECT monthly_income FROM users WHERE id=?', [req.user.id]);
    const income = parseFloat(userRows[0]?.monthly_income || 0);

    const predictions = [];
    let totalBudgetNeeded = 0;

    for (const ev of events) {
      const pred = predictExpenses(ev, income);
      totalBudgetNeeded += pred.suggested_budget;

      // Upsert prediction
      await db.query(
        `INSERT INTO event_expense_predictions
           (user_id, event_id, predicted_categories, budget_min, budget_max,
            suggested_budget, days_until, alert_level)
         VALUES (?,?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE
           predicted_categories=VALUES(predicted_categories),
           budget_min=VALUES(budget_min), budget_max=VALUES(budget_max),
           suggested_budget=VALUES(suggested_budget),
           days_until=VALUES(days_until), alert_level=VALUES(alert_level)`,
        [req.user.id, ev.id, JSON.stringify(pred.predicted_categories),
         pred.budget_range.min, pred.budget_range.max,
         pred.suggested_budget, pred.days_until, pred.alert_level]
      );

      if (pred.should_alert) {
        // In-app notification (deduped)
        const title = `💰 Budget for ${ev.title} in ${pred.days_until} day(s)`;
        const [existing] = await db.query(
          'SELECT id FROM notifications WHERE user_id=? AND title=? AND DATE(created_at)=CURDATE()',
          [req.user.id, title]
        );
        if (!existing.length) {
          await db.query(
            `INSERT INTO notifications (user_id, title, message, type, priority, action_url)
             VALUES (?,?,?,?,?,?)`,
            [req.user.id, title,
             `${ev.title} is in ${pred.days_until} day(s). Suggested budget: ₹${pred.suggested_budget.toLocaleString('en-IN')}. Categories: ${pred.predicted_categories.join(', ')}.`,
             'general', pred.alert_level === 'critical' ? 'high' : 'medium', '/pages/transactions.html']
          ).catch(() => {});
        }
      }

      predictions.push({ event: ev, prediction: pred });
    }

    res.json({
      predictions,
      total_events:        events.length,
      total_budget_needed: Math.round(totalBudgetNeeded),
      summary: predictions
        .filter(p => p.prediction.should_alert)
        .map(p => ({
          event:           p.event.title,
          days_until:      p.prediction.days_until,
          suggested_budget: p.prediction.suggested_budget,
          alert_level:     p.prediction.alert_level,
        })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ─── DELETE /api/events/:id ───────────────────────────────────────────────────
exports.deleteEvent = async (req, res) => {
  try {
    await ensureTables();
    await db.query('DELETE FROM events WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Event deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
