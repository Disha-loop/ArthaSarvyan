const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/investmentIntelController');

router.get('/nav',     auth, c.getMFNav);
router.get('/history', auth, c.getMFHistory);
router.get('/search',  auth, c.searchMF);

module.exports = router;
