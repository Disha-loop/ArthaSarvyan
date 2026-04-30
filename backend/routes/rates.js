const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/remittanceExecutionController');

router.get('/live',    auth, c.getLiveRates);
router.get('/history', auth, c.getRateHistory);

module.exports = router;
