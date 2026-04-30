const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/decisionController');

router.get('/',                  auth, c.getDecisions);
router.post('/rebuild',          auth, c.rebuildDecisions);
router.post('/auto-execute',     auth, c.autoExecute);
router.post('/:id/accept',       auth, c.acceptDecision);
router.post('/:id/reject',       auth, c.rejectDecision);

module.exports = router;
