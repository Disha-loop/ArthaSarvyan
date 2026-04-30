/**
 * FINLIFE Fraud Scoring Service
 * Multi-signal fraud detection engine
 *
 * Signals:
 * 1. Z-Score Amount Anomaly     (0-25 pts)
 * 2. Transaction Velocity       (0-20 pts)
 * 3. Time Anomaly               (0-15 pts)
 * 4. New Payment Method         (0-15 pts)
 * 5. Frequency Spike            (0-10 pts)
 * 6. Impossible Travel          (0-40 pts) ← Pro feature
 *
 * Total: 0-100
 * 0-30  = Low
 * 31-60 = Medium
 * 61-100 = High
 */

const db = require('../config/db');

// ── Haversine formula — distance between two GPS coordinates (km) ──
const haversineDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371; // Earth radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon/2) * Math.sin(dLon/2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
};

// ── Signal 1: Z-Score Amount Anomaly ──────────────────────────────
const scoreAmountAnomaly = async (userId, category, amount) => {
  const [stats] = await db.query(
    `SELECT AVG(amount) AS mean, STDDEV(amount) AS std, COUNT(*) AS count
     FROM transactions
     WHERE user_id=? AND category=? AND type='debit' AND status='success'
       AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)`,
    [userId, category]
  );

  const { mean, std, count } = stats[0];
  if (!mean || !std || count < 3) return { score: 0, detail: 'Insufficient history for Z-score' };

  const z = (amount - parseFloat(mean)) / parseFloat(std);
  let score = 0;
  let detail = `Z-score: ${z.toFixed(2)} (mean: ₹${parseFloat(mean).toFixed(0)}, std: ₹${parseFloat(std).toFixed(0)})`;

  if (z > 3.5)      { score = 25; detail += ' — Extreme outlier (top 0.02%)'; }
  else if (z > 2.5) { score = 18; detail += ' — High outlier (top 1.2%)'; }
  else if (z > 2.0) { score = 10; detail += ' — Moderate outlier (top 2.3%)'; }
  else if (z > 1.5) { score = 5;  detail += ' — Slight outlier'; }

  return { score, detail, z_score: parseFloat(z.toFixed(2)) };
};

// ── Signal 2: Transaction Velocity ────────────────────────────────
const scoreVelocity = async (userId, transactionDate) => {
  const txnTime = new Date(transactionDate);
  const tenMinAgo = new Date(txnTime.getTime() - 10 * 60 * 1000);

  const [recent] = await db.query(
    `SELECT COUNT(*) AS count FROM transactions
     WHERE user_id=? AND transaction_date BETWEEN ? AND ?`,
    [userId, tenMinAgo.toISOString().slice(0, 19), txnTime.toISOString().slice(0, 19)]
  );

  const count = recent[0].count;
  let score = 0;
  let detail = `${count} transactions in last 10 minutes`;

  if (count >= 5)      { score = 20; detail += ' — Very high velocity'; }
  else if (count >= 3) { score = 12; detail += ' — High velocity'; }
  else if (count >= 2) { score = 5;  detail += ' — Moderate velocity'; }

  return { score, detail, txn_count_10min: count };
};

// ── Signal 3: Time Anomaly ─────────────────────────────────────────
const scoreTimeAnomaly = async (userId, transactionDate) => {
  const hour = new Date(transactionDate).getHours();

  // Check user's typical transaction hours
  const [typicalHours] = await db.query(
    `SELECT HOUR(transaction_date) AS hour, COUNT(*) AS count
     FROM transactions WHERE user_id=? AND status='success'
       AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)
     GROUP BY HOUR(transaction_date) ORDER BY count DESC LIMIT 5`,
    [userId]
  );

  const typicalHourSet = new Set(typicalHours.map(r => r.hour));
  const isLateNight = hour >= 0 && hour < 5;
  const isUnusualHour = typicalHours.length >= 3 && !typicalHourSet.has(hour);

  let score = 0;
  let detail = `Transaction at ${hour}:00`;

  if (isLateNight && isUnusualHour) { score = 15; detail += ' — Late night + unusual hour for this user'; }
  else if (isLateNight)             { score = 10; detail += ' — Late night transaction (midnight-5am)'; }
  else if (isUnusualHour)           { score = 5;  detail += ' — Unusual hour for this user'; }

  return { score, detail, hour };
};

