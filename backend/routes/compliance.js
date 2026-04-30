const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/remittanceExecutionController');

router.post('/check',      auth, c.complianceCheck);
router.get('/lrs-status',  auth, c.getLrsStatus);

module.exports = router;
