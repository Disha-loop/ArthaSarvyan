const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/chatbotController');
const memory = require('../utils/memoryService');
const db = require('../config/db');

router.post('/message', auth, c.sendMessage);
router.get('/history',  auth, c.getHistory);

// ── Memory routes ──
// GET /api/chatbot/memory — fetch all memory for current user
router.get('/memory', auth, async (req, res) => {
  try {
    const mem = await memory.getMemory(req.user.id);
    res.json(mem);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/chatbot/memory/:key — delete a specific memory entry
router.delete('/memory/:key', auth, async (req, res) => {
  try {
    await db.query(
      'DELETE FROM user_memory WHERE user_id=? AND mem_key=?',
      [req.user.id, req.params.key]
    );
    res.json({ message: 'Memory entry deleted.' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/chatbot/memory — manually add a fact
router.post('/memory', auth, async (req, res) => {
  try {
    const { key, value } = req.body;
    if (!key || !value) return res.status(400).json({ error: 'key and value required.' });
    await memory.upsertMemory(req.user.id, 'fact', key, value, 'both', 1.0);
    res.json({ message: 'Memory saved.' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
