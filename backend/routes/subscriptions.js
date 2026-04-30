const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/subscriptionController');

router.post('/',              auth, c.addSubscription);
router.get('/',               auth, c.getSubscriptions);
router.post('/detect',        auth, c.detectSubscriptions);
router.get('/dashboard',      auth, c.getDashboard);
router.post('/pause',         auth, c.pauseSubscription);
router.post('/resume',        auth, c.resumeSubscription);
router.get('/summary',        auth, c.getSummary);
router.put('/:id/used',       auth, c.markUsed);
router.get('/:id/pause-letter', auth, c.getPauseLetter);
router.delete('/:id',         auth, c.deleteSubscription);

module.exports = router;