const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/authController');

router.post('/register',         c.register);
router.post('/login',            c.login);
router.post('/admin/register',   c.adminRegister);
router.post('/admin/login',      c.adminLogin);
router.get('/profile',           auth, c.getProfile);
router.put('/profile',           auth, c.updateProfile);
router.put('/email',             auth, c.updateEmail);
router.put('/password',          auth, c.changePassword);
router.post('/forgot-password',  c.forgotPassword);
router.post('/verify-otp',       c.verifyOtpAndReset);
router.post('/upload-avatar',    auth, c.uploadAvatar);
router.get('/login-history',     auth, c.getLoginHistory);
router.post('/update-session-location', auth, c.updateSessionLocation);
router.post('/send-plus-welcome', c.sendPlusWelcomeEmail);

module.exports = router;
