/**
 * Spending Pattern Job — runs on the 1st of every month at 01:00
 *
 * Rebuilds spending_patterns for ALL users for the previous month.
 * This ensures the dashboard pie chart and insights are always accurate
 * even if real-time updates were missed during the month.
 */

const db = require('../config/db');
const log = require('./logger');

const JOB = 'SpendingPatternJob';

const rebuildPattern = async (userId, month) => {
  await db.query(
    `INSERT INTO spending_patterns
       (user_id, pattern_month, total_income, total_spent,
        food_spending, transport_spending, shopping_spending, entertainment_spending,
        health_spending, subscription_spending, utilities_spending,
        late_night_spending, weekend_spending, post_salary_spending)
     SELECT ?, ?,
       SUM(CASE WHEN type='credit' AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN type='debit'  AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN category='food'          AND type='debit' AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN category='transport'     AND type='debit' AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN category='shopping'      AND type='debit' AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN category='entertainment' AND type='debit' AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN category='health'        AND type='debit' AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN category='subscription'  AND type='debit' AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN category='utilities'     AND type='debit' AND status='success' THEN amount ELSE 0 END),
       SUM(CASE WHEN type='debit' AND status='success' AND HOUR(transaction_date)>=22 THEN amount ELSE 0 END),
       SUM(CASE WHEN type='debit' AND status='success' AND DAYOFWEEK(transaction_date) IN (1,7) THEN amount ELSE 0 END),
       SUM(CASE WHEN type='debit' AND status='success' AND DAY(transaction_date)<=5 THEN amount ELSE 0 END)
     FROM transactions WHERE user_id=? AND DATE_FORMAT(transaction_date,'%Y-%m')=?
     ON DUPLICATE KEY UPDATE
       total_income=VALUES(total_income), total_spent=VALUES(total_spent),
       food_spending=VALUES(food_spending), transport_spending=VALUES(transport_spending),
       shopping_spending=VALUES(shopping_spending), entertainment_spending=VALUES(entertainment_spending),
       health_spending=VALUES(health_spending), subscription_spending=VALUES(subscription_spending),
       utilities_spending=VALUES(utilities_spending), late_night_spending=VALUES(late_night_spending),
       weekend_spending=VALUES(weekend_spending), post_salary_spending=VALUES(post_salary_spending)`,
    [userId, `${month}-01`, userId, month]
  );
};

exports.run = async () => {
  const start = Date.now();
  log.info(JOB, 'Started');

  // Previous month
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  const prevMonth = d.toISOString().slice(0, 7);

  let processed = 0;

  try {
    const [users] = await db.query(`SELECT DISTINCT user_id FROM transactions`);
    log.info(JOB, `Rebuilding patterns for ${users.length} user(s) for ${prevMonth}`);

    for (const { user_id } of users) {
      try {
        await rebuildPattern(user_id, prevMonth);
        processed++;
      } catch (err) {
        log.error(JOB, `Failed for user ${user_id}: ${err.message}`);
      }
    }
  } catch (err) {
    log.error(JOB, `Fatal error: ${err.message}`);
  }

  log.info(JOB, `Completed in ${Date.now() - start}ms — processed: ${processed} user(s)`);
};
