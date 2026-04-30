/**
 * Investment Job — runs daily at 03:00
 *
 * For every active investment with a known asset_symbol, fetches the latest
 * price from the stocks table (already populated by the stock controller)
 * and recalculates current_value, profit_loss, profit_loss_percent.
 * Also refreshes investment_projections for the current month.
 */

const db = require('../config/db');
const log = require('./logger');

const JOB = 'InvestmentJob';

const notify = async (userId, title, message, priority = 'medium') => {
  try {
    await db.query(
      `INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)`,
      [userId, title, message, 'investment_alert', priority]
    );
  } catch (e) { /* non-blocking */ }
};

exports.run = async () => {
  const start = Date.now();
  log.info(JOB, 'Started');

  let updated = 0;
  let skipped = 0;

  try {
    // Get all active investments that have a symbol we can look up
    const [investments] = await db.query(
      `SELECT * FROM investments WHERE status = 'active' AND asset_symbol IS NOT NULL`
    );

    log.info(JOB, `Found ${investments.length} active investment(s) to recalculate`);

    for (const inv of investments) {
      try {
        // Look up latest price from stocks table
        const [stockRows] = await db.query(
          `SELECT current_price FROM stocks WHERE symbol = ? ORDER BY updated_at DESC LIMIT 1`,
          [inv.asset_symbol]
        );

        if (!stockRows.length) {
          skipped++;
          continue;
        }

        const latestPrice = parseFloat(stockRows[0].current_price);
        const qty = parseFloat(inv.quantity || 0);
        const currentValue = qty > 0 ? qty * latestPrice : latestPrice;
        const profitLoss = currentValue - parseFloat(inv.amount_invested);
        const profitLossPct = parseFloat(inv.amount_invested) > 0
          ? (profitLoss / parseFloat(inv.amount_invested)) * 100
          : 0;

        await db.query(
          `UPDATE investments
           SET current_price = ?, current_value = ?, profit_loss = ?, profit_loss_percent = ?
           WHERE id = ?`,
          [latestPrice, currentValue, profitLoss, profitLossPct, inv.id]
        );

        // Alert if loss > 10%
        if (profitLossPct < -10) {
          await notify(
            inv.user_id,
            `⚠️ ${inv.asset_name} Down ${Math.abs(profitLossPct).toFixed(1)}%`,
            `Your investment in ${inv.asset_name} is down ₹${Math.abs(profitLoss).toLocaleString('en-IN')} (${Math.abs(profitLossPct).toFixed(1)}%). Consider reviewing your portfolio.`,
            'high'
          );
        }

        updated++;
      } catch (err) {
        skipped++;
        log.error(JOB, `Failed investment #${inv.id} (${inv.asset_symbol}): ${err.message}`);
      }
    }

    // Refresh investment_projections for current month for all affected users
    const month = new Date().toISOString().slice(0, 7);
    const [users] = await db.query(
      `SELECT DISTINCT user_id FROM investments WHERE status = 'active'`
    );

    for (const { user_id } of users) {
      try {
        const [user] = await db.query(
          `SELECT monthly_investment_target FROM users WHERE id = ?`, [user_id]
        );
        const target = parseFloat(user[0]?.monthly_investment_target || 0);
        const [actual] = await db.query(
          `SELECT COALESCE(SUM(amount_invested),0) AS total FROM investments
           WHERE user_id = ? AND DATE_FORMAT(investment_date,'%Y-%m') = ? AND status != 'cancelled'`,
          [user_id, month]
        );
        const actualAmt = parseFloat(actual[0].total);
        const variance = actualAmt - target;
        const variancePct = target > 0 ? (variance / target) * 100 : 0;
        const status = variance > target * 0.2 ? 'over_invested'
                     : variance < -(target * 0.1) ? 'under_invested'
                     : 'on_track';

        await db.query(
          `INSERT INTO investment_projections
             (user_id, projection_month, projected_amount, actual_amount, variance, variance_percent, status)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             actual_amount=VALUES(actual_amount), variance=VALUES(variance),
             variance_percent=VALUES(variance_percent), status=VALUES(status)`,
          [user_id, `${month}-01`, target, actualAmt, variance, variancePct, status]
        );
      } catch (err) {
        log.error(JOB, `Projection update failed for user ${user_id}: ${err.message}`);
      }
    }

  } catch (err) {
    log.error(JOB, `Fatal error: ${err.message}`);
  }

  log.info(JOB, `Completed in ${Date.now() - start}ms — updated: ${updated}, skipped: ${skipped}`);
};
