const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/bankController');

router.get('/supported',        c.getSupportedBanks);
router.get('/accounts',         auth, c.getAccounts);
router.post('/accounts',        auth, c.addAccount);
router.put('/accounts/:id/primary', auth, c.setPrimary);
router.delete('/accounts/:id',  auth, c.deleteAccount);

module.exports = router;
