const db = require('../config/db');
const Razorpay = require('razorpay');
const crypto   = require('crypto');
const { PLANS, FEATURE_PLAN_MAP, hasAccess } = require('../config/plans');
const { sendPlanUpgradeEmail, sendOverusageCautionEmail } = require('../utils/emailService');

const getRazorpay = () => new Razorpay({
  key_id:     process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// Internal helper — upgrades plan + sends email
const activatePlan = async (userId, plan) => {
  await db.query('UPDATE users SET subscription_plan = ? WHERE id = ?', [plan, userId]);
  const [rows] = await db.query('SELECT full_name, email FROM users WHERE id = ?', [userId]);
  if (rows.length && (plan === 'plus' || plan === 'pro' || plan === 'starter')) {
    sendPlanUpgradeEmail(rows[0].email, rows[0].full_name, plan, PLANS[plan])
      .catch(e => console.error('[activatePlan] email failed:', e.message));
  }
};

// ── GET /api/plan/current ── Get user's current plan + features
exports.getCurrentPlan = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT subscription_plan, full_name, email FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });

    const plan = rows[0].subscription_plan || 'free';
    const planInfo = PLANS[plan];

    // Build feature list for this plan
    const features = Object.entries(FEATURE_PLAN_MAP)
      .filter(([key]) => hasAccess(plan, key))
      .map(([key]) => key);

    // Today's AI usage
    const [usage] = await db.query(
      `SELECT feature_key, COUNT(*) AS count
       FROM ai_usage_log
       WHERE user_id = ? AND DATE(used_at) = CURDATE()
       GROUP BY feature_key`,
      [req.user.id]
    );

    res.json({
      plan,
      label:          planInfo.label,
      price:          planInfo.price,
      ai_calls_per_day: planInfo.aiCallsPerDay,
      features_count: features.length,
      features,
      ai_usage_today: usage,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── GET /api/plan/all ── Get all plans with features (for upgrade page)
exports.getAllPlans = async (req, res) => {
  try {
    const [userRows] = await db.query(
      'SELECT subscription_plan FROM users WHERE id = ?',
      [req.user.id]
    );
    const currentPlan = userRows[0]?.subscription_plan || 'free';

    const plans = Object.entries(PLANS).map(([key, info]) => {
      const features = Object.entries(FEATURE_PLAN_MAP)
        .filter(([fKey, minPlan]) => PLANS[minPlan]?.level === info.level)
        .map(([fKey]) => fKey);

      return {
        plan:      key,
        label:     info.label,
        price:     info.price,
        ai_calls:  info.aiCallsPerDay,
        is_current: key === currentPlan,
        can_upgrade: info.level > (PLANS[currentPlan]?.level ?? 0),
        new_features: features,
      };
    });

    res.json(plans);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── POST /api/plan/order ── Create Razorpay order for plan upgrade
exports.createPlanOrder = async (req, res) => {
  try {
    const { plan } = req.body;
    if (!PLANS[plan] || plan === 'free') return res.status(400).json({ error: 'Invalid plan.' });

    const [rows] = await db.query('SELECT subscription_plan FROM users WHERE id = ?', [req.user.id]);
    const currentPlan = rows[0]?.subscription_plan || 'free';
    if (PLANS[plan].level <= PLANS[currentPlan]?.level) {
      return res.status(400).json({ error: 'You can only upgrade to a higher plan.' });
    }

    const rzp = getRazorpay();
    const order = await rzp.orders.create({
      amount:   PLANS[plan].price * 100,
      currency: 'INR',
      receipt:  `plan_${plan}_${req.user.id}_${Date.now()}`,
      notes:    { user_id: req.user.id, plan }
    });

    await db.query(
      `INSERT INTO plan_payments (user_id, plan, amount, payment_method, razorpay_order_id, status)
       VALUES (?, ?, ?, 'razorpay', ?, 'pending')`,
      [req.user.id, plan, PLANS[plan].price, order.id]
    );

    res.json({ order_id: order.id, amount: order.amount, currency: 'INR', key: process.env.RAZORPAY_KEY_ID, plan });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/plan/verify ── Verify Razorpay payment + activate plan
exports.verifyPlanPayment = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, plan } = req.body;

    const body = razorpay_order_id + '|' + razorpay_payment_id;
    const expectedSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(body).digest('hex');

    if (expectedSig !== razorpay_signature) {
      await db.query(
        `UPDATE plan_payments SET status='failed' WHERE razorpay_order_id=? AND user_id=?`,
        [razorpay_order_id, req.user.id]
      );
      return res.status(400).json({ error: 'Payment verification failed.' });
    }

    await db.query(
      `UPDATE plan_payments SET status='verified', razorpay_payment_id=?, verified_at=NOW()
       WHERE razorpay_order_id=? AND user_id=?`,
      [razorpay_payment_id, razorpay_order_id, req.user.id]
    );

    await activatePlan(req.user.id, plan);

    // Create transaction + auto-match bank account
    try {
      const lifecycle = require('../services/transactionLifecycleService');
      await lifecycle.syncCapturedPayment({
        userId:           req.user.id,
        amount:           PLANS[plan].price,
        description:      `FINLIFE ${PLANS[plan].label} Plan Payment`,
        razorpayPaymentId: razorpay_payment_id,
      });
    } catch(_) {}

    res.json({ success: true, plan, label: PLANS[plan].label, message: `${PLANS[plan].label} plan activated!` });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/plan/submit-upi ── Submit UPI QR payment (UTR-based)
exports.submitUpiPayment = async (req, res) => {
  try {
    const { plan, utr_number } = req.body;
    if (!PLANS[plan] || plan === 'free') return res.status(400).json({ error: 'Invalid plan.' });
    if (!utr_number) return res.status(400).json({ error: 'UTR number is required.' });

    const [rows] = await db.query('SELECT subscription_plan FROM users WHERE id = ?', [req.user.id]);
    const currentPlan = rows[0]?.subscription_plan || 'free';
    if (PLANS[plan].level <= PLANS[currentPlan]?.level) {
      return res.status(400).json({ error: 'You can only upgrade to a higher plan.' });
    }

    const [existing] = await db.query('SELECT id FROM plan_payments WHERE utr_number = ?', [utr_number]);
    if (existing.length) return res.status(400).json({ error: 'This UTR has already been submitted.' });

    await db.query(
      `INSERT INTO plan_payments (user_id, plan, amount, payment_method, utr_number, status)
       VALUES (?, ?, ?, 'upi_qr', ?, 'pending')`,
      [req.user.id, plan, PLANS[plan].price, utr_number]
    );

    // Auto-activate (trust-based for now)
    await activatePlan(req.user.id, plan);
    res.json({ success: true, plan, label: PLANS[plan].label, message: `${PLANS[plan].label} plan activated! UTR ${utr_number} recorded.` });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/plan/upgrade ── Direct upgrade (admin/testing only)
exports.upgradePlan = async (req, res) => {
  try {
    const { plan } = req.body;
    if (!PLANS[plan]) return res.status(400).json({ error: 'Invalid plan.' });
    const [rows] = await db.query('SELECT subscription_plan FROM users WHERE id = ?', [req.user.id]);
    const currentPlan = rows[0]?.subscription_plan || 'free';
    if (PLANS[plan].level <= PLANS[currentPlan]?.level) {
      return res.status(400).json({ error: 'You can only upgrade to a higher plan.' });
    }
    await activatePlan(req.user.id, plan);
    res.json({ success: true, plan, label: PLANS[plan].label, message: `Upgraded to ${PLANS[plan].label}.` });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/plan/check/:feature ── Check if user has access to a feature
exports.checkFeature = async (req, res) => {
  try {
    const { feature } = req.params;
    const [rows] = await db.query(
      'SELECT subscription_plan FROM users WHERE id = ?',
      [req.user.id]
    );
    const plan = rows[0]?.subscription_plan || 'free';
    const access = hasAccess(plan, feature);
    const requiredPlan = FEATURE_PLAN_MAP[feature];

    res.json({
      feature,
      has_access:    access,
      your_plan:     plan,
      required_plan: requiredPlan || 'unknown',
      upgrade_needed: !access,
      upgrade_to:    !access ? PLANS[requiredPlan]?.label : null,
      upgrade_price: !access ? PLANS[requiredPlan]?.price : null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── POST /api/plan/overusage-check ── Called by cron to send overusage emails
exports.checkOverusage = async () => {
  try {
    // Get plus and pro users who spent > 80% of monthly income this month
    const month = new Date().toISOString().slice(0, 7);
    const [users] = await db.query(
      `SELECT u.id, u.full_name, u.email, u.monthly_income, u.subscription_plan,
              COALESCE(SUM(t.amount), 0) AS total_spent
       FROM users u
       LEFT JOIN transactions t ON t.user_id = u.id
         AND t.type = 'debit'
         AND t.status = 'success'
         AND DATE_FORMAT(t.transaction_date, '%Y-%m') = ?
       WHERE u.subscription_plan IN ('plus', 'pro')
         AND u.monthly_income > 0
       GROUP BY u.id`,
      [month]
    );

    for (const user of users) {
      const pct = (user.total_spent / user.monthly_income) * 100;
      if (pct >= 80) {
        await sendOverusageCautionEmail(
          user.email,
          user.full_name,
          user.subscription_plan,
          user.total_spent,
          user.monthly_income,
          Math.round(pct)
        ).catch(e => console.error('[overusage email]', e.message));
      }
    }
  } catch (err) {
    console.error('[checkOverusage]', err.message);
  }
};
