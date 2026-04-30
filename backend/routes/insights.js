const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/insightController');

router.get('/', auth, c.getInsights);

module.exports = router;
