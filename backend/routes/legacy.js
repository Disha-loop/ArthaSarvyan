const router  = require('express').Router();
const auth    = require('../middleware/auth');
const { requireAdmin } = require('../middleware/auth');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const c       = require('../controllers/legacyController');
// Ensure upload directory exists on startup
const uploadDir = path.join(__dirname, '../public/uploads/legacy');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
  console.log('[Legacy] Created upload directory:', uploadDir);
}
// Multer storage config
const storage = multer.diskStorage({
  destination: function(req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function(req, file, cb) {
    const ts  = Date.now();
    const ext = path.extname(file.originalname).toLowerCase();
    const safeName = ts + '-' + file.fieldname + ext;
    cb(null, safeName);
  }
});
const fileFilter = function(req, file, cb) {
  const allowed = ['.pdf', '.jpg', '.jpeg', '.png'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only PDF, JPG, PNG files are allowed.'));
  }
};
const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }
});
const uploadDocs = upload.fields([
  { name: 'death_certificate', maxCount: 1 },
  { name: 'id_proof',          maxCount: 1 }
]);
// Multer error handler wrapper
const handleUpload = function(req, res, next) {
  uploadDocs(req, res, function(err) {
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: 'File upload error: ' + err.message });
    } else if (err) {
      return res.status(400).json({ error: err.message });
    }
    next();
  });
};
// ── Debug upload test (remove in production) ─────────────────────────────────
router.post('/test-upload', handleUpload, function(req, res) {
  res.json({
    body:  req.body,
    files: req.files ? Object.keys(req.files).map(k => ({
      field:    k,
      filename: req.files[k][0].filename,
      size:     req.files[k][0].size,
      path:     req.files[k][0].path
    })) : 'NO FILES'
  });
});
// ── Asset Vault ───────────────────────────────────────────────────────────────
router.post('/assets',        auth, c.addAsset);
router.get('/assets',         auth, c.getAssets);
router.delete('/assets/:id',  auth, c.deleteAsset);
router.get('/nominee-health',      auth, c.getNomineeHealth);
router.get('/nomination-analysis', auth, c.getNominationAnalysis);
// ── Trusted Contacts ──────────────────────────────────────────────────────────
router.post('/contacts', auth, c.addContact);
router.get('/contacts',  auth, c.getContacts);
// ── Emergency Note ────────────────────────────────────────────────────────────
router.post('/emergency-note', auth, c.saveEmergencyNote);
router.get('/emergency-note',  auth, c.getEmergencyNote);
// ── Dead-Man Switch ───────────────────────────────────────────────────────────
router.post('/checkin',          auth, c.checkIn);
router.post('/deadman-settings', auth, c.updateDeadmanSettings);
router.get('/deadman-settings',  auth, c.getDeadmanSettings);
// ── Access Request with document upload (PUBLIC) ──────────────────────────────
router.post('/request-access', handleUpload, c.requestAccess);
// ── Access Request management ─────────────────────────────────────────────────
router.get('/requests',                  auth, c.getAccessRequests);
router.post('/requests/:id/approve',     auth, c.approveRequest);
router.post('/requests/:id/resend-otp',  auth, c.resendOtp);
// ── OTP + Data Release (PUBLIC) ───────────────────────────────────────────────
router.post('/verify-otp',            c.verifyOtp);
router.get('/heir-assets/:requestId', c.getHeirAssets);
// ── Module 1: Claim Readiness Kit PDF ────────────────────────────────────────
router.get('/heir-assets/:requestId/claim-kit',                       c.generateClaimKitPDF);
// ── Feature 1: Claim Progress Tracker ────────────────────────────────────────
router.get('/heir-assets/:requestId/claim-progress',                  c.getClaimProgress);
router.post('/heir-assets/:requestId/claim-progress',                 c.addClaimMilestone);
router.post('/heir-assets/:requestId/claim-progress/init',            c.initClaimProgress);
router.put('/heir-assets/:requestId/claim-progress/:id',              c.updateClaimMilestone);
// ── Feature 2: Video Will ─────────────────────────────────────────────────────
router.post('/video-will',                                            auth, c.saveVideoWill);
router.get('/video-will',                                             auth, c.getVideoWillStatus);
router.delete('/video-will',                                          auth, c.deleteVideoWill);
router.get('/heir-assets/:requestId/video-will',                      c.getVideoWillForHeir);
// ── Module 3: Legal Templates ─────────────────────────────────────────────────
router.get('/legal-templates',                                        c.getLegalTemplates);
router.get('/heir-assets/:requestId/legal-docs',                      c.getLegalDocsForRequest);
router.get('/heir-assets/:requestId/legal-docs/:templateKey',         c.generateLegalDoc);
// ── Module 4: Institutional Notifications (PUBLIC — nominee uses after OTP) ───
router.post('/heir-assets/:requestId/notifications/generate',    c.generateNotifications);
router.get('/heir-assets/:requestId/notifications',              c.getNotifications);
router.post('/heir-assets/:requestId/notifications/:id/mark-sent', c.markNotificationSent);
router.get('/heir-assets/:requestId/notifications/:id/letter',   c.getNotificationLetter);
// ── Admin ─────────────────────────────────────────────────────────────────────
router.get('/admin/requests',            requireAdmin, c.adminGetAllRequests);
router.post('/admin/verify/:id',         requireAdmin, c.adminVerifyRequest);
router.post('/admin/verify-request/:id', requireAdmin, c.adminVerifyRequest);
module.exports = router;