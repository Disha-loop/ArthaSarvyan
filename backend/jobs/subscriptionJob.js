/**
 * Subscription Job — runs daily at 08:00
 *
 * Checks all active subscriptions whose next_debit_date is today or overdue.
 * Inserts a debit transaction and advances next_debit_date by the billing cycle.
 * Sends a notification to the user for each processed subscription.
 */

const db = require('../config/db');
const log = require('./logger');

const JOB = 'SubscriptionJob';

const CYCLE_DAYS = {
  daily:     1,
  weekly:    7,
  monthly:   30,
  quarterly: 90,
  yearly:    365,
};

const advanceDate = (dateStr, cycle) => {
  const d = new Date(dateStr);
  const days = CYCLE_DAYS[cycle] || 30;
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

const notify = async (userId, title, message) => {
  try {
    await db.query(
      `INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)`,
      [userId, title, message, 'subscription_alert', 'high']
    );
  } catch (e) { /* non-blocking */ }
};

exports.run = async () => {
  const start = Date.now();
  log.info(JOB, 'Started');

  let processed = 0;
  let failed = 0;

  try {
    // Fetch all active subscriptions due today or overdue
    const [subs] = await db.query(
      `SELECT s.*, u.id AS uid FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       WHERE s.is_active = 1
         AND s.next_debit_date IS NOT NULL
         AND s.next_debit_date <= CURDATE()`,
    );

    log.info(JOB, `Found ${subs.length} subscription(s) due`);

    for (const sub of subs) {
      try {
        // Insert debit transaction
        await db.query(
          `INSERT INTO transactions
             (user_id, transaction_date, amount, type, raw_description, decoded_description,
              category, payment_method, status)
           VALUES (?, NOW(), ?, 'debit', ?, ?, 'subscription', 'auto_debit', 'success')`,
          [sub.user_id, sub.amount,
           `Auto-debit: ${sub.service_name}`,
           `${sub.service_name} ${sub.billing_cycle} subscription`]
        );

        // Advance next_debit_date
        const nextDate = advanceDate(sub.next_debit_date, sub.billing_cycle);
        await db.query(
          `UPDATE subscriptions SET next_debit_date = ? WHERE id = ?`,
          [nextDate, sub.id]
        );

        // Notify user
        await notify(
          sub.user_id,
          `${sub.service_name} Auto-debit`,
          `₹${parseFloat(sub.amount).toLocaleString('en-IN')} debited for ${sub.service_name}. Next charge: ${nextDate}.`
        );

        processed++;
        log.info(JOB, `Processed subscription #${sub.id} (${sub.service_name}) for user ${sub.user_id}`);
      } catch (err) {
        failed++;
        log.error(JOB, `Failed subscription #${sub.id} (${sub.service_name}): ${err.message}`);
        await notify(
          sub.user_id,
          `${sub.service_name} Auto-debit Failed`,
          `We could not process your ₹${sub.amount} payment for ${sub.service_name}. Please check your account.`
        );
      }
    }
  } catch (err) {
    log.error(JOB, `Fatal error: ${err.message}`);
  }

  log.info(JOB, `Completed in ${Date.now() - start}ms — processed: ${processed}, failed: ${failed}`);
};
