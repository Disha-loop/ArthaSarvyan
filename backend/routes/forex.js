const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/forexController');

router.post('/calculate', auth, c.calculate);
router.post('/save',      auth, c.save);
router.get('/history',    auth, c.history);

module.exports = router;
