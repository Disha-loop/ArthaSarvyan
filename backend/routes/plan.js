const router  = require('express').Router();
const auth    = require('../middleware/auth');
const c       = require('../controllers/planController');

router.get('/current',        auth, c.getCurrentPlan);
router.get('/all',            auth, c.getAllPlans);
router.post('/order',         auth, c.createPlanOrder);
router.post('/verify',        auth, c.verifyPlanPayment);
router.post('/submit-upi',    auth, c.submitUpiPayment);
router.post('/upgrade',       auth, c.upgradePlan);       // admin/testing only
router.get('/check/:feature', auth, c.checkFeature);

module.exports = router;
