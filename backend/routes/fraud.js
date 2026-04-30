const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/fraudController');
const { getHighRiskTransactions } = require('../services/fraudScoringService');
const db = require('../config/db');

router.post('/analyze',  auth, c.analyze);
router.get('/history',   auth, c.getHistory);
router.get('/trends',    auth, c.getTrends);
router.post('/confirm',  auth, c.confirmFraud);

// Real-time fraud scores for user's transactions
router.get('/scores', auth, async (req, res) => {
  try {
    const rows = await getHighRiskTransactions(req.user.id, 20);
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Fraud alerts
router.get('/alerts', auth, async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT fa.*, t.amount, t.category, t.decoded_description, t.transaction_date
       FROM fraud_alerts fa
       LEFT JOIN transactions t ON t.id = fa.transaction_id
       WHERE fa.user_id=? ORDER BY fa.created_at DESC LIMIT 20`,
      [req.user.id]
    );
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Mark alert as read
router.put('/alerts/:id/read', auth, async (req, res) => {
  try {
    await db.query('UPDATE fraud_alerts SET is_read=1 WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Alert marked as read.' });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Mark alert as resolved (not fraud)
router.put('/alerts/:id/resolve', auth, async (req, res) => {
  try {
    await db.query('UPDATE fraud_alerts SET is_resolved=1, is_read=1 WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Alert resolved.' });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
