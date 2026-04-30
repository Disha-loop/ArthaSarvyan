const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/taxController');
const ci     = require('../controllers/investmentIntelController');

// ── Live intelligence (requires auth) ────────────────────────────────────────
router.get('/summary',                  auth, c.getTaxSummary);
router.get('/suggestions',              auth, c.getTaxSuggestions);
router.get('/deductions',               auth, c.getDeductions);
router.post('/regime',                  auth, c.switchRegime);
router.post('/rebuild',                 auth, c.rebuildProfile);
router.get('/harvesting-opportunities', auth, ci.getHarvestingOpportunities);

// ── Manual calculator (no auth — free for all) ────────────────────────────────
router.post('/calculate',        c.calculateTax);
router.post('/optimize',         c.optimizeTax);
router.get('/refund-estimator',  c.estimateRefund);

module.exports = router;
