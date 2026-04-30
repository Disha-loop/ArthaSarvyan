/**
 * Cash Flow Projection Job — runs daily at 04:00
 * Rebuilds 30-day forecast for all users with deadman_enabled or active subscriptions
 */

const db  = require('../config/db');
const log = require('./logger');
const { rebuildProjection } = require('../services/cashFlowService');

const JOB = 'CashFlowJob';

exports.run = async () => {
  const start = Date.now();
  log.info(JOB, 'Started');

  try {
    // Get all users with active financial activity
    const [users] = await db.query(
      `SELECT DISTINCT u.id
       FROM users u
       WHERE u.monthly_income > 0
         AND (
           EXISTS (SELECT 1 FROM transactions t WHERE t.user_id = u.id AND t.transaction_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY))
           OR EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id AND s.is_active = 1)
         )`
    );

    let rebuilt = 0;
    for (const user of users) {
      try {
        await rebuildProjection(user.id);
        rebuilt++;
      } catch (userErr) {
        log.error(JOB, `Failed for user ${user.id}: ${userErr.message}`);
      }
    }

    log.info(JOB, `Rebuilt projections for ${rebuilt}/${users.length} users in ${Date.now() - start}ms`);
  } catch (err) {
    log.error(JOB, 'Fatal: ' + err.message);
  }
};
