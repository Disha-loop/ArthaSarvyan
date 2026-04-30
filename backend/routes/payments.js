const router = require('express').Router();
const auth = require('../middleware/auth');
const c = require('../controllers/paymentController');
const lifecycle = require('../services/transactionLifecycleService');
const db = require('../config/db');

router.post('/order',              auth, c.createOrder);
router.post('/verify',             auth, c.verifyPayment);
router.post('/mandate',            auth, c.createMandate);
router.get('/mandates',            auth, c.getMandates);
router.post('/mandates/:id/pause', auth, c.pauseMandate);
router.post('/mandates/:id/resume',auth, c.resumeMandate);
router.post('/mandates/:id/cancel',auth, c.cancelMandate);
router.get('/history',             auth, c.getHistory);
router.post('/sync-captured',      auth, c.syncCaptured);
router.post('/refund',             auth, c.refundPayment);
router.post('/p2p',                auth, c.p2pTransfer);
router.post('/upi/validate',       auth, c.validateUPI);
router.post('/qr',                 auth, c.generateQR);
router.get('/finlife-qr',          auth, c.getFinlifeQR);
router.post('/webhook',            c.webhook); // no auth — Razorpay calls this

// ── Payment status (real-time lifecycle) ──
router.get('/status/:orderId', auth, async (req, res) => {
  try {
    const status = await lifecycle.getPaymentStatus(req.params.orderId, req.user.id);
    if (!status) return res.status(404).json({ error: 'Payment not found.' });
    res.json(status);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Retry a failed payment ──
router.post('/retry/:orderId', auth, async (req, res) => {
  try {
    const { latitude, longitude } = req.body;
    const retryData = await lifecycle.retryPayment(req.params.orderId, req.user.id, latitude, longitude);
    res.json({ ...retryData, message: `Retry ${retryData.retry_count}/3 initiated.` });
  } catch(e) { res.status(400).json({ error: e.message }); }
});

// ── Payment stats for dashboard ──
router.get('/stats', auth, async (req, res) => {
  try {
    const [stats] = await db.query(
      `SELECT
         COUNT(*) AS total,
         SUM(status='captured') AS successful,
         SUM(status='failed') AS failed,
         SUM(status='pending') AS pending,
         SUM(status='refunded') AS refunded,
         COALESCE(SUM(CASE WHEN status='captured' THEN amount ELSE 0 END),0) AS total_paid
       FROM payment_transactions WHERE user_id=?`,
      [req.user.id]
    );
    res.json(stats[0]);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
