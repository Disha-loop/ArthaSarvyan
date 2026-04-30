/**
 * Job test routes — only for development/testing.
 * Allows manual triggering of any cron job via API.
 * Remove or protect with admin auth before going to production.
 */

const router = require('express').Router();
const auth   = require('../middleware/auth');

const subscriptionJob    = require('../jobs/subscriptionJob');
const investmentJob      = require('../jobs/investmentJob');
const spendingPatternJob = require('../jobs/spendingPatternJob');
const alertJob           = require('../jobs/alertJob');
const deadManSwitchJob   = require('../jobs/deadManSwitchJob');
const cashFlowJob        = require('../jobs/cashFlowJob');

router.post('/run/subscriptions',     auth, async (req, res) => {
  await subscriptionJob.run();
  res.json({ message: 'subscriptionJob completed. Check server logs.' });
});

router.post('/run/investments',       auth, async (req, res) => {
  await investmentJob.run();
  res.json({ message: 'investmentJob completed. Check server logs.' });
});

router.post('/run/spending-patterns', auth, async (req, res) => {
  await spendingPatternJob.run();
  res.json({ message: 'spendingPatternJob completed. Check server logs.' });
});

router.post('/run/alerts',            auth, async (req, res) => {
  await alertJob.run();
  res.json({ message: 'alertJob completed. Check server logs.' });
});

router.post('/run/deadman',           auth, async (req, res) => {
  await deadManSwitchJob.run();
  res.json({ message: 'deadManSwitchJob completed. Check server logs.' });
});

router.post('/run/cashflow',          auth, async (req, res) => {
  await cashFlowJob.run();
  res.json({ message: 'cashFlowJob completed. Check server logs.' });
});

const decisionJob = require('../jobs/decisionJob');
router.post('/run/decisions',         auth, async (req, res) => {
  await decisionJob.run();
  res.json({ message: 'decisionJob completed. Check server logs.' });
});

const automationJob = require('../jobs/automationJob');
router.post('/run/automation',        auth, async (req, res) => {
  await automationJob.run();
  res.json({ message: 'automationJob completed. Check server logs.' });
});

const insuranceRenewalJob = require('../jobs/insuranceRenewalJob');
router.post('/run/insurance-renewal', auth, async (req, res) => {
  await insuranceRenewalJob.run();
  res.json({ message: 'insuranceRenewalJob completed. Check server logs.' });
});

module.exports = router;
