const router    = require('express').Router();
const auth      = require('../middleware/auth');
const planGate  = require('../middleware/planGate');
const aiLimit   = require('../middleware/aiRateLimit');
const c         = require('../controllers/plusFeaturesController');

// AI-powered routes (need rate limiting)
router.get('/behavior-pattern',      auth, planGate('transactions.behavior_pattern'),       aiLimit('transactions.behavior_pattern'),       c.getBehaviorPattern);
router.get('/time-alerts',           auth, planGate('transactions.time_based_alerts'),                                                       c.getTimeBasedAlerts);
router.get('/payment-timing',        auth, planGate('payments.timing_optimizer'),            aiLimit('payments.timing_optimizer'),            c.getPaymentTiming);
router.get('/subscription-analysis', auth, planGate('subscriptions.usage_cost_analysis'),   aiLimit('subscriptions.usage_cost_analysis'),   c.getSubscriptionAnalysis);
router.get('/reward-suggestion',     auth, planGate('rewards.best_usage_suggestion'),        aiLimit('rewards.best_usage_suggestion'),        c.getRewardSuggestion);
router.get('/fraud-score',           auth, planGate('fraud.realtime_fraud_score'),           aiLimit('fraud.realtime_fraud_score'),           c.getFraudScore);
router.get('/predictive-insights',   auth, planGate('insights.predictive_insights'),         aiLimit('insights.predictive_insights'),         c.getPredictiveInsights);
router.get('/savings-suggestions',   auth, planGate('insights.savings_suggestions'),         aiLimit('insights.savings_suggestions'),         c.getSavingsSuggestions);
router.get('/loan-eligibility',      auth, planGate('loans.eligibility_prediction'),         aiLimit('loans.eligibility_prediction'),         c.getLoanEligibility);
router.get('/gift-suggestion',       auth, planGate('gifts.return_gift_suggestion'),                                                          c.getGiftSuggestion);

// Logic-only routes (no AI rate limiting needed)
router.get('/pause-suggestions',     auth, planGate('subscriptions.auto_pause_suggestions'), c.getPauseSuggestions);
router.get('/tax-suggestions',       auth, planGate('tax.tax_saving_suggestions'),           c.getTaxSuggestions);

module.exports = router;
