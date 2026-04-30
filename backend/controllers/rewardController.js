const db = require('../config/db');

const toNumber = (value) => Number(value || 0);

const normalizeRewardValue = (reward) => {
  const amount = toNumber(reward.amount);
  const pointsValue = toNumber(reward.points_value);
  if (reward.reward_type === 'points') return pointsValue || amount;
  if (reward.reward_type === 'voucher') return amount || pointsValue;
  return amount;
};

const getDaysUntilExpiry = (expiryDate) => {
  if (!expiryDate) return null;
  const today = new Date();
  const expiry = new Date(expiryDate);
  return Math.floor((expiry - today) / 86400000);
};

const safeJsonParse = (value) => {
  if (!value) return null;
  try {
    return typeof value === 'string' ? JSON.parse(value) : value;
  } catch (err) {
    return null;
  }
};

const normalizeDateInput = (input) => {
  if (!input) return null;
  const value = String(input).trim();
  if (!value) return null;

  // Already ISO-like (YYYY-MM-DD)
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  // UI can provide DD-MM-YYYY depending on locale widgets.
  const ddmmyyyy = value.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (ddmmyyyy) {
    const [, dd, mm, yyyy] = ddmmyyyy;
    return `${yyyy}-${mm}-${dd}`;
  }

  // Last fallback: Date parse then ISO date extraction.
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }

  return null;
};

const bestRedemptionOption = (reward) => {
  const options = safeJsonParse(reward.redemption_options);
  if (!Array.isArray(options) || !options.length) return null;
  let best = null;
  for (const option of options) {
    const pointsRequired = Number(option.points_required || option.points || 0);
    const valueInr = Number(option.value_inr || option.value || 0);
    if (!pointsRequired || !valueInr) continue;
    const ratio = valueInr / pointsRequired;
    if (!best || ratio > best.value_ratio) {
      best = {
        label: option.label || option.name || 'Recommended option',
        points_required: pointsRequired,
        value_inr: Number(valueInr.toFixed(2)),
        value_ratio: Number(ratio.toFixed(4))
      };
    }
  }
  return best;
};

const isBestSuggestionEnabled = async (userId) => {
  const [userRows] = await db.query('SELECT subscription_plan FROM users WHERE id=?', [userId]);
  const plan = userRows[0]?.subscription_plan || 'free';
  const [featureRows] = await db.query(
    'SELECT is_enabled FROM plan_features WHERE plan=? AND feature_key=? LIMIT 1',
    [plan, 'rewards.best_usage_suggestion']
  );
  return !!featureRows[0]?.is_enabled;
};

const emitNotification = async (userId, title, message, priority = 'medium') => {
  await db.query(
    'INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)',
    [userId, title, message, 'cashback_alert', priority]
  );
};

