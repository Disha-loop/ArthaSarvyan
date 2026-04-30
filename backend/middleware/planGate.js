/**
 * Plan Gate Middleware
 *
 * Usage in routes:
 *   const planGate = require('../middleware/planGate');
 *   router.get('/anomaly', auth, planGate('transactions.anomaly_detection'), controller.getAnomaly);
 *
 * Returns 403 with upgrade prompt if user's plan doesn't include the feature.
 */

const db = require('../config/db');
const { hasAccess, PLANS, FEATURE_PLAN_MAP } = require('../config/plans');

module.exports = (featureKey) => async (req, res, next) => {
  try {
    // Fetch user's current plan from DB (not JWT — plan can change without re-login)
    const [rows] = await db.query(
      'SELECT subscription_plan FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });

    const userPlan = rows[0].subscription_plan || 'free';
    req.user.plan  = userPlan; // attach to request for downstream use

    if (!hasAccess(userPlan, featureKey)) {
      const requiredPlan = FEATURE_PLAN_MAP[featureKey] || 'pro';
      const planInfo     = PLANS[requiredPlan];
      return res.status(403).json({
        error:        'Feature not available on your current plan.',
        feature:      featureKey,
        your_plan:    userPlan,
        required_plan: requiredPlan,
        upgrade_to:   planInfo?.label,
        upgrade_price: planInfo?.price,
        message:      `Upgrade to ${planInfo?.label} (₹${planInfo?.price}/month) to unlock this feature.`
      });
    }

    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
