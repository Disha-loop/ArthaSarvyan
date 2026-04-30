const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/remittanceExecutionController');

router.post('/verify', auth, c.kycUpload.fields([
  { name: 'pan_doc',      maxCount: 1 },
  { name: 'passport_doc', maxCount: 1 },
  { name: 'address_doc',  maxCount: 1 },
]), c.submitKyc);
router.get('/status', auth, c.getKycStatus);

module.exports = router;
