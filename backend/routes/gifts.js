const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/giftController');

router.post('/events',           auth, c.createEvent);
router.get('/events',            auth, c.getEvents);
router.post('/records',          auth, c.addRecord);
router.get('/records/:event_id', auth, c.getRecords);
router.get('/reciprocity',       auth, c.getReciprocity);
router.get('/analytics',         auth, c.getAnalytics);
router.get('/event-summary/:event_id', auth, c.getEventSummary);
router.get('/reminders',         auth, c.getReminders);

module.exports = router;
