const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/walletController');

router.get('/summary',              auth, c.summary);
router.put('/:id/balance',          auth, c.setBalance);
router.put('/:id/settings',         auth, c.updateSettings);

module.exports = router;
