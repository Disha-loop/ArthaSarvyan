const router  = require('express').Router();
const auth    = require('../middleware/auth');
const c       = require('../controllers/maintenanceController');

router.post('/add',                  auth, c.add);
router.get('/dashboard',             auth, c.dashboard);
router.get('/breakdown/:month',      auth, c.breakdown);
router.put('/profile',               auth, c.updateProfile);
router.post('/parse-bill',           auth, c.billUpload.single('bill'), c.parseBill);
router.get('/last-template',         auth, c.lastTemplate);

module.exports = router;
