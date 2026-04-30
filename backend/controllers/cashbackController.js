const db = require("../config/db");

const parseJson = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  if (typeof value !== "string") return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const normalizeList = (value) => {
  if (!value && value !== 0) return [];
  if (Array.isArray(value)) return value.filter(Boolean);
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed.filter(Boolean) : [trimmed];
      } catch {
        // fall through
      }
    }
    return trimmed
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (typeof value === "object") {
    return Object.values(value).flatMap((v) => normalizeList(v));
  }
  return [];
};

const merchantMatches = (merchantName, merchantPatterns) => {
  if (!merchantPatterns || merchantPatterns.length === 0) return true;
  if (!merchantName) return false;
  const normalizedMerchant = merchantName.toString().toLowerCase();
  return merchantPatterns.some((pattern) => {
    if (!pattern) return false;
    const candidate = pattern.toString().trim().toLowerCase();
    if (!candidate) return false;
    if (candidate === "*" || candidate === "all") return true;
    if (candidate.startsWith("*") && candidate.endsWith("*")) {
      return normalizedMerchant.includes(candidate.slice(1, -1));
    }
    if (candidate.startsWith("*")) {
      return normalizedMerchant.endsWith(candidate.slice(1));
    }
    if (candidate.endsWith("*")) {
      return normalizedMerchant.startsWith(candidate.slice(0, -1));
    }
    return (
      normalizedMerchant === candidate ||
      normalizedMerchant.includes(candidate) ||
      candidate.includes(normalizedMerchant)
    );
  });
};

const conditionsMatch = (conditions, payment_method, user_id, amount) => {
  if (!conditions) return true;
  const normalizedMethod = (payment_method || "").toString().toLowerCase();
  const paymentMethods = normalizeList(
    conditions.payment_method ||
      conditions.payment_methods ||
      conditions.payment_methods_allowed ||
      conditions.allowed_payment_methods,
  );
  if (paymentMethods.length) {
    const methodMatch = paymentMethods.some(
      (entry) => normalizedMethod === entry.toString().toLowerCase(),
    );
    if (!methodMatch) return false;
  }

  if (conditions.allowed_users) {
    const allowedUsers = normalizeList(conditions.allowed_users).map((u) =>
      u.toString(),
    );
    if (allowedUsers.length && !allowedUsers.includes(user_id?.toString()))
      return false;
  }
  if (conditions.blocked_users) {
    const blockedUsers = normalizeList(conditions.blocked_users).map((u) =>
      u.toString(),
    );
    if (blockedUsers.length && blockedUsers.includes(user_id?.toString()))
      return false;
  }

  if (conditions.min_transaction && amount !== undefined) {
    const minTxn = parseFloat(conditions.min_transaction);
    if (!Number.isNaN(minTxn) && parseFloat(amount) < minTxn) return false;
  }
  if (conditions.max_transaction && amount !== undefined) {
    const maxTxn = parseFloat(conditions.max_transaction);
    if (!Number.isNaN(maxTxn) && parseFloat(amount) > maxTxn) return false;
  }
  return true;
};

const computeCashback = (offer, amount) => {
  const transactionAmount = parseFloat(amount);
  if (Number.isNaN(transactionAmount) || transactionAmount <= 0) return 0;
  const cashbackPercent = parseFloat(offer.cashback_percent) || 0;
  let cashback = (cashbackPercent * transactionAmount) / 100;
  if (
    offer.max_cashback !== null &&
    offer.max_cashback !== undefined &&
    offer.max_cashback !== ""
  ) {
    const maxCashback = parseFloat(offer.max_cashback);
    if (!Number.isNaN(maxCashback)) cashback = Math.min(cashback, maxCashback);
  }
  return Number(cashback.toFixed(2));
};

const explainOffer = (offer) => {
  if (!offer) return "No cashback offer information available.";
  if (offer.plain_english_summary) return offer.plain_english_summary;
  const segments = [];
  if (offer.cashback_percent)
    segments.push(`Get ${offer.cashback_percent}% cashback`);
  if (offer.max_cashback) segments.push(`up to ₹${offer.max_cashback}`);
  if (offer.min_transaction)
    segments.push(`on minimum ₹${offer.min_transaction}`);

  const merchants = normalizeList(
    offer.applicable_merchants ||
      offer.applicable_merchant ||
      offer.applicable_merchants_json,
  );
  if (merchants.length) {
    const preview =
      merchants.length > 2
        ? merchants.slice(0, 2).join(", ") + ", etc."
        : merchants.join(", ");
    segments.push(`at ${preview}`);
  }

  const parsedConditions = parseJson(offer.conditions);
  const paymentMethods = normalizeList(
    parsedConditions?.payment_method ||
      parsedConditions?.payment_methods ||
      parsedConditions?.allowed_payment_methods,
  );
  if (paymentMethods.length) {
    segments.push(`using ${paymentMethods.join(", ")}`);
  }

  if (segments.length === 0) {
    return offer.offer_title || "Cashback offer available.";
  }
  return segments.join(" ");
};

const findBestOffer = (offers, params) => {
  const candidates = [];
  for (const offer of offers) {
    if (!offer || offer.is_active === 0) continue;
    if (
      !conditionsMatch(
        parseJson(offer.conditions),
        params.payment_method,
        params.user_id,
        params.amount,
      )
    )
      continue;
    const merchantList = normalizeList(
      offer.applicable_merchants ||
        offer.applicable_merchant ||
        offer.applicable_merchants_json,
    );
    if (!merchantMatches(params.merchant_name, merchantList)) continue;
    if (
      offer.min_transaction &&
      parseFloat(params.amount) < parseFloat(offer.min_transaction)
    )
      continue;
    const expected_cashback = computeCashback(offer, params.amount);
    if (expected_cashback <= 0) continue;
    candidates.push({
      offer,
      expected_cashback,
      plain_english_summary: explainOffer(offer),
    });
  }
  if (!candidates.length) return null;
  return candidates.sort(
    (a, b) => b.expected_cashback - a.expected_cashback,
  )[0];
};

