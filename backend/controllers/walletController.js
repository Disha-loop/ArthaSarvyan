'use strict';
const db = require('../config/db');

// ── Add wallet columns to user_bank_accounts if missing ──────────────────────
const ensureCols = async () => {
  const cols = [
    `ALTER TABLE user_bank_accounts ADD COLUMN starting_balance DECIMAL(14,2) DEFAULT 0`,
    `ALTER TABLE user_bank_accounts ADD COLUMN nickname VARCHAR(100) DEFAULT NULL`,
    `ALTER TABLE user_bank_accounts ADD COLUMN is_pinned TINYINT(1) DEFAULT 0`,
    `ALTER TABLE user_bank_accounts ADD COLUMN wallet_color VARCHAR(20) DEFAULT NULL`,
  ];
  for (const sql of cols) await db.query(sql).catch(() => {});
};

// ── UPI ID → bank name matcher ────────────────────────────────────────────────
const upiToBank = (upiId = '') => {
  const u = upiId.toLowerCase();
  if (u.includes('@sbi') || u.includes('@sbipay'))       return 'SBI';
  if (u.includes('@hdfcbank') || u.includes('@hdfc'))    return 'HDFC Bank';
  if (u.includes('@icici') || u.includes('@ibl'))        return 'ICICI Bank';
  if (u.includes('@axisbank') || u.includes('@axis'))    return 'Axis Bank';
  if (u.includes('@kotak') || u.includes('@kmbl'))       return 'Kotak Mahindra Bank';
  if (u.includes('@pnb') || u.includes('@punb'))         return 'Punjab National Bank';
  if (u.includes('@boi'))                                return 'Bank of India';
  if (u.includes('@bob') || u.includes('@barodampay'))   return 'Bank of Baroda';
  if (u.includes('@canara') || u.includes('@cnrb'))      return 'Canara Bank';
  if (u.includes('@unionbank') || u.includes('@uboi'))   return 'Union Bank of India';
  if (u.includes('@indusind') || u.includes('@indus'))   return 'IndusInd Bank';
  if (u.includes('@yesbank') || u.includes('@ybl'))      return 'Yes Bank';
  if (u.includes('@idfcbank') || u.includes('@idfc'))    return 'IDFC First Bank';
  if (u.includes('@federal') || u.includes('@fbl'))      return 'Federal Bank';
  if (u.includes('@rbl'))                                return 'RBL Bank';
  if (u.includes('@bandhan') || u.includes('@bfdl'))     return 'Bandhan Bank';
  if (u.includes('@aubank'))                             return 'AU Small Finance Bank';
  if (u.includes('@paytm') || u.includes('@ptyes'))      return 'Paytm';
  if (u.includes('@gpay') || u.includes('@okaxis') || u.includes('@oksbi') || u.includes('@okicici') || u.includes('@okhdfcbank')) return 'GPay';
  if (u.includes('@phonepe') || u.includes('@ybl'))      return 'PhonePe';
  return null;
};

