const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/automationController');

router.get('/rules',        auth, c.getRules);
router.post('/rules',       auth, c.createRule);
router.post('/toggle',      auth, c.toggleRule);
router.delete('/rules/:id', auth, c.deleteRule);
router.get('/logs',         auth, c.getLogs);

module.exports = router;
