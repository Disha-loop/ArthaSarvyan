const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/investmentIntelController');

router.post('/targets',              auth, c.setTargets);
router.get('/analyze',               auth, c.analyzePortfolio);
router.get('/rebalance-suggestions', auth, c.getRebalanceSuggestions);

module.exports = router;
