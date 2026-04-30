/**
 * Alert Job — runs daily at 09:00
 *
 * Sends smart notifications for:
 * 1. Subscriptions due in 3 days
 * 2. Rewards expiring in 7 days
 * 3. Spending > 80% of monthly income
 * 4. Investments down > 10%  (handled by investmentJob, skipped here)
 * 5. Mandate auto-resume (moved here from server.js)
 *
 * Deduplication: checks if a similar notification was already sent today
 * before inserting, to avoid spamming users on repeated runs.
 */

const db = require('../config/db');
const log = require('./logger');

const JOB = 'AlertJob';

const notify = async (userId, title, message, type, priority, actionUrl = null) => {
  // Dedup: skip if same title was sent to this user today
  const [existing] = await db.query(
    `SELECT id FROM notifications
     WHERE user_id=? AND title=? AND DATE(created_at)=CURDATE()`,
    [userId, title]
  );
  if (existing.length) return;

  await db.query(
    `INSERT INTO notifications (user_id, title, message, type, priority, action_url)
     VALUES (?,?,?,?,?,?)`,
    [userId, title, message, type, priority, actionUrl]
  );
};

exports.run = async () => {
  const start = Date.now();
  log.info(JOB, 'Started');
  let sent = 0;

  try {
    // ── 1. Subscriptions due in 3 days ──────────────────────────────────────
    const [dueSubs] = await db.query(
      `SELECT s.*, u.id AS uid FROM subscriptions s
       JOIN users u ON u.id = s.user_id
       WHERE s.is_active = 1
         AND s.next_debit_date IS NOT NULL
         AND s.next_debit_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 3 DAY)`
    );
    for (const sub of dueSubs) {
      await notify(
        sub.user_id,
        `${sub.service_name} due in 3 days`,
        `Your ${sub.billing_cycle} payment of ₹${parseFloat(sub.amount).toLocaleString('en-IN')} for ${sub.service_name} is due on ${sub.next_debit_date}.`,
        'subscription_alert', 'medium', '/pages/subscriptions.html'
      );
      sent++;
    }
    log.info(JOB, `Subscription alerts: ${dueSubs.length}`);

    // ── 2. Rewards expiring in 7 days ────────────────────────────────────────
    const [expiringRewards] = await db.query(
      `SELECT * FROM rewards
       WHERE status = 'pending'
         AND expiry_date IS NOT NULL
         AND expiry_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)`
    );
    for (const r of expiringRewards) {
      await notify(
        r.user_id,
        `Reward expiring: ${r.platform}`,
        `Your ₹${parseFloat(r.amount).toLocaleString('en-IN')} reward from ${r.platform} expires on ${r.expiry_date}. Redeem it before it's gone!`,
        'reward_alert', 'high', '/pages/rewards.html'
      );
      sent++;
    }
    log.info(JOB, `Reward expiry alerts: ${expiringRewards.length}`);

    // ── 3. Spending > 80% of monthly income ──────────────────────────────────
    const currentMonth = new Date().toISOString().slice(0, 7);
    const [users] = await db.query(
      `SELECT id, monthly_income FROM users WHERE monthly_income > 0`
    );
    for (const user of users) {
      try {
        const [spentRow] = await db.query(
          `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
           WHERE user_id=? AND type='debit' AND status='success'
             AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
          [user.id, currentMonth]
        );
        const spent = parseFloat(spentRow[0].total);
        const income = parseFloat(user.monthly_income);
        const pct = income > 0 ? (spent / income) * 100 : 0;

        if (pct >= 80) {
          const label = pct >= 100 ? 'exceeded' : `${Math.round(pct)}% used`;
          await notify(
            user.id,
            `⚠️ Monthly budget ${label}`,
            `You've spent ₹${spent.toLocaleString('en-IN')} of your ₹${income.toLocaleString('en-IN')} monthly income (${Math.round(pct)}%). Consider slowing down spending.`,
            'budget_alert', pct >= 100 ? 'high' : 'medium', '/pages/transactions.html'
          );
          sent++;
        }
      } catch (err) {
        log.error(JOB, `Budget alert failed for user ${user.id}: ${err.message}`);
      }
    }
    log.info(JOB, `Budget alerts sent`);

    // ── 4. Auto-resume paused mandates ───────────────────────────────────────
    const [paused] = await db.query(
      `SELECT * FROM payment_mandates WHERE status='paused' AND resume_date <= CURDATE()`
    );
    for (const mandate of paused) {
      try {
        await db.query(
          `UPDATE payment_mandates SET status='active', pause_until=NULL, resume_date=NULL WHERE id=?`,
          [mandate.id]
        );
        await notify(
          mandate.user_id,
          'Autopay Resumed',
          `${mandate.service_name} autopay has been automatically resumed.`,
          'subscription_alert', 'medium'
        );
        sent++;
        log.info(JOB, `Auto-resumed mandate #${mandate.id} (${mandate.service_name})`);
      } catch (err) {
        log.error(JOB, `Auto-resume failed for mandate #${mandate.id}: ${err.message}`);
      }
    }

    // ── 5. Dead-Man Switch check ─────────────────────────────────────────────
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin TINYINT(1) DEFAULT 0`).catch(() => {});
    const [dmsUsers] = await db.query(
      `SELECT id, full_name, email, checkin_interval_days, last_checkin, deadman_warned
       FROM users WHERE deadman_enabled=1 AND last_checkin IS NOT NULL`
    );
    for (const u of dmsUsers) {
      try {
        const intervalDays = parseInt(u.checkin_interval_days || 30);
        const daysInactive = Math.floor((Date.now() - new Date(u.last_checkin).getTime()) / 86400000);
        const checkinUrl   = `${process.env.APP_URL || 'http://localhost:5000'}/pages/legacy.html`;
        const warnAt       = Math.floor(intervalDays * 0.8);
        if (daysInactive >= intervalDays) {
          // Triggered — notify nominees
          const [nominees] = await db.query(
            `SELECT DISTINCT nominee_name, nominee_contact FROM legacy_vault
             WHERE user_id=? AND nominee_contact IS NOT NULL AND nominee_contact!=''`, [u.id]
          );
          for (const n of nominees) {
            const { sendDeadManSwitchTriggered } = require('../utils/emailService');
            await sendDeadManSwitchTriggered(n.nominee_contact, n.nominee_name||'Nominee', u.full_name, u.email, daysInactive).catch(()=>{});
          }
          const { sendDeadManSwitchWarning } = require('../utils/emailService');
          await sendDeadManSwitchWarning(u.email, u.full_name, daysInactive, checkinUrl, intervalDays).catch(()=>{});
          await db.query('UPDATE users SET deadman_warned=1 WHERE id=?', [u.id]);
          log.info(JOB, `Dead-Man TRIGGERED user ${u.id} — ${nominees.length} nominee(s) notified`);
          sent++;
        } else if (daysInactive >= warnAt && !u.deadman_warned) {
          // Warning — remind user
          const { sendDeadManSwitchWarning } = require('../utils/emailService');
          await sendDeadManSwitchWarning(u.email, u.full_name, daysInactive, checkinUrl, intervalDays).catch(()=>{});
          await db.query('UPDATE users SET deadman_warned=1 WHERE id=?', [u.id]);
          log.info(JOB, `Dead-Man WARNING sent to user ${u.id} (${daysInactive}/${intervalDays} days)`);
          sent++;
        }
      } catch (err) { log.error(JOB, `Dead-Man check failed user ${u.id}: ${err.message}`); }
    }
    log.info(JOB, `Dead-Man Switch: ${dmsUsers.length} user(s) checked`);

  } catch (err) {
    log.error(JOB, `Fatal error: ${err.message}`);
  }

  log.info(JOB, `Completed in ${Date.now() - start}ms — notifications sent: ${sent}`);
};
