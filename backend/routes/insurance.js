const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/insuranceController');

const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage() });

// ── Existing endpoints ────────────────────────────────────────────────────────
router.post('/',             auth, c.addPolicy);
router.get('/',              auth, c.getPolicies);
router.get('/analysis',      auth, c.getAnalysis);
router.get('/gap-analysis',  auth, c.getGapAnalysis);
router.delete('/:id',        auth, c.deletePolicy);

router.post('/analyze-document',  auth, upload.single('document'), c.analyzeDocument);
router.post('/chat-policy',       auth, c.chatPolicy);
router.post('/compare-documents', auth, upload.fields([{ name: 'document1', maxCount: 1 }, { name: 'document2', maxCount: 1 }]), c.compareDocuments);

// ── New: Insurer API sync, renewal alerts, providers ─────────────────────────
router.post('/sync-policies',  auth, c.syncPolicies);
router.get('/renewal-alerts',  auth, c.getRenewalAlerts);
router.get('/providers',       auth, c.getProviders);

module.exports = router;
