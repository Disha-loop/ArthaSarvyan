const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/bankTransferController');
const bs     = require('../controllers/bankSyncController');

// ── Account linking (AA framework) ───────────────────────────────────────────
router.post('/link-account',        auth, bs.linkAccount);
router.get('/linked-accounts',      auth, bs.getLinkedAccounts);

// ── Fund transfer ─────────────────────────────────────────────────────────────
router.get('/transfer-modes',       auth, c.getTransferModes);
router.post('/add-beneficiary',     auth, c.addBeneficiary);
router.get('/beneficiaries',        auth, c.getBeneficiaries);
router.delete('/beneficiaries/:id', auth, c.deleteBeneficiary);
router.post('/transfer',            auth, c.initiateTransfer);
router.get('/transfer-status/:id',  auth, c.getTransferStatus);
router.get('/transfers',            auth, c.getTransferHistory);

module.exports = router;
