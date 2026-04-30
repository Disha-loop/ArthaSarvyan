'use strict';
const db      = require('../config/db');
const Groq    = require('groq-sdk');
const multer  = require('multer');
const fs      = require('fs');
const path    = require('path');

// ── Multer — memory storage for bill uploads ──────────────────────────────────
const storage = multer.memoryStorage();
exports.billUpload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = ['.jpg','.jpeg','.png','.pdf','.webp'];
    cb(null, ok.includes(path.extname(file.originalname).toLowerCase()));
  },
});

// ── Ensure flat_size + city columns exist on users ────────────────────────────
const ensureUserCols = async () => {
  await db.query(`ALTER TABLE users ADD COLUMN flat_size INT DEFAULT NULL`).catch(() => {});
  await db.query(`ALTER TABLE users ADD COLUMN city VARCHAR(100) DEFAULT NULL`).catch(() => {});
};

// ── Detect if a transaction is maintenance ────────────────────────────────────
const isMaintenance = (category, description) => {
  if (category === 'rent') return true;
  const d = (description || '').toLowerCase();
  return d.includes('maintenance') || d.includes('society') || d.includes('rwa') || d.includes('apartment');
};

// ── Safely parse notes field (may be plain text or JSON) ─────────────────────
const safeParseNotes = (notes) => {
  if (!notes) return {};
  if (typeof notes === 'object') return notes;
  try { return JSON.parse(notes); } catch (_) { return {}; }
};

// ── Parse breakdown from notes JSON ──────────────────────────────────────────
const parseBreakdown = (notes) => {
  if (!notes) return null;
  try {
    const parsed = safeParseNotes(notes);
    const breakdown = {};
    let hasItems = false;
    for (const [k, v] of Object.entries(parsed)) {
      if (!k.startsWith('_') && parseFloat(v) > 0) {
        breakdown[k] = parseFloat(v);
        hasItems = true;
      }
    }
    return hasItems ? breakdown : null;
  } catch (_) { return null; }
};

// ── Generate plain English insight ───────────────────────────────────────────
const generateInsight = (amount, breakdown, prevAmount) => {
  const parts = [];
  if (breakdown) {
    const sorted = Object.entries(breakdown).sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, 3).map(([k, v]) =>
      `₹${v.toLocaleString('en-IN')} to ${k}`
    ).join(', ');
    parts.push(`You paid ₹${amount.toLocaleString('en-IN')} this month. ${top}.`);
    const highest = sorted[0];
    const pct = Math.round((highest[1] / amount) * 100);
    parts.push(`${highest[0].charAt(0).toUpperCase() + highest[0].slice(1)} is your biggest expense at ${pct}% of total.`);
  } else {
    parts.push(`You paid ₹${amount.toLocaleString('en-IN')} this month. No itemized breakdown was provided by your society.`);
  }
  if (prevAmount && prevAmount > 0) {
    const diff = amount - prevAmount;
    const pct  = Math.round((diff / prevAmount) * 100);
    if (pct > 0) parts.push(`This is ₹${Math.abs(diff).toLocaleString('en-IN')} (${pct}%) more than last month.`);
    else if (pct < 0) parts.push(`This is ₹${Math.abs(diff).toLocaleString('en-IN')} (${Math.abs(pct)}%) less than last month.`);
  }
  return parts.join(' ');
};

