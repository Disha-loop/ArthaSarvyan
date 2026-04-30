'use strict';
const db   = require('../config/db');
const Groq = require('groq-sdk');
const { decodeTransaction } = require('../utils/transactionService');

// ── GET /api/reconcile/month?month=2026-04 ────────────────────────────────────
exports.getMonth = async (req, res) => {
  try {
    const userId = req.user.id;
    const month  = req.query.month || new Date().toISOString().slice(0, 7);

    const [rows] = await db.query(
      `SELECT t.id, t.transaction_date, t.amount, t.type,
              t.raw_description, t.decoded_description, t.category,
              t.payment_method, t.bank_account_id, t.needs_review,
              t.notes, t.user_tag, t.merchant_name,
              b.bank_name
       FROM transactions t
       LEFT JOIN user_bank_accounts b ON b.id = t.bank_account_id
       WHERE t.user_id=? AND DATE_FORMAT(t.transaction_date,'%Y-%m')=?
         AND t.status='success'
       ORDER BY t.transaction_date DESC`,
      [userId, month]
    );

    // Stats
    const total       = rows.length;
    const reviewed    = rows.filter(r => !r.needs_review).length;
    const unreviewed  = rows.filter(r => r.needs_review).length;
    const untagged    = rows.filter(r => !r.category || r.category === 'other').length;
    const unassigned  = rows.filter(r => !r.bank_account_id).length;
    const totalDebit  = rows.filter(r => r.type === 'debit').reduce((s, r) => s + parseFloat(r.amount), 0);
    const totalCredit = rows.filter(r => r.type === 'credit').reduce((s, r) => s + parseFloat(r.amount), 0);

    // Category breakdown
    const catMap = {};
    rows.filter(r => r.type === 'debit').forEach(r => {
      const cat = r.category || 'other';
      catMap[cat] = (catMap[cat] || 0) + parseFloat(r.amount);
    });
    const categoryBreakdown = Object.entries(catMap)
      .sort((a, b) => b[1] - a[1])
      .map(([cat, amt]) => ({ category: cat, amount: amt }));

    // Biggest expense
    const biggestExpense = rows.filter(r => r.type === 'debit')
      .sort((a, b) => parseFloat(b.amount) - parseFloat(a.amount))[0] || null;

    // Most frequent merchant
    const merchantCount = {};
    rows.forEach(r => {
      const m = r.decoded_description || r.raw_description;
      merchantCount[m] = (merchantCount[m] || 0) + 1;
    });
    const topMerchant = Object.entries(merchantCount).sort((a, b) => b[1] - a[1])[0];

    // Busiest day
    const dayCount = {};
    rows.filter(r => r.type === 'debit').forEach(r => {
      const d = new Date(r.transaction_date).toLocaleDateString('en-IN', { weekday: 'long' });
      dayCount[d] = (dayCount[d] || 0) + parseFloat(r.amount);
    });
    const busiestDay = Object.entries(dayCount).sort((a, b) => b[1] - a[1])[0];

    // Previous month comparison
    const prevMonth = (() => {
      const d = new Date(month + '-01'); d.setMonth(d.getMonth() - 1);
      return d.toISOString().slice(0, 7);
    })();
    const [prevRows] = await db.query(
      `SELECT COALESCE(SUM(amount),0) AS total FROM transactions
       WHERE user_id=? AND type='debit' AND status='success'
       AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
      [userId, prevMonth]
    );
    const prevTotal = parseFloat(prevRows[0]?.total || 0);
    const vsLastMonth = prevTotal > 0
      ? Math.round(((totalDebit - prevTotal) / prevTotal) * 100) : null;

    // Bank accounts for dropdown
    const [banks] = await db.query(
      'SELECT id, bank_name, account_type FROM user_bank_accounts WHERE user_id=?',
      [userId]
    );

    res.json({
      month,
      transactions: rows.map(r => ({
        ...r,
        amount: parseFloat(r.amount),
        transaction_date: r.transaction_date,
      })),
      stats: {
        total, reviewed, unreviewed, untagged, unassigned,
        total_debit: totalDebit, total_credit: totalCredit,
        reconcile_pct: total > 0 ? Math.round((reviewed / total) * 100) : 0,
        vs_last_month: vsLastMonth,
        prev_total: prevTotal,
      },
      summary: {
        category_breakdown: categoryBreakdown,
        biggest_expense:    biggestExpense ? { desc: biggestExpense.decoded_description, amount: parseFloat(biggestExpense.amount) } : null,
        top_merchant:       topMerchant ? { name: topMerchant[0], count: topMerchant[1] } : null,
        busiest_day:        busiestDay  ? { day: busiestDay[0], amount: busiestDay[1] } : null,
      },
      banks,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── PUT /api/reconcile/:id — update single transaction ────────────────────────
exports.updateTransaction = async (req, res) => {
  try {
    const { category, bank_account_id, notes, user_tag, needs_review } = req.body;
    const updates = [], params = [];

    if (category !== undefined)       { updates.push('category=?');       params.push(category); }
    if (bank_account_id !== undefined) { updates.push('bank_account_id=?'); params.push(bank_account_id || null); }
    if (notes !== undefined)           { updates.push('notes=?');           params.push(notes); }
    if (user_tag !== undefined)        { updates.push('user_tag=?');        params.push(user_tag); }
    if (needs_review !== undefined)    { updates.push('needs_review=?');    params.push(needs_review ? 1 : 0); }

    if (!updates.length) return res.status(400).json({ error: 'Nothing to update.' });
    params.push(req.params.id, req.user.id);

    await db.query(
      `UPDATE transactions SET ${updates.join(',')} WHERE id=? AND user_id=?`,
      params
    );
    res.json({ message: 'Updated.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/reconcile/bulk-categorize — bulk update ────────────────────────
exports.bulkCategorize = async (req, res) => {
  try {
    const { ids, category, bank_account_id } = req.body;
    if (!ids?.length) return res.status(400).json({ error: 'No transaction IDs provided.' });

    const placeholders = ids.map(() => '?').join(',');
    const updates = [], params = [];

    if (category)       { updates.push('category=?');       params.push(category); }
    if (bank_account_id) { updates.push('bank_account_id=?'); params.push(bank_account_id); }
    updates.push('needs_review=0');

    params.push(...ids, req.user.id);
    await db.query(
      `UPDATE transactions SET ${updates.join(',')} WHERE id IN (${placeholders}) AND user_id=?`,
      params
    );
    res.json({ message: `Updated ${ids.length} transactions.`, count: ids.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/reconcile/auto-categorize — AI batch decode ────────────────────
exports.autoCategorize = async (req, res) => {
  try {
    const userId = req.user.id;
    const month  = req.body.month || new Date().toISOString().slice(0, 7);

    // Get uncategorized / needs_review transactions
    const [rows] = await db.query(
      `SELECT id, raw_description, decoded_description, category, amount, type
       FROM transactions
       WHERE user_id=? AND DATE_FORMAT(transaction_date,'%Y-%m')=?
         AND status='success' AND (needs_review=1 OR category='other' OR category IS NULL)
       LIMIT 50`,
      [userId, month]
    );

    if (!rows.length) return res.json({ message: 'All transactions already categorized.', updated: 0 });

    // First pass: use existing decodeTransaction
    const results = [];
    const stillUnknown = [];

    rows.forEach(r => {
      const { decoded, category, needs_review } = decodeTransaction(r.raw_description);
      if (!needs_review && category !== 'other') {
        results.push({ id: r.id, decoded, category, needs_review: 0 });
      } else {
        stillUnknown.push(r);
      }
    });

    // Second pass: Groq AI for remaining unknowns
    if (stillUnknown.length && process.env.GROQ_API_KEY) {
      try {
        const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
        const txList = stillUnknown.map(r =>
          `ID:${r.id} | "${r.raw_description}" | ₹${r.amount} | ${r.type}`
        ).join('\n');

        const prompt = `You are an Indian personal finance expert. Categorize these bank transactions.
For each transaction, return a JSON array with objects: {"id": <number>, "decoded": "<human readable name>", "category": "<category>"}

Valid categories: food, transport, shopping, entertainment, health, investment, subscription, salary, transfer, utilities, rent, insurance, emi, other

Transactions:
${txList}

Return ONLY a valid JSON array, no markdown.`;

        const response = await groq.chat.completions.create({
          model: 'llama-3.1-8b-instant',
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 1000,
          temperature: 0.1,
          response_format: { type: 'json_object' },
        });

        const content = response.choices[0].message.content;
        const parsed  = JSON.parse(content);
        const aiResults = Array.isArray(parsed) ? parsed : (parsed.transactions || parsed.results || []);

        aiResults.forEach(r => {
          if (r.id && r.category) {
            results.push({ id: r.id, decoded: r.decoded || r.category, category: r.category, needs_review: 0 });
          }
        });
      } catch (_) { /* AI failed — use rule-based only */ }
    }

    // Apply updates
    let updated = 0;
    for (const r of results) {
      await db.query(
        `UPDATE transactions SET decoded_description=?, category=?, needs_review=0
         WHERE id=? AND user_id=?`,
        [r.decoded, r.category, r.id, userId]
      );
      updated++;
    }

    res.json({ message: `Auto-categorized ${updated} transactions.`, updated, results });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/reconcile/export?month=2026-04&format=csv ────────────────────────
exports.exportMonth = async (req, res) => {
  try {
    const userId = req.user.id;
    const month  = req.query.month || new Date().toISOString().slice(0, 7);
    const format = req.query.format || 'csv';

    const [rows] = await db.query(
      `SELECT t.transaction_date, t.decoded_description, t.raw_description,
              t.amount, t.type, t.category, t.payment_method,
              b.bank_name, t.notes, t.user_tag
       FROM transactions t
       LEFT JOIN user_bank_accounts b ON b.id = t.bank_account_id
       WHERE t.user_id=? AND DATE_FORMAT(t.transaction_date,'%Y-%m')=?
         AND t.status='success'
       ORDER BY t.transaction_date DESC`,
      [userId, month]
    );

    if (format === 'csv') {
      const header = 'Date,Description,Raw Description,Amount,Type,Category,Payment Method,Bank Account,Notes,Tag\n';
      const csvRows = rows.map(r => [
        new Date(r.transaction_date).toLocaleDateString('en-IN'),
        `"${(r.decoded_description || '').replace(/"/g, '""')}"`,
        `"${(r.raw_description || '').replace(/"/g, '""')}"`,
        r.amount,
        r.type,
        r.category || 'other',
        r.payment_method || '',
        r.bank_name || 'Unassigned',
        `"${(r.notes || '').replace(/"/g, '""')}"`,
        r.user_tag || '',
      ].join(',')).join('\n');

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="finlife_${month}.csv"`);
      return res.send(header + csvRows);
    }

    res.json({ transactions: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/reconcile/available-months ──────────────────────────────────────
exports.availableMonths = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT DISTINCT DATE_FORMAT(transaction_date,'%Y-%m') AS month
       FROM transactions WHERE user_id=? AND status='success'
       ORDER BY month DESC LIMIT 12`,
      [req.user.id]
    );
    res.json(rows.map(r => r.month));
  } catch (err) { res.status(500).json({ error: err.message }); }
};
