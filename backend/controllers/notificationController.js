const db = require('../config/db');

// GET /api/notifications
exports.getNotifications = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50', [req.user.id]);
    const [unread] = await db.query('SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND is_read=0', [req.user.id]);
    res.json({ notifications: rows, unread_count: unread[0].count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// PUT /api/notifications/:id/read
exports.markRead = async (req, res) => {
  try {
    await db.query('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Marked as read.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// PUT /api/notifications/read-all
exports.markAllRead = async (req, res) => {
  try {
    await db.query('UPDATE notifications SET is_read=1 WHERE user_id=?', [req.user.id]);
    res.json({ message: 'All notifications marked as read.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// Internal helper — used by other controllers
exports.createNotification = async (userId, title, message, type = 'general', priority = 'medium', action_url = null) => {
  try {
    await db.query(
      `INSERT INTO notifications (user_id, title, message, type, priority, action_url) VALUES (?,?,?,?,?,?)`,
      [userId, title, message, type, priority, action_url]
    );
  } catch (err) {
    console.error('Notification creation failed:', err.message);
  }
};