// ── Calculate per-account stats from transactions ─────────────────────────────
const getAccountStats = async (userId, accountId, bankName) => {
  // Transactions linked by bank_account_id
  const [byId] = await db.query(
    `SELECT type, SUM(amount) AS total FROM transactions
     WHERE user_id=? AND bank_account_id=? AND status='success'
     GROUP BY type`,
    [userId, accountId]
  );

  // Also match by payment_method containing bank name keywords
  const bankKeyword = bankName.toLowerCase().replace(' bank','').replace(' mahindra','').split(' ')[0];
  const [byMethod] = await db.query(
    `SELECT type, SUM(amount) AS total FROM transactions
     WHERE user_id=? AND bank_account_id IS NULL AND status='success'
     AND (LOWER(payment_method) LIKE ? OR LOWER(notes) LIKE ?)
     GROUP BY type`,
    [userId, `%${bankKeyword}%`, `%${bankKeyword}%`]
  );

  let credits = 0, debits = 0;
  [...byId, ...byMethod].forEach(r => {
    if (r.type === 'credit') credits += parseFloat(r.total || 0);
    else debits += parseFloat(r.total || 0);
  });

  // Last transaction date
  const [lastTxn] = await db.query(
    `SELECT MAX(transaction_date) AS last_date, COUNT(*) AS txn_count
     FROM transactions
     WHERE user_id=? AND status='success'
     AND (bank_account_id=? OR (bank_account_id IS NULL AND LOWER(payment_method) LIKE ?))`,
    [userId, accountId, `%${bankKeyword}%`]
  );

  // Monthly spend (last 30 days)
  const [monthly] = await db.query(
    `SELECT COALESCE(SUM(amount),0) AS monthly_spend FROM transactions
     WHERE user_id=? AND type='debit' AND status='success'
     AND transaction_date >= DATE_SUB(NOW(), INTERVAL 30 DAY)
     AND (bank_account_id=? OR (bank_account_id IS NULL AND LOWER(payment_method) LIKE ?))`,
    [userId, accountId, `%${bankKeyword}%`]
  );

  // 6-month trend
  const [trend] = await db.query(
    `SELECT DATE_FORMAT(transaction_date,'%Y-%m') AS month,
            SUM(CASE WHEN type='credit' THEN amount ELSE 0 END) AS credits,
            SUM(CASE WHEN type='debit'  THEN amount ELSE 0 END) AS debits
     FROM transactions
     WHERE user_id=? AND status='success'
     AND transaction_date >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
     AND (bank_account_id=? OR (bank_account_id IS NULL AND LOWER(payment_method) LIKE ?))
     GROUP BY month ORDER BY month ASC`,
    [userId, accountId, `%${bankKeyword}%`]
  );

  return {
    credits,
    debits,
    last_date:     lastTxn[0]?.last_date || null,
    txn_count:     parseInt(lastTxn[0]?.txn_count || 0),
    monthly_spend: parseFloat(monthly[0]?.monthly_spend || 0),
    trend,
  };
};

// ── Compute health score ──────────────────────────────────────────────────────
const computeHealthScore = (wallets, totalBalance) => {
  if (!wallets.length || totalBalance <= 0) return 0;
  let score = 100;

  // Penalise idle wallets
  const idleCount = wallets.filter(w => w.is_idle).length;
  score -= idleCount * 10;

  // Penalise concentration risk
  const maxBalance = Math.max(...wallets.map(w => w.current_balance));
  const concentration = maxBalance / totalBalance;
  if (concentration > 0.8) score -= 20;
  else if (concentration > 0.6) score -= 10;

  // Penalise zero-balance accounts
  const zeroCount = wallets.filter(w => w.current_balance <= 0).length;
  score -= zeroCount * 5;

  // Reward active wallets
  const activeCount = wallets.filter(w => !w.is_idle).length;
  score += Math.min(activeCount * 3, 15);

  return Math.max(0, Math.min(100, Math.round(score)));
};

