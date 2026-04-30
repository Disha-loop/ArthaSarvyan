/**
 * Automation Rule Evaluation Job — runs daily at 06:00
 * Evaluates all active automation rules for all active users.
 */

const db  = require('../config/db');
const log = require('./logger');
const { evaluateRules } = require('../services/automationService');

const JOB = 'AutomationJob';

exports.run = async () => {
  const start = Date.now();
  log.info(JOB, 'Started');

  try {
    const [users] = await db.query(
      `SELECT DISTINCT u.id FROM users u
       WHERE u.monthly_income > 0
         AND EXISTS (
           SELECT 1 FROM transactions t
           WHERE t.user_id = u.id
             AND t.transaction_date >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
         )`
    );

    let processed = 0;
    let totalActioned = 0;

    for (const user of users) {
      try {
        const result = await evaluateRules(user.id);
        totalActioned += result.actioned;
        processed++;
      } catch (e) {
        log.error(JOB, `Failed for user ${user.id}: ${e.message}`);
      }
    }

    log.info(JOB, `Processed ${processed} users, ${totalActioned} actions taken in ${Date.now() - start}ms`);
  } catch (err) {
    log.error(JOB, 'Fatal: ' + err.message);
  }
};
