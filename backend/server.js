const path = require("path");
const dotenv = require("dotenv");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const express = require("express");
const cors = require("cors");

const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: "100mb" }));
app.use(express.urlencoded({ extended: true, limit: "100mb" }));
// public folder is one level up (root/public)
app.use(express.static(path.join(__dirname, "../public")));
// Explicit static route for uploaded documents (death certificates, ID proofs, etc.)
app.use(
  "/uploads",
  express.static(path.join(__dirname, "../public", "uploads")),
);

// Routes
app.use("/api/auth", require("./routes/auth"));
app.use("/api/transactions", require("./routes/transactions"));
app.use("/api/investments", require("./routes/investments"));
app.use("/api/stocks", require("./routes/stocks"));
app.use("/api/subscriptions", require("./routes/subscriptions"));
app.use("/api/rewards", require("./routes/rewards"));
app.use("/api/cashback", require("./routes/cashback"));
app.use("/api/insurance", require("./routes/insurance"));
app.use("/api/claims", require("./routes/claims"));
app.use("/api/fraud", require("./routes/fraud"));
app.use("/api/gifts", require("./routes/gifts"));
app.use("/api/legacy", require("./routes/legacy"));
app.use("/api/admin", require("./routes/admin"));
app.use("/api/remittance", require("./routes/remittance"));
app.use("/api/notifications", require("./routes/notifications"));
app.use("/api/chatbot", require("./routes/chatbot"));
app.use("/api/loans", require("./routes/loans"));
app.use("/api/banks", require("./routes/banks"));
app.use("/api/insights", require("./routes/insights"));
app.use("/api/payments", require("./routes/payments"));
app.use("/api/jobs", require("./routes/jobs"));
app.use("/api/plan", require("./routes/plan"));
app.use("/api/starter", require("./routes/starter"));
app.use("/api/plus", require("./routes/plus"));
app.use("/api/pro", require("./routes/pro"));
app.use("/api/support", require("./routes/support"));
app.use("/api/cashflow", require("./routes/cashflow"));
app.use("/api/dashboard", require("./routes/dashboard"));
app.use("/api/tax", require("./routes/tax"));
app.use("/api/portfolio", require("./routes/portfolio"));
app.use("/api/mutual-funds", require("./routes/mutualFunds"));
app.use("/api/decisions", require("./routes/decisions"));
app.use("/api/automation", require("./routes/automation"));
app.use("/api/events", require("./routes/events"));
app.use("/api/groups", require("./routes/groups"));
app.use("/api/bank", require("./routes/bankTransfer"));
app.use("/api/docs", require("./routes/docs"));
app.use("/api/demat", require("./routes/demat"));
app.use("/api/receipts", require("./routes/receipts"));
app.use("/api/rates", require("./routes/rates"));
app.use("/api/kyc", require("./routes/kyc"));
app.use("/api/compliance", require("./routes/compliance"));
app.use("/api/forex", require("./routes/forex"));
app.use("/api/maintenance", require("./routes/maintenance"));
app.use("/api/wallets", require("./routes/wallets"));
app.use("/api/reconcile", require("./routes/reconciliation"));

