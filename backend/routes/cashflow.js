const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/cashFlowController');

router.get('/projection',  auth, c.getProjection);
router.get('/analysis',    auth, c.getAnalysis);
router.get('/forecast',    auth, c.getForecast);
router.get('/summary',     auth, c.getSummary);
router.get('/alerts',      auth, c.getAlerts);
router.get('/simulate',    auth, c.simulate);
router.post('/scenario',   auth, c.runScenario);
router.post('/set-income', auth, c.setIncome);
router.post('/what-if',    auth, c.whatIf);

module.exports = router;