// POST /api/rewards
exports.addReward = async (req, res) => {
  try {
    const { platform, reward_type, amount, points_value, expiry_date, source_transaction_id, description, redemption_options } = req.body;
    const amountNum = Number(amount);
    const pointsValueNum = points_value === undefined || points_value === null || points_value === '' ? null : Number(points_value);
    const expiryDateSql = normalizeDateInput(expiry_date);

    if (!platform || !reward_type) {
      return res.status(400).json({ error: 'platform and reward_type are required.' });
    }
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      return res.status(400).json({ error: 'amount must be a valid number greater than 0.' });
    }
    if (pointsValueNum !== null && (!Number.isFinite(pointsValueNum) || pointsValueNum < 0)) {
      return res.status(400).json({ error: 'points_value must be a valid non-negative number.' });
    }
    if (expiry_date && !expiryDateSql) {
      return res.status(400).json({ error: 'expiry_date must be a valid date.' });
    }

    const [result] = await db.query(
      `INSERT INTO rewards (user_id, platform, reward_type, amount, points_value, expiry_date, source_transaction_id, description, redemption_options)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        req.user.id,
        platform,
        reward_type,
        amountNum,
        pointsValueNum,
        expiryDateSql,
        source_transaction_id || null,
        description || null,
        redemption_options ? JSON.stringify(redemption_options) : null
      ]
    );
    res.status(201).json({ id: result.insertId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/rewards/track
exports.trackReward = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      platform,
      reward_type,
      amount,
      points_value,
      expiry_date,
      source_transaction_id,
      description,
      redemption_options
    } = req.body;
    const expiryDateSql = normalizeDateInput(expiry_date);

    let detectedPlatform = platform;
    let detectedType = reward_type;
    let detectedAmount = amount;
    let detectedDescription = description;

    if (source_transaction_id) {
      const [txnRows] = await db.query(
        'SELECT id, merchant_name, decoded_description, amount, category, payment_method FROM transactions WHERE id=? AND user_id=?',
        [source_transaction_id, userId]
      );
      if (!txnRows.length) return res.status(404).json({ error: 'Source transaction not found.' });
      const txn = txnRows[0];
      const label = `${txn.merchant_name || ''} ${txn.decoded_description || ''}`.toLowerCase();
      detectedPlatform = detectedPlatform || (txn.payment_method === 'upi' ? 'gpay' : 'other');
      detectedType = detectedType || (label.includes('cashback') ? 'cashback' : 'points');
      detectedAmount = detectedAmount || Math.max(1, Number(txn.amount || 0) * 0.02);
      detectedDescription = detectedDescription || `Auto-tracked from transaction #${txn.id}`;
    }

    if (!detectedPlatform || !detectedType || !detectedAmount) {
      return res.status(400).json({ error: 'platform, reward_type and amount are required.' });
    }
    if (expiry_date && !expiryDateSql) {
      return res.status(400).json({ error: 'expiry_date must be a valid date.' });
    }

    const [result] = await db.query(
      `INSERT INTO rewards (user_id, platform, reward_type, amount, points_value, expiry_date, source_transaction_id, description, redemption_options, status)
       VALUES (?,?,?,?,?,?,?,?,?, 'pending')`,
      [
        userId,
        detectedPlatform,
        detectedType,
        detectedAmount,
        points_value || null,
        expiryDateSql,
        source_transaction_id || null,
        detectedDescription || null,
        redemption_options ? JSON.stringify(redemption_options) : null
      ]
    );
    res.status(201).json({ id: result.insertId, message: 'Reward tracked successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/rewards
exports.getRewards = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM rewards WHERE user_id=? ORDER BY expiry_date ASC', [req.user.id]);
    const enriched = rows.map(r => {
      const days_until_expiry = getDaysUntilExpiry(r.expiry_date);
      const real_value = normalizeRewardValue(r);
      return {
        ...r,
        real_value: Number(real_value.toFixed(2)),
        days_until_expiry,
        is_expiring_soon: days_until_expiry !== null && days_until_expiry >= 0 && days_until_expiry <= 7
      };
    });
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/rewards/dashboard
exports.getDashboard = async (req, res) => {
  try {
    const userId = req.user.id;
    const [rows] = await db.query('SELECT * FROM rewards WHERE user_id=? ORDER BY created_at DESC', [userId]);

    let totalValue = 0;
    let expiringValue = 0;
    let potentialSavings = 0;
    let lostValue = 0;
    let redeemedValue = 0;
    let unusedValue = 0;
    const expiring = [];

    const rewards = rows.map((reward) => {
      const days = getDaysUntilExpiry(reward.expiry_date);
      const realValue = normalizeRewardValue(reward);
      const best = bestRedemptionOption(reward);

      let status = reward.status;
      if (status === 'pending' && days !== null && days >= 0 && days <= 7) status = 'expiring';
      if (reward.status === 'redeemed') redeemedValue += realValue;
      if (reward.status === 'pending') unusedValue += realValue;

      if (reward.status === 'pending') {
        totalValue += realValue;
        if (status === 'expiring') {
          expiringValue += realValue;
          expiring.push({
            id: reward.id,
            platform: reward.platform,
            real_value: Number(realValue.toFixed(2)),
            expiry_date: reward.expiry_date,
            days_until_expiry: days
          });
        }
      }

      if (best) {
        potentialSavings += best.value_inr;
      }

      if (reward.status === 'redeemed' && best) {
        const usedValue = normalizeRewardValue(reward);
        if (best.value_inr > usedValue) {
          lostValue += (best.value_inr - usedValue);
        }
      }

      return {
        ...reward,
        real_value: Number(realValue.toFixed(2)),
        best_option: best,
        days_until_expiry: days,
        status_label: status
      };
    });

    res.json({
      totals: {
        total_rewards_value: Number(totalValue.toFixed(2)),
        expiring_soon_value: Number(expiringValue.toFixed(2)),
        redeemed_value: Number(redeemedValue.toFixed(2)),
        unused_value: Number(unusedValue.toFixed(2)),
        lost_value_suboptimal: Number(lostValue.toFixed(2)),
        potential_savings: Number(potentialSavings.toFixed(2))
      },
      expiring_soon: expiring,
      rewards
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/rewards/summary
exports.getSummary = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM rewards WHERE user_id=? AND status=\'pending\'', [req.user.id]);
    const totalPending = rows.reduce((sum, row) => sum + normalizeRewardValue(row), 0);
    const [expiring] = await db.query(
      `SELECT * FROM rewards WHERE user_id=? AND status='pending' AND expiry_date IS NOT NULL AND expiry_date <= DATE_ADD(CURDATE(), INTERVAL 7 DAY)`,
      [req.user.id]
    );
    res.json({ total_pending: Number(totalPending.toFixed(2)), expiring_soon: expiring });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// PUT /api/rewards/:id/redeem
exports.redeemReward = async (req, res) => {
  try {
    await db.query(`UPDATE rewards SET status='redeemed', updated_at=NOW() WHERE id=? AND user_id=?`, [req.params.id, req.user.id]);
    res.json({ message: 'Reward marked as redeemed.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/rewards/redeem
exports.redeemRewardWithOption = async (req, res) => {
  try {
    const userId = req.user.id;
    const rewardId = Number(req.body.reward_id);
    const selectedOption = req.body.selected_option || null;
    const redeemedValue = Number(req.body.redeemed_value || 0);

    if (!rewardId) return res.status(400).json({ error: 'reward_id is required.' });

    const [rows] = await db.query('SELECT * FROM rewards WHERE id=? AND user_id=?', [rewardId, userId]);
    if (!rows.length) return res.status(404).json({ error: 'Reward not found.' });
    const reward = rows[0];
    const best = bestRedemptionOption(reward);
    const actualValue = redeemedValue || normalizeRewardValue(reward);

    await db.query(
      'UPDATE rewards SET status=\'redeemed\', description=CONCAT(COALESCE(description, \'\'), ?) WHERE id=? AND user_id=?',
      [selectedOption ? ` | Redeemed via: ${selectedOption}` : '', rewardId, userId]
    );

    if (best && actualValue < best.value_inr) {
      await emitNotification(
        userId,
        'Suboptimal reward redemption detected',
        `You redeemed ${reward.platform} rewards at INR ${actualValue.toFixed(2)}. Best option could yield INR ${best.value_inr.toFixed(2)}.`,
        'high'
      );
    }

    res.json({
      message: 'Reward redeemed successfully.',
      suboptimal_usage: !!(best && actualValue < best.value_inr),
      best_option: best
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// POST /api/rewards/cashback-calc
exports.calcCashback = async (req, res) => {
  try {
    const { offer_id, transaction_amount } = req.body;
    const [rows] = await db.query('SELECT * FROM cashback_offers WHERE id=? AND is_active=1', [offer_id]);
    if (!rows.length) return res.status(404).json({ error: 'Offer not found.' });
    const offer = rows[0];
    if (transaction_amount < offer.min_transaction) return res.json({ cashback: 0, message: `Minimum transaction is ₹${offer.min_transaction}.` });
    let cashback = (transaction_amount * offer.cashback_percent) / 100;
    if (offer.max_cashback) cashback = Math.min(cashback, offer.max_cashback);
    res.json({ cashback: parseFloat(cashback.toFixed(2)), offer_title: offer.offer_title, message: `You will receive exactly ₹${cashback.toFixed(2)} cashback.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// GET /api/rewards/suggestions
exports.getSuggestions = async (req, res) => {
  try {
    const userId = req.user.id;
    const featureEnabled = await isBestSuggestionEnabled(userId);
    if (!featureEnabled) {
      return res.json({ enabled: false, suggestions: [] });
    }

    const [rows] = await db.query(
      'SELECT * FROM rewards WHERE user_id=? AND status=\'pending\' ORDER BY expiry_date ASC, created_at DESC LIMIT 25',
      [userId]
    );

    const suggestions = [];
    for (const reward of rows) {
      const best = bestRedemptionOption(reward);
      const days = getDaysUntilExpiry(reward.expiry_date);
      const realValue = normalizeRewardValue(reward);
      if (!best) continue;
      suggestions.push({
        reward_id: reward.id,
        platform: reward.platform,
        headline: `Use ${reward.platform} rewards via ${best.label}`,
        recommendation: `Best value is INR ${best.value_inr.toFixed(2)} for ${best.points_required} points (value ratio ${best.value_ratio}).`,
        urgency: days !== null && days <= 7 ? 'high' : 'medium',
        real_value: Number(realValue.toFixed(2)),
        best_option: best
      });
    }

    const expiring = rows.filter((reward) => {
      const days = getDaysUntilExpiry(reward.expiry_date);
      return reward.status === 'pending' && days !== null && days >= 0 && days <= 7;
    });

    for (const reward of expiring) {
      await emitNotification(
        userId,
        'Reward expiring soon',
        `${reward.platform} ${reward.reward_type} worth INR ${normalizeRewardValue(reward).toFixed(2)} expires in ${getDaysUntilExpiry(reward.expiry_date)} day(s).`,
        'high'
      );
    }

    res.json({ enabled: true, suggestions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// DELETE /api/rewards/:id
exports.deleteReward = async (req, res) => {
  try {
    await db.query('DELETE FROM rewards WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Reward deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};