// Serve HTML pages
app.get("/", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "index.html")),
);
app.get("/pages/login", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "login.html")),
);
app.get("/pages/register", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "register.html")),
);
app.get("/pages/loans", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "loans.html")),
);
app.get("/pages/banks", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "banks.html")),
);
app.get("/pages/insights", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "insights.html")),
);
app.get("/pages/payments", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "payments.html")),
);
app.get("/pages/payment-status", (req, res) =>
  res.sendFile(
    path.join(__dirname, "../public", "pages", "payment-status.html"),
  ),
);
app.get("/pages/profile", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "profile.html")),
);
app.get("/pages/about", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "about.html")),
);
app.get("/pages/contact", (req, res) =>
  res.sendFile(path.join(__dirname, "../public", "pages", "contact.html")),
);
app.get("/pages/smart-insights", (req, res) =>
  res.sendFile(
    path.join(__dirname, "../public", "pages", "smart-insights.html"),
  ),
);
app.get("/pages/forgot-password", (req, res) =>
  res.sendFile(
    path.join(__dirname, "../public", "pages", "forgot-password.html"),
  ),
);
app.get("/pages/:page", (req, res) => {
  const file = path.join(
    __dirname,
    "../public",
    "pages",
    req.params.page + ".html",
  );
  res.sendFile(file, (err) => {
    if (err) res.status(404).send("Page not found");
  });
});
// ── OTP Debug Route ───────────────────────────────────────────────────────────
app.get("/test-otp", async (req, res) => {
  const db = require("./config/db");
  const output = [];
  const log = (msg) => {
    console.log("[OTP-TEST]", msg);
    output.push(msg);
  };

  try {
    // Step 1: Check DB for approved requests
    const [reqs] = await db.query(
      `SELECT id, requester_name, requester_email, status, otp_code, otp_expires_at, otp_verified
       FROM legacy_access_requests WHERE status = 'approved' ORDER BY id DESC LIMIT 5`,
    );
    log("Approved requests found: " + reqs.length);

    if (!reqs.length) {
      return res.json({
        error: "No approved requests found. Complete admin verification first.",
        output,
      });
    }

    const r = reqs[0];
    log(
      "Using request #" +
        r.id +
        " — " +
        r.requester_name +
        " (" +
        r.requester_email +
        ")",
    );
    log("Current otp_code: " + r.otp_code);
    log("otp_expires_at: " + r.otp_expires_at);
    log("otp_verified: " + r.otp_verified);

    // Step 2: Generate fresh OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expires = new Date(Date.now() + 10 * 60 * 1000);
    log("Generated new OTP: " + otp);
    log("Expires at: " + expires.toISOString());

    // Step 3: Save to DB
    await db.query(
      "UPDATE legacy_access_requests SET otp_code=?, otp_expires_at=?, otp_verified=0 WHERE id=?",
      [otp, expires, r.id],
    );
    log("OTP saved to DB for request #" + r.id);

    // Step 4: Check email config
    log("EMAIL_USER: " + (process.env.EMAIL_USER || "NOT SET"));
    log(
      "EMAIL_PASS: " +
        (process.env.EMAIL_PASS
          ? "SET (" + process.env.EMAIL_PASS.length + " chars)"
          : "NOT SET"),
    );

    // Step 5: Send email directly
    const nodemailer = require("nodemailer");
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
    });

    try {
      await transporter.verify();
      log("SMTP connection: OK");
    } catch (smtpErr) {
      log("SMTP connection FAILED: " + smtpErr.message);
      return res.json({
        error: "SMTP failed — check EMAIL_USER and EMAIL_PASS in .env",
        output,
      });
    }

    try {
      await transporter.sendMail({
        from: process.env.EMAIL_USER,
        to: r.requester_email,
        subject: "Artha Sarvyan — Your OTP: " + otp,
        html: `
          <div style="font-family:sans-serif;max-width:500px;margin:auto;padding:24px">
            <h2 style="color:#6366f1">Identity Verification</h2>
            <p>Hi ${r.requester_name},</p>
            <p>Your one-time password to access the Legacy Vault is:</p>
            <div style="text-align:center;margin:24px 0">
              <div style="font-size:2.5rem;font-weight:800;letter-spacing:0.5rem;color:#6366f1;
                          border:2px solid #6366f1;border-radius:8px;padding:16px;display:inline-block">
                ${otp}
              </div>
            </div>
            <p style="text-align:center;color:#64748b">Valid for <strong>10 minutes</strong>. Do not share.</p>
            <p style="color:#94a3b8;font-size:0.8rem">— Artha Sarvyan Legacy Protection Team</p>
          </div>`,
      });
      log("EMAIL SENT to: " + r.requester_email);
      log("OTP for manual testing: " + otp);
    } catch (mailErr) {
      log("EMAIL SEND FAILED: " + mailErr.message);
    }
  } catch (err) {
    log("FATAL: " + err.message);
  }

  res.json({ output });
});

