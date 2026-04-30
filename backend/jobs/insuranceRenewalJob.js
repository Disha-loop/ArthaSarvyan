/**
 * Insurance Renewal Job — runs daily at 08:30
 *
 * 1. Detects policies expiring in 30 / 15 / 7 days
 * 2. Sends in-app notifications (deduped)
 * 3. Sends email reminders via emailService
 * 4. Updates renewal_status on insurance_policies
 * 5. Marks expired policies
 */

const db  = require('../config/db');
const log = require('./logger');

const JOB = 'InsuranceRenewalJob';

// ─── Deduped in-app notification ─────────────────────────────────────────────
const notify = async (userId, title, message, priority, actionUrl = null) => {
  const [existing] = await db.query(
    `SELECT id FROM notifications
     WHERE user_id=? AND title=? AND DATE(created_at)=CURDATE()`,
    [userId, title]
  );
  if (existing.length) return false;
  await db.query(
    `INSERT INTO notifications (user_id, title, message, type, priority, action_url)
     VALUES (?,?,'insurance_alert',?,?)`,
    [userId, title, message, priority, actionUrl]
  );
  return true;
};

exports.run = async () => {
  const start = Date.now();
  log.info(JOB, 'Started');

  // Ensure columns exist
  await db.query(`ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renewal_status ENUM('active','expiring_soon','expired','renewed','cancelled') NOT NULL DEFAULT 'active'`).catch(() => {});
  await db.query(`ALTER TABLE insurance_policies ADD COLUMN IF NOT EXISTS renewal_reminder_sent TINYINT(1) NOT NULL DEFAULT 0`).catch(() => {});

  let notified = 0;
  let expired  = 0;

  try {
    // ── 1. Mark expired policies ──────────────────────────────────────────────
    const [expiredPolicies] = await db.query(
      `SELECT ip.*, u.email, u.full_name
       FROM insurance_policies ip
       JOIN users u ON u.id = ip.user_id
       WHERE ip.is_active=1 AND ip.end_date < CURDATE()
         AND ip.renewal_status != 'expired'`
    );

    for (const p of expiredPolicies) {
      await db.query(
        "UPDATE insurance_policies SET renewal_status='expired' WHERE id=?",
        [p.id]
      );
      const sent = await notify(
        p.user_id,
        `⚠️ Policy Expired: ${p.policy_name}`,
        `Your ${p.insurance_type} policy "${p.policy_name}" expired on ${p.end_date}. Renew immediately to avoid coverage gap.`,
        'critical', '/pages/insurance.html'
      );
      if (sent) {
        // Email reminder
        try {
          const { sendPolicyRenewalReminder } = require('../utils/emailService');
          if (typeof sendPolicyRenewalReminder === 'function') {
            await sendPolicyRenewalReminder(p.email, p.full_name, p.policy_name, 0, p.premium_amount).catch(() => {});
          }
        } catch (e) { /* email optional */ }
        notified++;
        expired++;
      }
    }
    log.info(JOB, `Expired policies marked: ${expiredPolicies.length}`);

    // ── 2. Expiring in 7 days (critical) ─────────────────────────────────────
    const [critical] = await db.query(
      `SELECT ip.*, u.email, u.full_name,
              DATEDIFF(ip.end_date, CURDATE()) AS days_left
       FROM insurance_policies ip
       JOIN users u ON u.id = ip.user_id
       WHERE ip.is_active=1
         AND ip.end_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)
         AND ip.renewal_status != 'renewed'`
    );

    for (const p of critical) {
      await db.query(
        "UPDATE insurance_policies SET renewal_status='expiring_soon' WHERE id=?",
        [p.id]
      );
      const sent = await notify(
        p.user_id,
        `🚨 Renew Now: ${p.policy_name} expires in ${p.days_left} day(s)`,
        `URGENT: Your ${p.insurance_type} policy "${p.policy_name}" expires in ${p.days_left} day(s) on ${p.end_date}. Renew immediately to avoid a coverage gap. Premium: ₹${parseFloat(p.premium_amount || 0).toLocaleString('en-IN')}/${p.premium_frequency || 'year'}.`,
        'critical', '/pages/insurance.html'
      );
      if (sent) notified++;
    }
    log.info(JOB, `Critical renewal alerts: ${critical.length}`);

    // ── 3. Expiring in 8–15 days (urgent) ────────────────────────────────────
    const [urgent] = await db.query(
      `SELECT ip.*, u.email, u.full_name,
              DATEDIFF(ip.end_date, CURDATE()) AS days_left
       FROM insurance_policies ip
       JOIN users u ON u.id = ip.user_id
       WHERE ip.is_active=1
         AND ip.end_date BETWEEN DATE_ADD(CURDATE(), INTERVAL 8 DAY)
                              AND DATE_ADD(CURDATE(), INTERVAL 15 DAY)
         AND ip.renewal_status != 'renewed'
         AND ip.renewal_reminder_sent = 0`
    );

    for (const p of urgent) {
      await db.query(
        "UPDATE insurance_policies SET renewal_status='expiring_soon', renewal_reminder_sent=1 WHERE id=?",
        [p.id]
      );
      const sent = await notify(
        p.user_id,
        `⚠️ Renewal Due: ${p.policy_name} in ${p.days_left} days`,
        `Your ${p.insurance_type} policy "${p.policy_name}" expires in ${p.days_left} days on ${p.end_date}. Renew this week to stay covered.`,
        'high', '/pages/insurance.html'
      );
      if (sent) notified++;
    }
    log.info(JOB, `Urgent renewal alerts: ${urgent.length}`);

    // ── 4. Expiring in 16–30 days (upcoming) ─────────────────────────────────
    const [upcoming] = await db.query(
      `SELECT ip.*, u.email, u.full_name,
              DATEDIFF(ip.end_date, CURDATE()) AS days_left
       FROM insurance_policies ip
       JOIN users u ON u.id = ip.user_id
       WHERE ip.is_active=1
         AND ip.end_date BETWEEN DATE_ADD(CURDATE(), INTERVAL 16 DAY)
                              AND DATE_ADD(CURDATE(), INTERVAL 30 DAY)
         AND ip.renewal_status = 'active'`
    );

    for (const p of upcoming) {
      await db.query(
        "UPDATE insurance_policies SET renewal_status='expiring_soon' WHERE id=?",
        [p.id]
      );
      const sent = await notify(
        p.user_id,
        `📅 Policy Renewal Reminder: ${p.policy_name}`,
        `Your ${p.insurance_type} policy "${p.policy_name}" expires in ${p.days_left} days on ${p.end_date}. Plan your renewal to avoid last-minute rush.`,
        'medium', '/pages/insurance.html'
      );
      if (sent) notified++;
    }
    log.info(JOB, `Upcoming renewal alerts: ${upcoming.length}`);

  } catch (err) {
    log.error(JOB, 'Fatal: ' + err.message);
  }

  log.info(JOB, `Completed in ${Date.now() - start}ms — notified: ${notified}, expired: ${expired}`);
};
