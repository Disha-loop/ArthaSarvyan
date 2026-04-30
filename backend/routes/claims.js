const router = require('express').Router();
const auth   = require('../middleware/auth');
const c      = require('../controllers/claimsController');

// multer for document uploads
const multer = require('multer');
const path   = require('path');
const fs     = require('fs');

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '../public/uploads/claims');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname.replace(/\s+/g, '_')}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.pdf', '.jpg', '.jpeg', '.png'];
    cb(null, allowed.includes(path.extname(file.originalname).toLowerCase()));
  },
});

router.post('/',                    auth, c.createClaim);
router.get('/',                     auth, c.getClaims);
router.get('/:id',                  auth, c.getClaimDetail);
router.post('/:id/upload-doc',      auth, upload.single('document'), c.uploadDocument);
router.get('/:id/status',           auth, c.getClaimStatus);
router.post('/:id/submit',          auth, c.submitClaim);
router.post('/:id/withdraw',        auth, c.withdrawClaim);

module.exports = router;
