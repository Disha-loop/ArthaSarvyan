const db = require('../config/db');

// POST /api/gifts/events
exports.createEvent = async (req, res) => {
  try {
    const { event_name, event_type, event_date, notes } = req.body;
    const [result] = await db.query(
      `INSERT INTO gift_events (user_id, event_name, event_type, event_date, notes) VALUES (?,?,?,?,?)`,
      [req.user.id, event_name, event_type || 'other', event_date, notes || null]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/gifts/events
exports.getEvents = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM gift_events WHERE user_id=? ORDER BY event_date DESC', [req.user.id]);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/gifts/records
exports.addRecord = async (req, res) => {
  try {
    const { event_id, person_name, relationship, phone, direction, amount, gift_type, upi_transaction_id, notes, gift_date } = req.body;
    const [result] = await db.query(
      `INSERT INTO gift_records (event_id, user_id, person_name, relationship, phone, direction, amount, gift_type, upi_transaction_id, notes, gift_date) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [event_id, req.user.id, person_name, relationship || null, phone || null, direction, amount, gift_type || 'cash', upi_transaction_id || null, notes || null, gift_date || null]
    );

    // Update event totals
    const field = direction === 'received' ? 'total_received' : 'total_given';
    await db.query(`UPDATE gift_events SET ${field} = ${field} + ? WHERE id=? AND user_id=?`, [amount, event_id, req.user.id]);

    res.status(201).json({ id: result.insertId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/gifts/records/:event_id
exports.getRecords = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM gift_records WHERE event_id=? AND user_id=? ORDER BY gift_date DESC', [req.params.event_id, req.user.id]);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/gifts/reciprocity
exports.getReciprocity = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT person_name, relationship, phone,
        COUNT(CASE WHEN direction='received' THEN 1 END) AS gifts_received_count,
        SUM(CASE WHEN direction='received' THEN amount ELSE 0 END) AS total_received,
        SUM(CASE WHEN direction='given' THEN amount ELSE 0 END) AS total_given,
        SUM(CASE WHEN direction='received' THEN amount ELSE -amount END) AS balance
       FROM gift_records WHERE user_id=? GROUP BY person_name, relationship, phone ORDER BY balance DESC`,
      [req.user.id]
    );
    const enriched = rows.map(r => {
      const social_score = Math.min(100, Math.floor(50 + (r.total_received / 2000) + (r.gifts_received_count * 5)));
      
      let intelligence_tag = '';
      if (r.balance > 5000) intelligence_tag = 'High-value gifter. Highly recommended to reciprocate generously.';
      else if (r.balance > 0) intelligence_tag = 'You are currently in social debt. Acknowledge at the next event.';
      else if (r.balance < 0) intelligence_tag = 'You are a generous contributor. No immediate social obligation.';
      else intelligence_tag = 'Social ledger is perfectly balanced.';

      return {
        ...r,
        suggested_next_gift: parseFloat((Math.abs(r.balance) * 0.9).toFixed(0)),
        you_owe: r.balance > 0,
        social_score,
        intelligence_tag
      };
    });
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/gifts/analytics
exports.getAnalytics = async (req, res) => {
  try {
    const [topContributors] = await db.query(
      `SELECT person_name, SUM(amount) AS total FROM gift_records WHERE user_id=? AND direction='received' GROUP BY person_name ORDER BY total DESC LIMIT 5`, [req.user.id]
    );
    const [giftTypes] = await db.query(
      `SELECT gift_type, COUNT(*) AS count, SUM(amount) AS total FROM gift_records WHERE user_id=? GROUP BY gift_type`, [req.user.id]
    );
    res.json({ topContributors, giftTypes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/gifts/event-summary/:event_id
exports.getEventSummary = async (req, res) => {
  try {
    const [totals] = await db.query(`SELECT COUNT(*) AS count, SUM(amount) AS total FROM gift_records WHERE event_id=? AND user_id=? AND direction='received'`, [req.params.event_id, req.user.id]);
    const avg = totals[0].count > 0 ? (totals[0].total / totals[0].count) : 0;
    
    const [top3] = await db.query(`SELECT person_name, SUM(amount) AS amount FROM gift_records WHERE event_id=? AND user_id=? AND direction='received' GROUP BY person_name ORDER BY amount DESC LIMIT 3`, [req.params.event_id, req.user.id]);
    
    res.json({ total_received: totals[0].total || 0, average_gift_value: avg, top_contributors: top3 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/gifts/reminders
exports.getReminders = async (req, res) => {
  try {
    const [events] = await db.query(`SELECT * FROM gift_events WHERE user_id=? AND event_date BETWEEN NOW() AND DATE_ADD(NOW(), INTERVAL 30 DAY)`, [req.user.id]);
    const reminders = [];

    for (const e of events) {
      const [contributors] = await db.query(
        `SELECT person_name, SUM(CASE WHEN direction='received' THEN amount ELSE -amount END) AS balance 
         FROM gift_records WHERE user_id=? GROUP BY person_name HAVING balance > 0`,
        [req.user.id]
      );
      
      for (const c of contributors) {
        if (e.event_name.toLowerCase().includes(c.person_name.split(' ')[0].toLowerCase())) {
          reminders.push({
            event_id: e.id,
            event_name: e.event_name,
            person: c.person_name,
            message: `${e.event_name} is coming up. Last time they gave you ₹${c.balance}, so prepare to reciprocate!`
          });
        }
      }
    }
    res.json(reminders);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
