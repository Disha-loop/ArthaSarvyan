const router    = require('express').Router();
const adminAuth = require('../middleware/adminAuth');
const c         = require('../controllers/adminController');

// ── Public (no auth) ──────────────────────────────────────────────────────────
router.post('/register', c.register);
router.post('/login',    c.login);

// ── Protected (admin JWT required) ───────────────────────────────────────────
router.get('/requests',        adminAuth, c.getAllRequests);
router.post('/approve/:id',    adminAuth, c.approveRequest);
router.post('/reject/:id',     adminAuth, c.rejectRequest);
router.get('/activity-log',    adminAuth, c.getActivityLog);
router.get('/stats',           adminAuth, c.getStats);

module.exports = router;
