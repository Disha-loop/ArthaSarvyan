const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/stockController');

router.get('/market',            c.getMarketOverview);
router.get('/ipo',               auth, c.getIPOs);
router.get('/watchlist',         auth, c.getWatchlist);
router.post('/watchlist',        auth, c.addToWatchlist);
router.delete('/watchlist/:symbol', auth, c.removeFromWatchlist);
router.get('/quote/:symbol',     c.getQuote);

module.exports = router;