// ── GET /api/wallets/summary ──────────────────────────────────────────────────
exports.summary = async (req, res) => {
  try {
    await ensureCols();
    const userId = req.user.id;

    const [accounts] = await db.query(
      `SELECT * FROM user_bank_accounts WHERE user_id=? ORDER BY is_pinned DESC, is_primary DESC, created_at ASC`,
      [userId]
    );

    if (!accounts.length) return res.json({
      wallets: [], total_balance: 0, health_score: 0,
      active_count: 0, idle_count: 0, pending_rewards: 0,
      suggestions: [], heatmap: [],
    });

    // Pending rewards
    const [rewardRows] = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total FROM rewards WHERE user_id=? AND status='pending'`,
      [userId]
    ).catch(() => [[{ total: 0 }]]);
    const pendingRewards = parseFloat(rewardRows[0]?.total || 0);

    // Build wallet data
    const wallets = await Promise.all(accounts.map(async (acc) => {
      const stats = await getAccountStats(userId, acc.id, acc.bank_name);
      const startBal = parseFloat(acc.starting_balance || 0);
      const currentBalance = Math.max(0, startBal + stats.credits - stats.debits);

      const lastDate = stats.last_date ? new Date(stats.last_date) : null;
      const daysSinceLast = lastDate
        ? Math.floor((Date.now() - lastDate.getTime()) / 86400000)
        : 999;
      const isIdle = daysSinceLast > 30;

      // Burn rate: days until empty at current spend rate
      const dailyBurn = stats.monthly_spend / 30;
      const burnDays = dailyBurn > 0 ? Math.floor(currentBalance / dailyBurn) : null;

      // Idle opportunity cost (FD rate ~7% pa)
      const idleDays = isIdle ? daysSinceLast : 0;
      const opportunityCost = isIdle
        ? Math.round((currentBalance * 0.07 * idleDays) / 365)
        : 0;

      return {
        id:               acc.id,
        bank_name:        acc.bank_name,
        nickname:         acc.nickname || null,
        display_name:     acc.nickname || acc.bank_name,
        account_type:     acc.account_type,
        upi_id:           acc.upi_id || null,
        is_primary:       !!acc.is_primary,
        is_pinned:        !!acc.is_pinned,
        wallet_color:     acc.wallet_color || null,
        starting_balance: startBal,
        current_balance:  currentBalance,
        credits:          stats.credits,
        debits:           stats.debits,
        last_transaction: stats.last_date,
        days_since_last:  daysSinceLast,
        txn_count:        stats.txn_count,
        monthly_spend:    stats.monthly_spend,
        is_idle:          isIdle,
        burn_days:        burnDays,
        opportunity_cost: opportunityCost,
        trend:            stats.trend,
      };
    }));

    const totalBalance = wallets.reduce((s, w) => s + w.current_balance, 0);
    const activeCount  = wallets.filter(w => !w.is_idle).length;
    const idleCount    = wallets.filter(w => w.is_idle).length;
    const healthScore  = computeHealthScore(wallets, totalBalance);

    // ── Smart Suggestions ─────────────────────────────────────────────────────
    const suggestions = [];

    // 1. Idle money
    wallets.filter(w => w.is_idle && w.current_balance > 500).forEach(w => {
      suggestions.push({
        type: 'idle',
        priority: 'high',
        icon: '💤',
        title: `${w.display_name} is idle`,
        message: `₹${w.current_balance.toLocaleString('en-IN')} has been sitting unused for ${w.days_since_last} days. Potential FD earnings lost: ₹${w.opportunity_cost.toLocaleString('en-IN')}.`,
      });
    });

    // 2. Zero balance warning
    wallets.filter(w => w.current_balance < 500 && w.current_balance >= 0 && w.txn_count > 0).forEach(w => {
      suggestions.push({
        type: 'warning',
        priority: 'critical',
        icon: '⚠️',
        title: `${w.display_name} is running low`,
        message: `Estimated balance is only ₹${w.current_balance.toLocaleString('en-IN')}. Consider topping up.`,
      });
    });

    // 3. Concentration risk
    if (totalBalance > 0) {
      const richest = wallets.reduce((a, b) => a.current_balance > b.current_balance ? a : b);
      const pct = Math.round((richest.current_balance / totalBalance) * 100);
      if (pct > 70) {
        suggestions.push({
          type: 'concentration',
          priority: 'medium',
          icon: '⚖️',
          title: 'High concentration risk',
          message: `${pct}% of your recorded money is in ${richest.display_name}. Consider spreading across accounts for better utilization.`,
        });
      }
    }

    // 4. Emergency fund check
    const [avgSpend] = await db.query(
      `SELECT COALESCE(AVG(monthly),0) AS avg FROM (
        SELECT SUM(amount) AS monthly FROM transactions
        WHERE user_id=? AND type='debit' AND status='success'
        AND transaction_date >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
        GROUP BY DATE_FORMAT(transaction_date,'%Y-%m')
      ) t`,
      [userId]
    );
    const monthlyAvg = parseFloat(avgSpend[0]?.avg || 0);
    const emergencyNeeded = monthlyAvg * 3;
    const maxSingleBalance = Math.max(...wallets.map(w => w.current_balance));
    if (emergencyNeeded > 0 && maxSingleBalance < emergencyNeeded) {
      suggestions.push({
        type: 'emergency',
        priority: 'medium',
        icon: '🛡️',
        title: 'No emergency fund detected',
        message: `You should keep at least ₹${Math.round(emergencyNeeded).toLocaleString('en-IN')} (3 months expenses) in one account untouched. Current max single account: ₹${Math.round(maxSingleBalance).toLocaleString('en-IN')}.`,
      });
    }

    // 5. Pending rewards suggestion
    if (pendingRewards > 100) {
      suggestions.push({
        type: 'rewards',
        priority: 'low',
        icon: '🎁',
        title: 'Unclaimed rewards',
        message: `You have ₹${pendingRewards.toLocaleString('en-IN')} in pending cashback/rewards. Use your rewards-linked account for next payment to maximize benefits.`,
      });
    }

    // 6. Duplicate UPI accounts
    const upiAccounts = wallets.filter(w => w.upi_id);
    if (upiAccounts.length >= 3) {
      suggestions.push({
        type: 'duplicate',
        priority: 'low',
        icon: '🔄',
        title: 'Too many UPI accounts',
        message: `You have ${upiAccounts.length} UPI-linked accounts. Consolidating to 1-2 primary accounts improves cashback tracking and reduces confusion.`,
      });
    }

    // ── Payment heatmap (last 28 days) ────────────────────────────────────────
    const [heatRows] = await db.query(
      `SELECT DATE(transaction_date) AS day, SUM(amount) AS total
       FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
       AND transaction_date >= DATE_SUB(NOW(), INTERVAL 28 DAY)
       GROUP BY day`,
      [userId]
    );
    const heatmap = heatRows.map(r => ({ day: r.day, total: parseFloat(r.total) }));

    res.json({
      wallets,
      total_balance:  totalBalance,
      health_score:   healthScore,
      active_count:   activeCount,
      idle_count:     idleCount,
      pending_rewards: pendingRewards,
      monthly_avg_spend: Math.round(monthlyAvg),
      suggestions:    suggestions.sort((a, b) => {
        const p = { critical: 0, high: 1, medium: 2, low: 3 };
        return p[a.priority] - p[b.priority];
      }),
      heatmap,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── PUT /api/wallets/:id/balance — set starting balance ───────────────────────
exports.setBalance = async (req, res) => {
  try {
    await ensureCols();
    const { balance } = req.body;
    if (balance === undefined || balance === null)
      return res.status(400).json({ error: 'Balance is required.' });
    await db.query(
      `UPDATE user_bank_accounts SET starting_balance=? WHERE id=? AND user_id=?`,
      [parseFloat(balance), req.params.id, req.user.id]
    );
    res.json({ message: 'Balance updated.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── PUT /api/wallets/:id/settings — nickname, pin, color ─────────────────────
exports.updateSettings = async (req, res) => {
  try {
    await ensureCols();
    const { nickname, is_pinned, wallet_color } = req.body;
    const updates = [];
    const params  = [];
    if (nickname !== undefined)     { updates.push('nickname=?');     params.push(nickname || null); }
    if (is_pinned !== undefined)    { updates.push('is_pinned=?');    params.push(is_pinned ? 1 : 0); }
    if (wallet_color !== undefined) { updates.push('wallet_color=?'); params.push(wallet_color || null); }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update.' });
    params.push(req.params.id, req.user.id);
    await db.query(
      `UPDATE user_bank_accounts SET ${updates.join(',')} WHERE id=? AND user_id=?`,
      params
    );
    res.json({ message: 'Settings updated.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
