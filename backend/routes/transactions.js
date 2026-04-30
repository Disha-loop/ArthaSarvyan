const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/transactionController');

router.post('/',                    auth, c.addTransaction);
router.get('/',                     auth, c.getTransactions);
router.get('/summary',              auth, c.getSummary);
router.get('/insights',             auth, c.getInsights);
router.get('/monthly-trend',        auth, c.getMonthlyTrend);
router.get('/needs-review',         auth, c.getNeedsReview);
router.post('/backfill-patterns',   auth, c.backfillPatterns);
router.post('/budget',              auth, c.setBudget);
router.get('/budget',               auth, c.getBudgets);
router.delete('/budget/:category',  auth, c.deleteBudget);
router.put('/:id/category',         auth, c.recategorize);
router.delete('/:id',               auth, c.deleteTransaction);

module.exports = router;
