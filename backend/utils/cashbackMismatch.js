const db = require("../config/db");

module.exports = {
  run: async () => {
    const [rows] = await db.query(
      `SELECT id, user_id, transaction_id, expected_cashback, actual_cashback FROM user_cashback_tracking
       WHERE status = 'pending' AND expected_by < CURDATE()`,
    );

    for (const row of rows) {
      const expected = parseFloat(row.expected_cashback) || 0;
      const actual =
        row.actual_cashback !== null ? parseFloat(row.actual_cashback) : 0;
      let status = "not_received";
      let message = "Expected cashback not credited.";

      if (actual > 0 && actual < expected) {
        status = "underpaid";
        message = `You received less cashback than expected. Expected ₹${expected.toFixed(2)}, received ₹${actual.toFixed(2)}.`;
      } else if (actual >= expected && expected > 0) {
        status = "received";
        message = null;
      }

      if (row.actual_cashback === null) {
        status = "not_received";
      }

      await db.query("UPDATE user_cashback_tracking SET status=? WHERE id=?", [
        status,
        row.id,
      ]);

      if (message) {
        const title =
          status === "underpaid"
            ? "Cashback Underpaid"
            : "Cashback Not Received";
        const [existing] = await db.query(
          "SELECT id FROM notifications WHERE user_id=? AND title=? AND DATE(created_at)=CURDATE() LIMIT 1",
          [row.user_id, title],
        );
        if (!existing.length) {
          await db
            .query(
              "INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)",
              [row.user_id, title, message, "cashback_alert", "high"],
            )
            .catch(() => {});
        }
      }
    }
  },
};