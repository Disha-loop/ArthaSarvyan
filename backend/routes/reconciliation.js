const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/reconciliationController');

router.get('/available-months',  auth, c.availableMonths);
router.get('/month',             auth, c.getMonth);
router.put('/:id',               auth, c.updateTransaction);
router.post('/bulk-categorize',  auth, c.bulkCategorize);
router.post('/auto-categorize',  auth, c.autoCategorize);
router.get('/export',            auth, c.exportMonth);

module.exports = router;