// ── POST /api/maintenance/add ─────────────────────────────────────────────────
exports.add = async (req, res) => {
  try {
    await ensureUserCols();
    const {
      payment_month, amount, society_name,
      security = 0, cleaning = 0, electricity = 0,
      repairs = 0, other = 0, flat_size,
    } = req.body;

    if (!payment_month || !amount || parseFloat(amount) <= 0)
      return res.status(400).json({ error: 'payment_month and amount are required.' });

    const userId = req.user.id;
    const amt    = parseFloat(amount);

    // Update flat_size on user profile if provided
    if (flat_size && parseFloat(flat_size) > 0) {
      await db.query(`UPDATE users SET flat_size=? WHERE id=?`, [parseFloat(flat_size), userId]).catch(() => {});
    }

    // Build breakdown JSON
    const breakdownItems = { security: parseFloat(security), cleaning: parseFloat(cleaning), electricity: parseFloat(electricity), repairs: parseFloat(repairs), other: parseFloat(other) };
    const hasBreakdown   = Object.values(breakdownItems).some(v => v > 0);
    const notesObj       = {
      _society:       society_name || null,
      _has_breakdown: hasBreakdown,
      ...breakdownItems,
    };

    // Insert into transactions
    const txnDate = payment_month + '-01';
    const desc    = `Apartment Maintenance${society_name ? ' — ' + society_name : ''}`;
    const [result] = await db.query(
      `INSERT INTO transactions (user_id, transaction_date, amount, type, raw_description, decoded_description, category, payment_method, notes, status)
       VALUES (?, ?, ?, 'debit', ?, ?, 'rent', 'netbanking', ?, 'success')`,
      [userId, txnDate, amt, desc, desc, JSON.stringify(notesObj)]
    );

    // Fetch previous month amount for anomaly detection
    const prevMonth = (() => {
      const d = new Date(txnDate); d.setMonth(d.getMonth() - 1);
      return d.toISOString().slice(0, 7);
    })();
    const [prevRows] = await db.query(
      `SELECT SUM(amount) AS total FROM transactions
       WHERE user_id=? AND category='rent' AND DATE_FORMAT(transaction_date,'%Y-%m')=?`,
      [userId, prevMonth]
    );
    const prevAmt = parseFloat(prevRows[0]?.total || 0);

    // Anomaly detection
    const isSuddenIncrease = prevAmt > 0 && amt > prevAmt * 1.2;
    const increasePct      = prevAmt > 0 ? Math.round(((amt - prevAmt) / prevAmt) * 100) : 0;

    // Notifications
    if (!hasBreakdown) {
      await db.query(
        `INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,'general','medium')`,
        [userId,
         '⚠️ No Breakdown for Maintenance Payment',
         `Your maintenance payment of ₹${amt.toLocaleString('en-IN')} for ${payment_month} has no itemized breakdown. Request one from your society/RWA.`]
      ).catch(() => {});
    }

    if (isSuddenIncrease) {
      await db.query(
        `INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,'general','high')`,
        [userId,
         `📈 Maintenance Increased ${increasePct}%`,
         `Your maintenance for ${payment_month} (₹${amt.toLocaleString('en-IN')}) is ${increasePct}% higher than ${prevMonth} (₹${prevAmt.toLocaleString('en-IN')}). Ask your society for justification.`]
      ).catch(() => {});
    }

    res.status(201).json({
      id:               result.insertId,
      payment_month,
      amount:           amt,
      has_breakdown:    hasBreakdown,
      anomaly_detected: isSuddenIncrease,
      increase_pct:     increasePct,
      message:          'Maintenance payment recorded.',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/maintenance/dashboard ───────────────────────────────────────────
exports.dashboard = async (req, res) => {
  try {
    await ensureUserCols();
    const userId = req.user.id;

    // Get user flat_size
    const [userRow] = await db.query('SELECT flat_size, city FROM users WHERE id=?', [userId]);
    const flatSize  = parseFloat(userRow[0]?.flat_size || 0);

    // Fetch last 12 months of maintenance transactions
    const [rows] = await db.query(
      `SELECT id, transaction_date, amount, notes,
              DATE_FORMAT(transaction_date,'%Y-%m') AS month
       FROM transactions
       WHERE user_id=? AND category='rent' AND type='debit'
       ORDER BY transaction_date DESC LIMIT 12`,
      [userId]
    );

    if (!rows.length) {
      return res.json({
        monthly_trend: [], alerts: [], transparency_score: 0,
        avg_monthly: 0, total_paid: 0, flat_size: flatSize,
        insights: 'No maintenance payments recorded yet. Add your first payment above.',
      });
    }

    // Build monthly data
    const monthly = rows.map((r, idx) => {
      const amt      = parseFloat(r.amount);
      const notes    = safeParseNotes(r.notes);
      const breakdown = parseBreakdown(r.notes);
      const hasBreakdown = !!(notes._has_breakdown && breakdown);
      const prevAmt  = idx < rows.length - 1 ? parseFloat(rows[idx + 1].amount) : 0;
      const anomaly  = prevAmt > 0 && amt > prevAmt * 1.2;
      const costPerSqft = flatSize > 0 ? parseFloat((amt / flatSize).toFixed(2)) : null;

      return {
        id:            r.id,
        month:         r.month,
        amount:        amt,
        society:       notes._society || null,
        has_breakdown: hasBreakdown,
        breakdown:     breakdown || {},
        cost_per_sqft: costPerSqft,
        anomaly:       anomaly,
        increase_pct:  prevAmt > 0 ? Math.round(((amt - prevAmt) / prevAmt) * 100) : 0,
        insight:       generateInsight(amt, breakdown, prevAmt),
      };
    });

    // Alerts
    const alerts = [];
    monthly.forEach(m => {
      if (!m.has_breakdown)
        alerts.push({ type: 'warning', month: m.month, message: `No breakdown provided for ${m.month} (₹${m.amount.toLocaleString('en-IN')})` });
      if (m.anomaly)
        alerts.push({ type: 'danger', month: m.month, message: `Maintenance increased ${m.increase_pct}% in ${m.month} vs previous month` });
    });

    // Summary stats
    const totalPaid    = monthly.reduce((s, m) => s + m.amount, 0);
    const avgMonthly   = Math.round(totalPaid / monthly.length);
    const withBreakdown = monthly.filter(m => m.has_breakdown).length;
    const transparencyScore = Math.round((withBreakdown / monthly.length) * 100);
    const currentMonth = monthly[0];
    const avgCostPerSqft = flatSize > 0 ? parseFloat((avgMonthly / flatSize).toFixed(2)) : null;

    res.json({
      monthly_trend:      monthly,
      alerts,
      transparency_score: transparencyScore,
      avg_monthly:        avgMonthly,
      total_paid:         totalPaid,
      current_month:      currentMonth,
      flat_size:          flatSize,
      avg_cost_per_sqft:  avgCostPerSqft,
      insights:           currentMonth?.insight || '',
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/maintenance/breakdown/:month ─────────────────────────────────────
exports.breakdown = async (req, res) => {
  try {
    const userId = req.user.id;
    const month  = req.params.month; // e.g. 2026-04

    const [rows] = await db.query(
      `SELECT id, amount, notes, DATE_FORMAT(transaction_date,'%Y-%m') AS month
       FROM transactions
       WHERE user_id=? AND category='rent' AND DATE_FORMAT(transaction_date,'%Y-%m')=?
       ORDER BY transaction_date DESC LIMIT 1`,
      [userId, month]
    );

    if (!rows.length)
      return res.status(404).json({ error: `No maintenance payment found for ${month}.` });

    const r         = rows[0];
    const amt       = parseFloat(r.amount);
    const notes     = safeParseNotes(r.notes);
    const breakdown = parseBreakdown(r.notes);

    // Pie chart data
    const chartData = breakdown
      ? Object.entries(breakdown).map(([label, value]) => ({
          label: label.charAt(0).toUpperCase() + label.slice(1),
          value,
          percent: Math.round((value / amt) * 100),
        }))
      : [];

    res.json({
      month,
      amount:        amt,
      society:       notes._society || null,
      has_breakdown: !!breakdown,
      breakdown:     breakdown || {},
      chart_data:    chartData,
      insight:       generateInsight(amt, breakdown, null),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── PUT /api/maintenance/profile ──────────────────────────────────────────────
exports.updateProfile = async (req, res) => {
  try {
    await ensureUserCols();
    const { flat_size, city } = req.body;
    await db.query(`UPDATE users SET flat_size=?, city=? WHERE id=?`,
      [flat_size || null, city || null, req.user.id]);
    res.json({ message: 'Profile updated.', flat_size, city });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/maintenance/parse-bill  (AI bill parser) ────────────────────────
exports.parseBill = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });

    const ext = path.extname(req.file.originalname).toLowerCase();
    let billText = '';

    if (ext === '.pdf') {
      const zlib = require('zlib');
      const buf  = req.file.buffer;

      // ── Step 1: Build ToUnicode map from CMap streams ─────────────────────
      const toUnicode = {};
      const cmapRegex = /beginbfchar([\s\S]*?)endbfchar/g;
      const cmapRangeRegex = /beginbfrange([\s\S]*?)endbfrange/g;

      const allText = buf.toString('binary');
      // Decompress all streams first
      const decompressedAll = [];
      const sr = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
      let sm;
      while ((sm = sr.exec(allText)) !== null) {
        try {
          decompressedAll.push(zlib.inflateSync(Buffer.from(sm[1], 'binary')).toString('utf8'));
        } catch(_) {
          decompressedAll.push(sm[1]);
        }
      }
      const fullDecompressed = decompressedAll.join('\n');

      // Parse bfchar mappings: <src> <dst>
      let cm;
      while ((cm = cmapRegex.exec(fullDecompressed)) !== null) {
        const pairs = [...cm[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)];
        pairs.forEach(([, src, dst]) => {
          try {
            toUnicode[src.toLowerCase()] = Buffer.from(dst, 'hex').toString('utf16be') ||
              String.fromCodePoint(parseInt(dst, 16));
          } catch(_) {}
        });
      }
      // Parse bfrange mappings: <start> <end> <dst>
      while ((cm = cmapRangeRegex.exec(fullDecompressed)) !== null) {
        const ranges = [...cm[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)];
        ranges.forEach(([, start, end, dst]) => {
          const s = parseInt(start, 16), e = parseInt(end, 16), d = parseInt(dst, 16);
          for (let i = s; i <= e; i++) {
            toUnicode[i.toString(16).padStart(start.length, '0')] =
              String.fromCodePoint(d + (i - s));
          }
        });
      }

      // ── Step 2: Extract text using ToUnicode map ──────────────────────────
      const texts = [];
      const decodeHex = (hex) => {
        let result = '';
        for (let i = 0; i < hex.length; i += 2) {
          const code = hex.slice(i, i + 2).toLowerCase();
          result += toUnicode[code] || toUnicode[code.padStart(4,'0')] ||
            (parseInt(code, 16) > 31 ? String.fromCharCode(parseInt(code, 16)) : ' ');
        }
        return result;
      };

      decompressedAll.forEach(stream => {
        // Hex arrays: [<hex> num <hex> ...] TJ
        [...stream.matchAll(/\[([^\]]+)\]\s*TJ/g)].forEach(a => {
          let word = '';
          [...a[1].matchAll(/<([0-9a-fA-F]+)>|(-?\d+\.?\d*)/g)].forEach(m => {
            if (m[1]) word += decodeHex(m[1]);
            else if (m[2] && parseFloat(m[2]) < -100) { texts.push(word); word = ''; }
          });
          if (word.trim()) texts.push(word);
        });
        // Single hex: <hex> Tj
        [...stream.matchAll(/<([0-9a-fA-F]+)>\s*Tj/g)].forEach(m => {
          texts.push(decodeHex(m[1]));
        });
        // Plain strings: (text) Tj
        [...stream.matchAll(/\(([^)\\]*(?:\\.[^)\\]*)*)\)\s*Tj/g)].forEach(m => {
          texts.push(m[1].replace(/\\/g, ''));
        });
      });

      billText = texts.map(t => t.trim()).filter(t => t.length > 0).join(' ')
        .replace(/\s+/g, ' ').trim();

      // ── Step 3: Validate — if still garbage, use number extraction ────────
      const alphaRatio = billText.length > 0
        ? (billText.match(/[a-zA-Z0-9]/g) || []).length / billText.length : 0;

      if (alphaRatio < 0.45 || billText.length < 50) {
        // Extract all numbers and PDF keywords as hints for AI
        const nums = [...new Set(
          [...fullDecompressed.matchAll(/\b(\d{1,2},\d{3}|\d{3,6})\b/g)].map(m => m[1].replace(',',''))
        )].filter(n => parseInt(n) > 0 && parseInt(n) < 1000000);
        const words = [...new Set(
          [...fullDecompressed.matchAll(/[A-Za-z]{4,}/g)].map(m => m[0])
            .filter(w => !['endobj','stream','endstream','startxref','xref','trailer','Length','Filter','FlateDecode','Type','Font','Page','Pages','Catalog','Resources','MediaBox','Contents','Subtype','BaseFont','Encoding','ToUnicode','FontDescriptor','Widths','FirstChar','LastChar','Flags','ItalicAngle','Ascent','Descent','CapHeight','StemV','FontBBox','FontFile','FontName','Registry','Ordering','Supplement','CMapName','CMapType','usecmap','begincodespacerange','endcodespacerange','beginbfchar','endbfchar','beginbfrange','endbfrange','cmapname','Adobe','Identity'].includes(w))
        )].slice(0, 40);
        billText = `Numbers in bill: ${nums.join(', ')}\nKeywords: ${words.join(', ')}`;
      }
    } else {
      billText = `Image bill: ${req.file.originalname}`;
    }

    if (!billText || billText.length < 10)
      return res.status(400).json({ error: 'Could not read this PDF. Please enter values manually.' });

    console.log('[PARSE] Text sent to AI:', billText.slice(0, 400));

    // ── Step 4: Send to Groq ──────────────────────────────────────────────────
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

    const prompt = `You are an expert at reading Indian apartment maintenance and rent bills.
Given the bill content below, extract values and return ONLY this JSON (no markdown):

{"total_amount":0,"payment_month":"2026-04","society_name":"Society Name","security":0,"cleaning":0,"electricity":0,"repairs":0,"other":0,"confidence":0}

Rules:
- total_amount = final Total Payable number (e.g. 19898)
- payment_month = YYYY-MM from invoice month
- society_name = plain letters and spaces only, max 50 chars
- security = security/guard charges
- cleaning = cleaning + housekeeping + garbage + maintenance charges combined
- electricity = electricity + power + lift + electricity duty combined  
- repairs = repair + AMC + lift maintenance combined
- other = water + parking + GST + tax + development fund + rest combined
- confidence = 90 if total found and 2+ line items, else 50

Bill content:
${billText.slice(0, 3000)}`;

    let extracted = {};
    try {
      const r = await groq.chat.completions.create({
        model: 'llama-3.1-8b-instant',
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 400,
        temperature: 0,
        response_format: { type: 'json_object' },
      });
      extracted = JSON.parse(r.choices[0].message.content);
    } catch(_) {
      return res.status(500).json({ error: 'AI could not parse this bill. Please enter values manually.' });
    }

    // Sanitize
    extracted.society_name  = (extracted.society_name || '').replace(/[^a-zA-Z0-9\s,.\-]/g, '').trim().slice(0, 60) || 'Unknown Society';
    extracted.total_amount  = parseFloat(extracted.total_amount)  || 0;
    extracted.security      = parseFloat(extracted.security)      || 0;
    extracted.cleaning      = parseFloat(extracted.cleaning)      || 0;
    extracted.electricity   = parseFloat(extracted.electricity)   || 0;
    extracted.repairs       = parseFloat(extracted.repairs)       || 0;
    extracted.other         = parseFloat(extracted.other)         || 0;
    const confidence        = parseInt(extracted.confidence)      || 0;
    extracted.confidence    = confidence;

    res.json({
      extracted,
      confidence,
      message: confidence >= 70
        ? `Bill parsed (${confidence}% confidence). Review and confirm.`
        : `Low confidence (${confidence}%) — verify all fields carefully.`,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/maintenance/last-template ────────────────────────────────────────
exports.lastTemplate = async (req, res) => {
  try {
    const userId = req.user.id;
    const [rows] = await db.query(
      `SELECT amount, notes, DATE_FORMAT(transaction_date,'%Y-%m') AS month
       FROM transactions
       WHERE user_id=? AND category='rent' AND type='debit'
       ORDER BY transaction_date DESC LIMIT 1`,
      [userId]
    );
    if (!rows.length) return res.status(404).json({ error: 'No previous payment found.' });

    const r         = rows[0];
    const notes     = safeParseNotes(r.notes);
    const breakdown = parseBreakdown(r.notes);

    res.json({
      last_month:   r.month,
      amount:       parseFloat(r.amount),
      society_name: notes._society || null,
      security:     breakdown?.security     || 0,
      cleaning:     breakdown?.cleaning     || 0,
      electricity:  breakdown?.electricity  || 0,
      repairs:      breakdown?.repairs      || 0,
      other:        breakdown?.other        || 0,
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