exports.predictCashback = async (req, res) => {
  try {
    const user_id = req.user?.id;
    const { amount, merchant_name, payment_method } = req.body;
    if (!amount || !merchant_name || !payment_method) {
      return res
        .status(400)
        .json({
          error: "amount, merchant_name and payment_method are required.",
        });
    }
    const [rows] = await db.query(
      `SELECT * FROM cashback_offers WHERE is_active = 1 AND valid_from <= CURDATE() AND valid_until >= CURDATE()`,
    );
    const best = findBestOffer(rows, {
      amount,
      merchant_name,
      payment_method,
      user_id,
    });
    if (!best) {
      return res.json({
        offer_id: null,
        expected_cashback: 0,
        plain_english_summary:
          "No active cashback offer matches this transaction.",
      });
    }
    res.json({
      offer_id: best.offer.id,
      expected_cashback: best.expected_cashback,
      plain_english_summary: best.plain_english_summary,
      offer_title: best.offer.offer_title || null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.trackCashback = async (req, res) => {
  try {
    const user_id = req.user?.id;
    const { transaction_id, offer_id, expected_cashback, expected_by, amount } =
      req.body;
    if (!transaction_id)
      return res.status(400).json({ error: "transaction_id is required." });
    if (!offer_id)
      return res.status(400).json({ error: "offer_id is required." });
    let expectedCashback = parseFloat(expected_cashback);

    if (Number.isNaN(expectedCashback) || expectedCashback <= 0) {
      if (!amount) {
        return res
          .status(400)
          .json({
            error:
              "expected_cashback or amount is required to compute expected cashback.",
          });
      }
      const [offerRows] = await db.query(
        "SELECT * FROM cashback_offers WHERE id=? AND is_active=1",
        [offer_id],
      );
      if (!offerRows.length)
        return res.status(404).json({ error: "Offer not found." });
      expectedCashback = computeCashback(offerRows[0], amount);
      if (expectedCashback <= 0) {
        return res
          .status(400)
          .json({
            error: "Expected cashback is zero for this offer and amount.",
          });
      }
    }

    const [result] = await db.query(
      `INSERT INTO user_cashback_tracking (user_id, offer_id, transaction_id, expected_cashback, expected_by, status)
       VALUES (?, ?, ?, ?, COALESCE(?, DATE_ADD(CURDATE(), INTERVAL 3 DAY)), 'pending')`,
      [
        user_id,
        offer_id,
        transaction_id,
        expectedCashback,
        expected_by || null,
      ],
    );

    res
      .status(201)
      .json({
        id: result.insertId,
        transaction_id,
        offer_id,
        expected_cashback: expectedCashback,
      });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.updateCashback = async (req, res) => {
  try {
    const user_id = req.user?.id;
    const { transaction_id, actual_cashback } = req.body;
    if (
      !transaction_id ||
      actual_cashback === undefined ||
      actual_cashback === null
    ) {
      return res
        .status(400)
        .json({ error: "transaction_id and actual_cashback are required." });
    }
    const [rows] = await db.query(
      "SELECT expected_cashback FROM user_cashback_tracking WHERE transaction_id=? AND user_id=? ORDER BY id DESC LIMIT 1",
      [transaction_id, user_id],
    );
    if (!rows.length)
      return res
        .status(404)
        .json({ error: "Cashback tracking record not found." });
    const expectedCashback = parseFloat(rows[0].expected_cashback) || 0;
    const actualCashback = parseFloat(actual_cashback) || 0;
    let status = "received";
    if (actualCashback === 0) status = "not_received";
    else if (actualCashback < expectedCashback) status = "underpaid";

    await db.query(
      "UPDATE user_cashback_tracking SET actual_cashback=?, status=? WHERE transaction_id=? AND user_id=?",
      [actualCashback, status, transaction_id, user_id],
    );
    res.json({ transaction_id, actual_cashback: actualCashback, status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.getDashboard = async (req, res) => {
  try {
    const user_id = req.user?.id;
    const [rows] = await db.query(
      `SELECT uct.*, o.offer_title, o.plain_english_summary, o.cashback_percent, o.max_cashback, o.min_transaction, t.merchant_name, t.amount AS transaction_amount, t.payment_method, t.raw_description
       FROM user_cashback_tracking uct
       LEFT JOIN cashback_offers o ON o.id = uct.offer_id
       LEFT JOIN transactions t ON t.id = uct.transaction_id
       WHERE uct.user_id = ?
       ORDER BY uct.id DESC
       LIMIT 100`,
      [user_id],
    );

    const today = new Date();
    const tracking = rows.map((row) => {
      const expectedBy = row.expected_by ? new Date(row.expected_by) : null;
      const issue =
        row.status === "pending" && expectedBy && expectedBy < today;
      return {
        ...row,
        expected_cashback: parseFloat(row.expected_cashback) || 0,
        actual_cashback:
          row.actual_cashback !== null ? parseFloat(row.actual_cashback) : null,
        plain_english_summary: row.plain_english_summary || explainOffer(row),
        offer_title: row.offer_title || null,
        is_overdue: issue,
      };
    });

    const counts = tracking.reduce(
      (acc, item) => {
        acc[item.status] = (acc[item.status] || 0) + 1;
        if (item.is_overdue) acc.overdue += 1;
        return acc;
      },
      { pending: 0, received: 0, underpaid: 0, not_received: 0, overdue: 0 },
    );

    res.json({ tracking, counts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};