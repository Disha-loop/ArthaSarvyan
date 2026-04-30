/**
 * Plan definitions — single source of truth.
 * Maps plan names to their tier level and daily AI call limits.
 * Feature access is checked via middleware/planGate.js
 */

const PLANS = {
  free:    { level: 0, price: 0,   aiCallsPerDay: 0,  label: 'Free' },
  starter: { level: 1, price: 99,  aiCallsPerDay: 5,  label: 'Starter' },
  plus:    { level: 2, price: 199, aiCallsPerDay: 20, label: 'Plus' },
  pro:     { level: 3, price: 499, aiCallsPerDay: 50, label: 'Pro' },
};

/**
 * Feature → minimum plan required to access it.
 * Plans are cumulative: plus includes all starter features, pro includes all.
 */
const FEATURE_PLAN_MAP = {
  // ── Free ──────────────────────────────────────────────────────────────────
  'transactions.manual_entry':        'free',
  'transactions.basic_categories':    'free',
  'payments.basic':                   'free',
  'subscriptions.manual_list':        'free',
  'loans.basic_comparison':           'free',
  'chatbot.basic':                    'free',
  'insights.basic_summary':           'free',
  'fraud.upi_validation':             'free',
  'rewards.basic_tracking':           'free',
  'gifts.basic_tracking':             'free',
  'tax.basic':                        'free',

  // ── Starter (₹99) ─────────────────────────────────────────────────────────
  'transactions.anomaly_detection':   'starter',
  'transactions.anomaly_explanation': 'starter',
  'payments.smart_split_links':       'starter',
  'subscriptions.renewal_reminders':  'starter',
  'rewards.expiry_alerts':            'starter',
  'fraud.suspicious_alert':           'starter',
  'insights.monthly_report':          'starter',
  'loans.emi_planner':                'starter',
  'gifts.gift_history':               'starter',
  'tax.ca_export':                    'starter',

  // ── Plus (₹199) ───────────────────────────────────────────────────────────
  'transactions.behavior_pattern':        'plus',
  'transactions.time_based_alerts':       'plus',
  'payments.timing_optimizer':            'plus',
  'subscriptions.usage_cost_analysis':    'plus',
  'subscriptions.auto_pause_suggestions': 'plus',
  'rewards.best_usage_suggestion':        'plus',
  'fraud.realtime_fraud_score':           'plus',
  'insights.predictive_insights':         'plus',
  'insights.savings_suggestions':         'plus',
  'loans.eligibility_prediction':         'plus',
  'gifts.return_gift_suggestion':         'plus',
  'tax.tax_saving_suggestions':           'plus',

  // ── Pro (₹499) ────────────────────────────────────────────────────────────
  'transactions.spending_personality':    'pro',
  'transactions.auto_budget_correction':  'pro',
  'payments.mood_lock':                   'pro',
  'payments.auto_decision_engine':        'pro',
  'subscriptions.auto_cancel_engine':     'pro',
  'subscriptions.bundle_suggestion':      'pro',
  'rewards.stacking_optimizer':           'pro',
  'rewards.auto_redeem_engine':           'pro',
  'fraud.behavioral_finance_engine':      'pro',
  'fraud.behavior_biometrics':            'pro',
  'insights.full_financial_assistant':    'pro',
  'loans.prepayment_optimizer':           'pro',
  'loans.personalized_rates':             'pro',
  'tax.auto_tax_summary':                 'pro',
};

/**
 * Check if a plan has access to a feature.
 * Higher plans include all lower plan features.
 */
exports.hasAccess = (userPlan, featureKey) => {
  const requiredPlan = FEATURE_PLAN_MAP[featureKey];
  if (!requiredPlan) return false; // unknown feature = blocked
  const userLevel    = PLANS[userPlan]?.level ?? 0;
  const requiredLevel = PLANS[requiredPlan]?.level ?? 99;
  return userLevel >= requiredLevel;
};

exports.PLANS = PLANS;
exports.FEATURE_PLAN_MAP = FEATURE_PLAN_MAP;