app.get("/test-deadman", async (req, res) => {
  const db = require("./config/db");
  const output = [];
  const logLine = (msg) => {
    console.log("[DEADMAN-TEST]", msg);
    output.push(msg);
  };

  try {
    // For testing: set last_checkin to 9 days ago and interval to 7 days
    // so the trigger fires immediately
    await db.query(
      "UPDATE users SET deadman_warned=0, checkin_interval_days=7, last_checkin=DATE_SUB(NOW(), INTERVAL 9 DAY) WHERE deadman_enabled=1",
    );
    logLine(
      "Set last_checkin=9 days ago, interval=7 days, deadman_warned=0 for all enabled users",
    );

    // Show current state
    const [users] = await db.query(
      "SELECT id, email, full_name, deadman_enabled, checkin_interval_days, last_checkin FROM users WHERE deadman_enabled=1",
    );
    logLine(`Found ${users.length} user(s) with deadman_enabled=1`);
    for (const u of users) {
      const daysSince = u.last_checkin
        ? Math.floor(
            (Date.now() - new Date(u.last_checkin).getTime()) / 86400000,
          )
        : null;
      logLine(
        `User: ${u.email} | interval: ${u.checkin_interval_days} days | days_inactive: ${daysSince}`,
      );

      const [nominees] = await db.query(
        "SELECT nominee_name, nominee_contact FROM legacy_vault WHERE user_id=? AND nominee_contact IS NOT NULL AND nominee_contact!=''",
        [u.id],
      );
      logLine(
        `  Nominees: ${nominees.length} — ${nominees.map((n) => n.nominee_name + " <" + n.nominee_contact + ">").join(", ") || "none"}`,
      );
    }

    // Run the job
    logLine("--- Running DeadManSwitchJob ---");
    const deadManSwitchJob = require("./jobs/deadManSwitchJob");
    await deadManSwitchJob.run();
    logLine("--- Job completed ---");
  } catch (err) {
    logLine("FATAL: " + err.message);
  }

  res.json({ output });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Artha Sarvyan running on http://localhost:${PORT}`);

  // Run once on startup after 10 seconds (so DB is ready)
  setTimeout(async () => {
    try {
      // Ensure memory table exists
      const { ensureTable } = require("./utils/memoryService");
      await ensureTable();

      // Ensure transaction columns exist
      const db = require("./config/db");
      await db
        .query(
          "ALTER TABLE transactions ADD COLUMN IF NOT EXISTS needs_review TINYINT(1) DEFAULT 0",
        )
        .catch(() => {});
      await db
        .query(
          "ALTER TABLE transactions ADD COLUMN IF NOT EXISTS user_tag VARCHAR(60) DEFAULT NULL",
        )
        .catch(() => {});
      console.log("[Startup] Transaction columns verified.");

      // Seed comprehensive loan schemes
      const { seedLoanSchemes } = require("./utils/loanSeed");
      await seedLoanSchemes();

      // Seed cashback offers if table is empty
      const db2 = require("./config/db");
      await db2
        .query(
          `
        CREATE TABLE IF NOT EXISTS cashback_offers (
          id INT AUTO_INCREMENT PRIMARY KEY,
          offer_title VARCHAR(200) NOT NULL,
          cashback_percent DECIMAL(5,2) NOT NULL DEFAULT 0,
          max_cashback DECIMAL(10,2) DEFAULT NULL,
          min_transaction DECIMAL(10,2) DEFAULT NULL,
          applicable_merchants TEXT DEFAULT NULL,
          conditions JSON DEFAULT NULL,
          plain_english_summary TEXT DEFAULT NULL,
          valid_from DATE NOT NULL,
          valid_until DATE NOT NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `,
        )
        .catch(() => {});
      await db2
        .query(
          `
        CREATE TABLE IF NOT EXISTS user_cashback_tracking (
          id INT AUTO_INCREMENT PRIMARY KEY,
          user_id INT NOT NULL,
          offer_id INT NOT NULL,
          transaction_id INT NOT NULL,
          expected_cashback DECIMAL(10,2) NOT NULL,
          actual_cashback DECIMAL(10,2) DEFAULT NULL,
          expected_by DATE DEFAULT NULL,
          status ENUM('pending','received','underpaid','not_received') NOT NULL DEFAULT 'pending',
          notified TINYINT(1) NOT NULL DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_uct_user (user_id),
          INDEX idx_uct_txn (transaction_id),
          INDEX idx_uct_status (status)
        )
      `,
        )
        .catch(() => {});
      if (parseInt(offerCount[0]?.cnt || 0) === 0) {
        const futureDate = new Date();
        futureDate.setFullYear(futureDate.getFullYear() + 1);
        const fd = futureDate.toISOString().slice(0, 10);
        const today = new Date().toISOString().slice(0, 10);
        await db2
          .query(
            `
          INSERT INTO cashback_offers (offer_title, cashback_percent, max_cashback, min_transaction, applicable_merchants, conditions, plain_english_summary, valid_from, valid_until, platform) VALUES
          ('Swiggy 10% UPI Cashback', 10, 100, 200, 'swiggy', '{"payment_method":"upi"}', 'Get 10% cashback up to ₹100 on Swiggy orders paid via UPI. Min order ₹200.', ?, ?, 'swiggy'),
          ('Amazon 5% Cashback', 5, 200, 500, 'amazon', '{"payment_method":"credit_card"}', 'Get 5% cashback up to ₹200 on Amazon orders paid via Credit Card. Min order ₹500.', ?, ?, 'amazon'),
          ('Zomato 8% Cashback', 8, 80, 150, 'zomato', '{"payment_method":"upi"}', 'Get 8% cashback up to ₹80 on Zomato orders paid via UPI. Min order ₹150.', ?, ?, 'zomato'),
          ('Flipkart 6% Cashback', 6, 300, 1000, 'flipkart', '{"payment_method":"credit_card"}', 'Get 6% cashback up to ₹300 on Flipkart orders via Credit Card. Min order ₹1000.', ?, ?, 'flipkart'),
          ('All Merchants 2% UPI', 2, 50, 100, '*', '{"payment_method":"upi"}', 'Get 2% cashback up to ₹50 on any merchant when paying via UPI. Min ₹100.', ?, ?, 'other')
        `,
            [today, fd, today, fd, today, fd, today, fd, today, fd],
          )
          .catch(() => {});
        console.log("[Startup] Cashback offers seeded.");
      }

      // Check RBI repo rate
      const { checkAndUpdateRates } = require("./utils/rbiRateFetcher");
      await checkAndUpdateRates();

      // Run scraper only if no scraped schemes exist
      const [rows] = await db.query(
        'SELECT COUNT(*) AS cnt FROM loan_schemes WHERE source="scraped"',
      );
      if (rows[0].cnt === 0) {
        console.log(
          "[Startup] Running initial scrape for additional schemes...",
        );
        const { scrapeAll } = require("./utils/loanScraper");
        scrapeAll().catch((e) =>
          console.error("[Startup scrape error]", e.message),
        );
      }
    } catch (e) {
      console.error("[Startup error]", e.message);
    }
  }, 10000);

  // Background jobs
  require("./jobs")();
});