// ── Signal 4: New Payment Method ──────────────────────────────────
const scoreNewPaymentMethod = async (userId, paymentMethod) => {
  const [existing] = await db.query(
    `SELECT COUNT(*) AS count FROM transactions
     WHERE user_id=? AND payment_method=? AND status='success'
       AND transaction_date < DATE_SUB(CURDATE(), INTERVAL 1 DAY)`,
    [userId, paymentMethod]
  );

  if (existing[0].count === 0) {
    return { score: 15, detail: `New payment method: ${paymentMethod} (never used before)` };
  }
  return { score: 0, detail: `Known payment method: ${paymentMethod}` };
};

// ── Signal 5: Daily Frequency Spike ───────────────────────────────
const scoreFrequencySpike = async (userId, transactionDate) => {
  const today = new Date(transactionDate).toISOString().slice(0, 10);

  const [todayCount] = await db.query(
    `SELECT COUNT(*) AS count FROM transactions
     WHERE user_id=? AND DATE(transaction_date)=?`,
    [userId, today]
  );

  const [avgDaily] = await db.query(
    `SELECT AVG(daily_count) AS avg FROM (
       SELECT DATE(transaction_date) AS day, COUNT(*) AS daily_count
       FROM transactions WHERE user_id=? AND status='success'
         AND transaction_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
       GROUP BY DATE(transaction_date)
     ) AS daily_data`,
    [userId]
  );

  const today_count = todayCount[0].count;
  const avg = parseFloat(avgDaily[0].avg || 3);
  const ratio = today_count / avg;

  let score = 0;
  let detail = `${today_count} transactions today (avg: ${avg.toFixed(1)}/day)`;

  if (ratio >= 4)      { score = 10; detail += ' — 4x+ spike'; }
  else if (ratio >= 3) { score = 6;  detail += ' — 3x spike'; }
  else if (ratio >= 2) { score = 3;  detail += ' — 2x spike'; }

  return { score, detail, today_count, avg_daily: parseFloat(avg.toFixed(1)) };
};

// ── Signal 6: Impossible Travel Detection (Pro) ───────────────────
const scoreImpossibleTravel = async (userId, transactionDate, latitude, longitude) => {
  if (!latitude || !longitude) {
    return { score: 0, detail: 'No location data for this transaction', impossible_travel: false };
  }

  // Get the most recent previous transaction with location
  const [prev] = await db.query(
    `SELECT transaction_date, latitude, longitude, payment_method
     FROM transactions
     WHERE user_id=? AND latitude IS NOT NULL AND longitude IS NOT NULL
       AND transaction_date < ?
     ORDER BY transaction_date DESC LIMIT 1`,
    [userId, transactionDate]
  );

  if (!prev.length || !prev[0].latitude || !prev[0].longitude) {
    return { score: 0, detail: 'No previous location data to compare', impossible_travel: false };
  }

  const prevTxn = prev[0];
  const timeDiffMs = new Date(transactionDate) - new Date(prevTxn.transaction_date);
  const timeDiffMin = timeDiffMs / (1000 * 60);

  if (timeDiffMin < 0) {
    return { score: 0, detail: 'Invalid time comparison', impossible_travel: false };
  }

  const distanceKm = haversineDistance(
    parseFloat(prevTxn.latitude), parseFloat(prevTxn.longitude),
    parseFloat(latitude), parseFloat(longitude)
  );

  // Core rule: ≤ 4 minutes AND ≥ 5 km apart
  if (timeDiffMin <= 4 && distanceKm >= 5) {
    const detail = `IMPOSSIBLE TRAVEL: ${distanceKm.toFixed(1)}km apart in ${timeDiffMin.toFixed(1)} minutes — physically impossible`;
    return {
      score: 40,
      detail,
      impossible_travel: true,
      distance_km: parseFloat(distanceKm.toFixed(2)),
      time_diff_min: parseFloat(timeDiffMin.toFixed(2)),
      prev_location: { lat: prevTxn.latitude, lng: prevTxn.longitude },
      curr_location: { lat: latitude, lng: longitude }
    };
  }

  // Warn if close in time but significant distance
  if (timeDiffMin <= 15 && distanceKm >= 10) {
    return {
      score: 15,
      detail: `Suspicious travel: ${distanceKm.toFixed(1)}km in ${timeDiffMin.toFixed(1)} minutes`,
      impossible_travel: false,
      distance_km: parseFloat(distanceKm.toFixed(2)),
      time_diff_min: parseFloat(timeDiffMin.toFixed(2))
    };
  }

  return {
    score: 0,
    detail: `Normal travel: ${distanceKm.toFixed(1)}km in ${timeDiffMin.toFixed(1)} minutes`,
    impossible_travel: false,
    distance_km: parseFloat(distanceKm.toFixed(2)),
    time_diff_min: parseFloat(timeDiffMin.toFixed(2))
  };
};

