const router = require('express').Router();
const auth = require('../middleware/auth');
const planGate = require('../middleware/planGate');
const aiRateLimit = require('../middleware/aiRateLimit');
const c = require('../controllers/starterFeaturesController');

// ── 1 & 2. Spending Anomalies + AI Explanation ──────────────────────────────
router.get('/anomalies',
  auth,
  planGate('transactions.anomaly_detection'),
  aiRateLimit('transactions.anomaly_explanation'),
  c.getAnomalies
);

// ── 3. Smart Split Payment Links ──────────────────────────────────────────────
router.post('/split-link',
  auth,
  planGate('payments.smart_split_links'),
  c.createSplitLink
);

// ── 4. Subscription Renewal Reminders ─────────────────────────────────────────
router.get('/renewal-reminders',
  auth,
  planGate('subscriptions.renewal_reminders'),
  c.getRenewalReminders
);

// ── 5. Rewards Expiry Alerts ──────────────────────────────────────────────────
router.get('/reward-expiry',
  auth,
  planGate('rewards.expiry_alerts'),
  c.getRewardExpiryAlerts
);

// ── 6. Suspicious Transaction Alerts ──────────────────────────────────────────
router.get('/suspicious-transactions',
  auth,
  planGate('fraud.suspicious_alert'),
  aiRateLimit('fraud.suspicious_alert'),
  c.getSuspiciousTransactions
);

// ── 7. Monthly AI Report ──────────────────────────────────────────────────────
router.get('/monthly-report',
  auth,
  planGate('insights.monthly_report'),
  aiRateLimit('insights.monthly_report'),
  c.getMonthlyReport
);

// ── 8. EMI Planner ────────────────────────────────────────────────────────────
router.get('/emi-calendar',
  auth,
  planGate('loans.emi_planner'),
  c.getEmiCalendar
);

// ── 9. Gift History ───────────────────────────────────────────────────────────
router.get('/gift-history',
  auth,
  planGate('gifts.gift_history'),
  c.getGiftHistory
);

// ── 10. CA Export ─────────────────────────────────────────────────────────────
router.get('/ca-export',
  auth,
  planGate('tax.ca_export'),
  c.getCaExport
);

module.exports = router;
