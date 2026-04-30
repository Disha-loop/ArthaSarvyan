const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/dashboardController');

router.get('/snapshot', auth, c.getSnapshot);

module.exports = router;
