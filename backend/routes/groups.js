const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/groupsController');

router.post('/',                auth, c.createGroup);
router.get('/',                 auth, c.getGroups);
router.post('/:id/members',     auth, c.addMember);
router.post('/:id/expense',     auth, c.addExpense);
router.get('/:id/balance',      auth, c.getBalance);
router.post('/:id/settle',      auth, c.recordSettlement);
router.get('/:id/history',      auth, c.getHistory);

module.exports = router;
