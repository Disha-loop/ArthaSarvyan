/**
 * Decision Engine Job — runs daily at 07:00
 * Generates financial decisions for all active users.
 */

const db  = require('../config/db');
const log = require('./logger');
const { runDecisionEngine } = require('../services/decisionEngineService');

const JOB = 'DecisionJob';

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
    for (const user of users) {
      try {
        await runDecisionEngine(user.id);
        processed++;
      } catch (e) {
        log.error(JOB, `Failed for user ${user.id}: ${e.message}`);
      }
    }

    log.info(JOB, `Processed ${processed}/${users.length} users in ${Date.now() - start}ms`);
  } catch (err) {
    log.error(JOB, 'Fatal: ' + err.message);
  }
};
