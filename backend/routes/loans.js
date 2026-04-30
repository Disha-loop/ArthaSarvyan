const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/loanController');

router.get('/context',        auth, c.getContext);
router.get('/schemes',        auth, c.getSchemes);
router.get('/decision',       auth, c.getDecision);
router.post('/calculate',     auth, c.calculate);
router.post('/chat',          auth, c.chat);
router.get('/chat/history',   auth, c.getChatHistory);
router.post('/vs-sip',        auth, c.loanVsSIP);
router.get('/health-score',   auth, c.getLoanHealthScore);
router.post('/decode-clause', auth, c.decodeClause);

module.exports = router;
