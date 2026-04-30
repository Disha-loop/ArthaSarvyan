const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/docsController');

router.post('/upload',    auth, c.upload.single('document'), c.uploadDoc);
router.get('/',           auth, c.getDocs);
router.post('/:id/sign',  auth, c.signDoc);
router.get('/:id/verify', auth, c.verifyDoc);
router.get('/:id/logs',   auth, c.getDocLogs);

module.exports = router;
