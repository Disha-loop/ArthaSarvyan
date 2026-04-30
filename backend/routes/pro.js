const router   = require('express').Router();
const auth     = require('../middleware/auth');
const planGate = require('../middleware/planGate');
const aiLimit  = require('../middleware/aiRateLimit');
const c        = require('../controllers/proFeaturesController');

// AI-powered (rate limited)
router.get('/spending-personality',  auth, planGate('transactions.spending_personality'),   aiLimit('transactions.spending_personality'),   c.getSpendingPersonality);
router.get('/auto-budget',           auth, planGate('transactions.auto_budget_correction'),  aiLimit('transactions.auto_budget_correction'),  c.getAutoBudgetCorrection);
router.post('/mood-lock',            auth, planGate('payments.mood_lock'),                                                                    c.checkMoodLock);
router.post('/auto-decision',        auth, planGate('payments.auto_decision_engine'),        aiLimit('payments.auto_decision_engine'),        c.getAutoDecision);
router.get('/auto-cancel',           auth, planGate('subscriptions.auto_cancel_engine'),                                                      c.getAutoCancelSuggestions);
router.get('/bundle-suggestion',     auth, planGate('subscriptions.bundle_suggestion'),      aiLimit('subscriptions.bundle_suggestion'),      c.getBundleSuggestion);
router.get('/reward-stacking',       auth, planGate('rewards.stacking_optimizer'),           aiLimit('rewards.stacking_optimizer'),           c.getRewardStacking);
router.get('/auto-redeem',           auth, planGate('rewards.auto_redeem_engine'),                                                            c.getAutoRedeemPlan);
router.get('/behavioral-fraud',      auth, planGate('fraud.behavioral_finance_engine'),      aiLimit('fraud.behavioral_finance_engine'),      c.getBehavioralFraud);
router.get('/behavior-biometrics',   auth, planGate('fraud.behavior_biometrics'),                                                             c.getBehaviorBiometrics);
router.get('/prepayment-optimizer',  auth, planGate('loans.prepayment_optimizer'),           aiLimit('loans.prepayment_optimizer'),           c.getPrepaymentOptimizer);
router.get('/personalized-rates',    auth, planGate('loans.personalized_rates'),                                                              c.getPersonalizedRates);
router.get('/auto-tax-summary',      auth, planGate('tax.auto_tax_summary'),                 aiLimit('tax.auto_tax_summary'),                 c.getAutoTaxSummary);
router.post('/financial-assistant',  auth, planGate('insights.full_financial_assistant'),    aiLimit('insights.full_financial_assistant'),    c.getFinancialAssistant);

module.exports = router;
