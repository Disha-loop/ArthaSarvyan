const cron = require("node-cron");
const log = require("./logger");
const subscriptionJob = require("./subscriptionJob");
const investmentJob = require("./investmentJob");
const spendingPatternJob = require("./spendingPatternJob");
const alertJob = require("./alertJob");
const deadManSwitchJob = require("./deadManSwitchJob");
const cashFlowJob = require("./cashFlowJob");
const decisionJob = require("./decisionJob");
const automationJob = require("./automationJob");
const insuranceRenewalJob = require("./insuranceRenewalJob");
const cashbackMismatchJob = require("./cashbackMismatch");
module.exports = () => {
  // Investment recalculation - daily 03:00
  cron.schedule("0 3 * * *", async () => {
    await investmentJob.run();
  });
  // Live price refresh for portfolio - every 15 minutes during market hours (9am-4pm IST Mon-Fri)
  cron.schedule("*/15 9-16 * * 1-5", async () => {
    try {
      const {
        getLivePrice,
        ensureTables,
      } = require("../services/brokerAdapterService");
      await ensureTables();
      const db = require("../config/db");
      const [symbols] = await db.query(
        "SELECT DISTINCT asset_symbol FROM investments WHERE asset_symbol IS NOT NULL AND status='active'",
      );
      for (const { asset_symbol } of symbols) {
        const p = await getLivePrice(asset_symbol).catch(() => null);
        if (p) {
          await db
            .query(
              "INSERT INTO market_prices (symbol, price, change_amt, change_pct, source) VALUES (?,?,?,?,?) ON DUPLICATE KEY UPDATE price=VALUES(price), change_amt=VALUES(change_amt), change_pct=VALUES(change_pct), updated_at=NOW()",
              [
                asset_symbol,
                p.price,
                p.change || 0,
                p.change_pct || 0,
                p.source || "mock",
              ],
            )
            .catch(() => {});
          await db
            .query(
              "UPDATE investments SET current_price=?, current_value=quantity*?, profit_loss=(quantity*?)-amount_invested, profit_loss_percent=((quantity*?-amount_invested)/amount_invested)*100 WHERE asset_symbol=? AND status='active'",
              [p.price, p.price, p.price, p.price, asset_symbol],
            )
            .catch(() => {});
        }
      }
      log.info("PriceRefresh", `Updated ${symbols.length} symbol(s)`);
    } catch (e) {
      log.error("PriceRefresh", e.message);
    }
  });
  // Cash flow projection rebuild - daily 04:00
  cron.schedule("0 4 * * *", async () => {
    await cashFlowJob.run();
  });
  // Automation rule evaluation - daily 06:00
  cron.schedule("0 6 * * *", async () => {
    await automationJob.run();
  });
  // Decision engine - daily 07:00 (after cashflow + tax are fresh)
  cron.schedule("0 7 * * *", async () => {
    await decisionJob.run();
  });
  // Subscription auto-debit - daily 08:00
  cron.schedule("0 8 * * *", async () => {
    await subscriptionJob.run();
  });
  // Insurance renewal alerts - daily 08:30
  cron.schedule("30 8 * * *", async () => {
    await insuranceRenewalJob.run();
  });
  // Exchange rate refresh - every 30 minutes
  cron.schedule("*/30 * * * *", async () => {
    try {
      const {
        getLiveRate,
        ensureTables,
      } = require("../services/remittanceExecutionService");
      await ensureTables();
      const pairs = [
        ["INR", "USD"],
        ["INR", "EUR"],
        ["INR", "GBP"],
        ["INR", "AED"],
        ["INR", "SGD"],
      ];
      for (const [from, to] of pairs)
        await getLiveRate(from, to).catch(() => {});
      log.info("RateRefresh", "Exchange rates refreshed");
    } catch (e) {
      log.error("RateRefresh", e.message);
    }
  });
  // Alerts & notifications - daily 09:00
  cron.schedule("0 9 * * *", async () => {
    await alertJob.run();
    const { checkOverusage } = require("../controllers/planController");
    await checkOverusage().catch((e) => log.error("OverusageCheck", e.message));
  });
  // Cashback mismatch detection - daily 09:30
  cron.schedule("30 9 * * *", async () => {
    try {
      await cashbackMismatchJob.run();
      log.info(
        "CashbackMismatch",
        "Checked cashback tracking for overdue payouts",
      );
    } catch (e) {
      log.error("CashbackMismatch", e.message);
    }
  });
  // Spending pattern rebuild - 1st of month 01:00
  cron.schedule("0 1 1 * *", async () => {
    await spendingPatternJob.run();
  });
  // RBI rate check + loan scraper - daily 02:00
  cron.schedule("0 2 * * *", async () => {
    try {
      const { checkAndUpdateRates } = require("../utils/rbiRateFetcher");
      await checkAndUpdateRates();
      const { scrapeAll } = require("../utils/loanScraper");
      await scrapeAll();
      log.info("LoanScraper", "RBI rate check + scrape completed");
    } catch (e) {
      log.error("LoanScraper", e.message);
    }
  });
  // Dead-Man Switch check - daily 10:00
  cron.schedule("0 10 * * *", async () => {
    await deadManSwitchJob.run();
  });
  log.info(
    "CronRegistry",
    "All jobs registered: investmentJob(03:00), cashFlowJob(04:00), subscriptionJob(08:00), alertJob(09:00), deadManSwitchJob(10:00), spendingPatternJob(1st/month 01:00)",
  );
};