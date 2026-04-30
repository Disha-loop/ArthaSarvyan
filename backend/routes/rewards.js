const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/rewardController');

router.post('/',              auth, c.addReward);
router.post('/track',         auth, c.trackReward);
router.get('/',               auth, c.getRewards);
router.get('/dashboard',      auth, c.getDashboard);
router.get('/summary',        auth, c.getSummary);
router.put('/:id/redeem',     auth, c.redeemReward);
router.post('/redeem',        auth, c.redeemRewardWithOption);
router.get('/suggestions',    auth, c.getSuggestions);
router.post('/cashback-calc', auth, c.calcCashback);
router.delete('/:id',         auth, c.deleteReward);

module.exports = router;