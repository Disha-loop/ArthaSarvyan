/**
 * Dead-Man Switch Job - runs daily at 10:00
 * Uses user's own checkin_interval_days setting.
 * Warns at 70% of interval, triggers at 100%.
 */
const db  = require('../config/db');
const log = require('./logger');
const { sendDeadManSwitchWarning, sendDeadManSwitchTriggered } = require('../utils/emailService');
const JOB = 'DeadManSwitchJob';

exports.run = async () => {
  const start = Date.now();
  log.info(JOB, 'Started');
  try {
    const [users] = await db.query(
      `SELECT u.id, u.full_name, u.email,
              u.last_checkin, u.deadman_warned, u.checkin_interval_days,
              (SELECT MAX(ls.logged_in_at) FROM login_sessions ls WHERE ls.user_id = u.id) AS last_login_at
       FROM users u WHERE u.deadman_enabled = 1`
    );
    const appUrl = process.env.APP_URL || 'http://localhost:5000';

    for (const user of users) {
      try {
        const lastActivity = user.last_checkin || user.last_login_at;
        if (!lastActivity) {
          log.info(JOB, `Skipping user ${user.id} — no activity recorded`);
          continue;
        }

        const intervalDays = parseInt(user.checkin_interval_days || 8);
        const warnDays     = Math.floor(intervalDays * 0.7);
        const daysSince    = Math.floor((Date.now() - new Date(lastActivity).getTime()) / 86400000);

        log.info(JOB, `User ${user.id} — inactive ${daysSince}/${intervalDays} days (warn at ${warnDays})`);

        if (daysSince >= intervalDays) {
          log.info(JOB, `TRIGGERED for user ${user.id}`);

          await sendDeadManSwitchWarning(
            user.email, user.full_name, daysSince,
            `${appUrl}/pages/legacy.html`, intervalDays
          ).catch(e => log.error(JOB, `User email failed: ${e.message}`));

          const [nominees] = await db.query(
            `SELECT DISTINCT nominee_name, nominee_contact FROM legacy_vault
             WHERE user_id=? AND nominee_contact IS NOT NULL AND nominee_contact != ''`,
            [user.id]
          );

          let nomineeCount = 0;
          for (const n of nominees) {
            const contact = (n.nominee_contact || '').trim();
            if (contact.includes('@')) {
              await sendDeadManSwitchTriggered(
                contact, n.nominee_name || 'Nominee',
                user.full_name, user.email, daysSince
              ).catch(e => log.error(JOB, `Nominee email failed: ${e.message}`));
              nomineeCount++;
            } else {
              log.info(JOB, `Skipping nominee "${n.nominee_name}" — "${contact}" is not an email`);
            }
          }

          const [contacts] = await db.query(
            `SELECT contact_name, email FROM trusted_contacts
             WHERE user_id=? AND email IS NOT NULL AND email != '' AND access_level='full_access'`,
            [user.id]
          );
          for (const c of contacts) {
            await sendDeadManSwitchTriggered(
              c.email, c.contact_name, user.full_name, user.email, daysSince
            ).catch(e => log.error(JOB, `Contact email failed: ${e.message}`));
            nomineeCount++;
          }

          await db.query(
            `INSERT IGNORE INTO notifications (user_id, title, message, type, priority, action_url)
             VALUES (?,?,?,?,?,?)`,
            [user.id, 'Dead-Man Switch Triggered',
             `You have been inactive for ${daysSince} days. ${nomineeCount} nominee(s) have been notified.`,
             'legacy_alert', 'high', '/pages/legacy.html']
          ).catch(() => {});

          await db.query('UPDATE users SET deadman_warned=0 WHERE id=?', [user.id]);
          log.info(JOB, `Triggered — ${nomineeCount} nominee(s) notified for user ${user.id}`);

        } else if (daysSince >= warnDays && !user.deadman_warned) {
          log.info(JOB, `WARNING for user ${user.id} (${daysSince}/${intervalDays} days)`);

          await sendDeadManSwitchWarning(
            user.email, user.full_name, daysSince,
            `${appUrl}/pages/legacy.html`, intervalDays
          ).catch(e => log.error(JOB, `Warning email failed: ${e.message}`));

          await db.query(
            `INSERT IGNORE INTO notifications (user_id, title, message, type, priority, action_url)
             VALUES (?,?,?,?,?,?)`,
            [user.id, 'Legacy Vault Check-In Required',
             `You have not checked in for ${daysSince} days. Check in within ${intervalDays - daysSince} day(s).`,
             'legacy_alert', 'high', '/pages/legacy.html']
          ).catch(() => {});

          await db.query('UPDATE users SET deadman_warned=1 WHERE id=?', [user.id]);
        } else {
          log.info(JOB, `User ${user.id} — no action (${daysSince}/${intervalDays} days, warned=${user.deadman_warned})`);
        }
      } catch (userErr) {
        log.error(JOB, `Failed for user ${user.id}: ${userErr.message}`);
      }
    }
  } catch (err) {
    log.error(JOB, `Fatal: ${err.message}`);
  }
  log.info(JOB, `Completed in ${Date.now() - start}ms`);
};
