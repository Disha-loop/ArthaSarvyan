const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/dematController');

router.post('/link-account',    auth, c.linkAccount);
router.get('/accounts',         auth, c.getAccounts);
router.get('/holdings',         auth, c.getHoldings);
router.post('/transfer',        auth, c.initiateTransfer);
router.get('/status/:id',       auth, c.getTransferStatus);
router.get('/transfers',        auth, c.getTransferHistory);

module.exports = router;
