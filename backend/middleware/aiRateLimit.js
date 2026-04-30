/**
 * AI Rate Limiter Middleware
 *
 * Enforces per-plan daily AI call limits per feature.
 * Logs each AI call to ai_usage_log table.
 *
 * Usage:
 *   router.get('/predict', auth, planGate('insights.predictive_insights'), aiRateLimit('insights.predictive_insights'), controller.predict);
 */

const db = require('../config/db');
const { PLANS } = require('../config/plans');

// Per-feature daily AI limits by plan
const FEATURE_AI_LIMITS = {
  // starter — 2 calls/day per feature
  'transactions.anomaly_explanation': { starter: 5, plus: 10, pro: 20 },
  'fraud.suspicious_alert':           { starter: 5, plus: 10, pro: 20 },
  'insights.monthly_report':          { starter: 5, plus: 10, pro: 20 },

  // plus — 3-5 calls/day per feature
  'transactions.behavior_pattern':        { plus: 5,  pro: 20 },
  'transactions.time_based_alerts':       { plus: 3,  pro: 20 },
  'payments.timing_optimizer':            { plus: 3,  pro: 20 },
  'subscriptions.usage_cost_analysis':    { plus: 3,  pro: 20 },
  'subscriptions.auto_pause_suggestions': { plus: 2,  pro: 20 },
  'rewards.best_usage_suggestion':        { plus: 3,  pro: 20 },
  'fraud.realtime_fraud_score':           { plus: 5,  pro: 20 },
  'insights.predictive_insights':         { plus: 5,  pro: 20 },
  'insights.savings_suggestions':         { plus: 3,  pro: 20 },
  'loans.eligibility_prediction':         { plus: 3,  pro: 20 },
  'gifts.return_gift_suggestion':         { plus: 2,  pro: 20 },
  'tax.tax_saving_suggestions':           { plus: 3,  pro: 20 },

  // pro — 5-20 calls/day per feature
  'transactions.spending_personality':    { pro: 10 },
  'transactions.auto_budget_correction':  { pro: 5  },
  'payments.mood_lock':                   { pro: 10 },
  'payments.auto_decision_engine':        { pro: 10 },
  'subscriptions.auto_cancel_engine':     { pro: 5  },
  'subscriptions.bundle_suggestion':      { pro: 5  },
  'rewards.stacking_optimizer':           { pro: 10 },
  'rewards.auto_redeem_engine':           { pro: 5  },
  'fraud.behavioral_finance_engine':      { pro: 20 },
  'fraud.behavior_biometrics':            { pro: 10 },
  'insights.full_financial_assistant':    { pro: 20 },
  'loans.prepayment_optimizer':           { pro: 5  },
  'loans.personalized_rates':             { pro: 5  },
  'tax.auto_tax_summary':                 { pro: 5  },
};

module.exports = (featureKey) => async (req, res, next) => {
  try {
    const plan   = req.user.plan || 'free';
    const limits = FEATURE_AI_LIMITS[featureKey];
    if (!limits) return next(); // no AI limit defined = pass through

    const limit = limits[plan];
    if (!limit) return next(); // this plan has no AI for this feature = pass through

    // Count today's usage for this user + feature
    const [rows] = await db.query(
      `SELECT COUNT(*) AS count FROM ai_usage_log
       WHERE user_id = ? AND feature_key = ? AND DATE(used_at) = CURDATE()`,
      [req.user.id, featureKey]
    );

    const used = rows[0].count;
    if (used >= limit) {
      return res.status(429).json({
        error:       'Daily AI limit reached for this feature.',
        feature:     featureKey,
        plan:        plan,
        limit:       limit,
        used:        used,
        resets_at:   'Midnight tonight',
        message:     `You've used all ${limit} AI calls for this feature today. ${plan !== 'pro' ? 'Upgrade for more.' : 'Resets at midnight.'}`
      });
    }

    // Log this call
    await db.query(
      'INSERT INTO ai_usage_log (user_id, feature_key) VALUES (?, ?)',
      [req.user.id, featureKey]
    );

    // Attach usage info to request for downstream use
    req.aiUsage = { used: used + 1, limit, remaining: limit - used - 1 };
    next();
  } catch (err) {
    // Don't block the request if logging fails
    console.error('[aiRateLimit] Error:', err.message);
    next();
  }
};