// ── Master Scoring Function ────────────────────────────────────────
exports.scoreTransaction = async ({ userId, transactionId, amount, category, paymentMethod, transactionDate, latitude, longitude, userPlan }) => {
  const signals = {};
  let totalScore = 0;
  const flags = [];

  try {
    // Signal 1: Amount anomaly (all plans)
    signals.amount = await scoreAmountAnomaly(userId, category, amount);
    totalScore += signals.amount.score;
    if (signals.amount.score > 0) flags.push(signals.amount.detail);

    // Signal 2: Velocity (all plans)
    signals.velocity = await scoreVelocity(userId, transactionDate);
    totalScore += signals.velocity.score;
    if (signals.velocity.score > 0) flags.push(signals.velocity.detail);

    // Signal 3: Time anomaly (all plans)
    signals.time = await scoreTimeAnomaly(userId, transactionDate);
    totalScore += signals.time.score;
    if (signals.time.score > 0) flags.push(signals.time.detail);

    // Signal 4: New payment method (starter+)
    if (userPlan !== 'free') {
      signals.payment_method = await scoreNewPaymentMethod(userId, paymentMethod);
      totalScore += signals.payment_method.score;
      if (signals.payment_method.score > 0) flags.push(signals.payment_method.detail);
    }

    // Signal 5: Frequency spike (starter+)
    if (userPlan !== 'free') {
      signals.frequency = await scoreFrequencySpike(userId, transactionDate);
      totalScore += signals.frequency.score;
      if (signals.frequency.score > 0) flags.push(signals.frequency.detail);
    }

    // Signal 6: Impossible travel (Pro only)
    if (userPlan === 'pro') {
      signals.travel = await scoreImpossibleTravel(userId, transactionDate, latitude, longitude);
      totalScore += signals.travel.score;
      if (signals.travel.score > 0) flags.push(signals.travel.detail);
    }

    totalScore = Math.min(totalScore, 100);
    const riskLevel = totalScore >= 61 ? 'high' : totalScore >= 31 ? 'medium' : 'low';

    // Save score to DB
    if (transactionId) {
      await db.query(
        `INSERT INTO fraud_scores (transaction_id, user_id, score, risk_level, flags, signals, impossible_travel)
         VALUES (?,?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE score=VALUES(score), risk_level=VALUES(risk_level),
           flags=VALUES(flags), signals=VALUES(signals), impossible_travel=VALUES(impossible_travel)`,
        [
          transactionId, userId, totalScore, riskLevel,
          JSON.stringify(flags), JSON.stringify(signals),
          signals.travel?.impossible_travel ? 1 : 0
        ]
      ).catch(() => {}); // non-blocking
    }

    return { score: totalScore, risk_level: riskLevel, flags, signals };
  } catch(err) {
    console.error('[fraudScoring]', err.message);
    return { score: 0, risk_level: 'low', flags: [], signals: {} };
  }
};

// ── Get fraud score for a transaction ─────────────────────────────
exports.getTransactionScore = async (transactionId) => {
  const [rows] = await db.query(
    'SELECT * FROM fraud_scores WHERE transaction_id=?', [transactionId]
  );
  return rows[0] || null;
};

// ── Get high-risk transactions for a user ─────────────────────────
exports.getHighRiskTransactions = async (userId, limit = 20) => {
  const [rows] = await db.query(
    `SELECT fs.*, t.amount, t.category, t.decoded_description, t.raw_description,
            t.transaction_date, t.payment_method
     FROM fraud_scores fs
     JOIN transactions t ON t.id = fs.transaction_id
     WHERE fs.user_id=? AND fs.risk_level IN ('high','medium')
     ORDER BY fs.score DESC, fs.created_at DESC LIMIT ?`,
    [userId, limit]
  );
  return rows;
};
