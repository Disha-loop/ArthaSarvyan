const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/eventsController');

router.post('/sync',        auth, c.syncEvents);
router.get('/predictions',  auth, c.getPredictions);
router.get('/',             auth, c.getEvents);
router.post('/',            auth, c.addEvent);
router.delete('/:id',       auth, c.deleteEvent);

module.exports = router;
