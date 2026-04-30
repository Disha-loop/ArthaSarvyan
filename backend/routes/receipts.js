const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/receiptController');

router.post('/upload',      auth, c.upload.single('receipt'), c.uploadReceipt);
router.get('/',             auth, c.getReceipts);
router.post('/:id/confirm', auth, c.confirmReceipt);
router.post('/:id/correct', auth, c.correctReceipt);
router.delete('/:id',       auth, c.deleteReceipt);

module.exports = router;
