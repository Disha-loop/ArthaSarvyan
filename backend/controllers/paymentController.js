const Razorpay = require('razorpay');
const crypto = require('crypto');
const db = require('../config/db');
const { transferMoney } = require('../services/p2pTransferService');
const lifecycle = require('../services/transactionLifecycleService');

const getRazorpay = () => {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    throw new Error('Razorpay keys not configured in .env');
  }
  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
  });
};

// ── POST /api/payments/order ── Create a one-time payment order
exports.createOrder = async (req, res) => {
  try {
    const { amount, currency = 'INR', description, receipt } = req.body;
    const rzp = getRazorpay();
    const order = await rzp.orders.create({
      amount: Math.round(parseFloat(amount) * 100), // paise
      currency,
      receipt: receipt || 'rcpt_' + Date.now(),
      notes: { user_id: req.user.id, description: description || '' }
    });

    await db.query(
      'INSERT INTO payment_transactions (user_id, razorpay_order_id, amount, currency, status, description, receipt) VALUES (?,?,?,?,?,?,?)',
      [req.user.id, order.id, amount, currency, 'created', description || null, order.receipt]
    );

    res.json({ order_id: order.id, amount: order.amount, currency: order.currency, key: process.env.RAZORPAY_KEY_ID });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/verify ── Verify payment signature after success
exports.verifyPayment = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const body = razorpay_order_id + '|' + razorpay_payment_id;
    const expectedSig = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(body).digest('hex');

    if (expectedSig !== razorpay_signature) {
      // Mark payment_transactions as failed on bad signature
      await lifecycle.updatePaymentTxnStatus(razorpay_order_id, 'failed', {
        failureReason: 'Invalid payment signature'
      }).catch(() => {});
      return res.status(400).json({ error: 'Payment verification failed. Invalid signature.' });
    }

    // Mark gateway payment as captured
    await lifecycle.updatePaymentTxnStatus(razorpay_order_id, 'captured', {
      razorpayPaymentId: razorpay_payment_id
    });

    // Sync to transactions table (idempotent — safe to call multiple times)
    try {
      const [ptRows] = await db.query(
        'SELECT * FROM payment_transactions WHERE razorpay_order_id = ? AND user_id = ?',
        [razorpay_order_id, req.user.id]
      );
      if (ptRows.length) {
        const pt = ptRows[0];
        await lifecycle.syncCapturedPayment({
          userId:             req.user.id,
          amount:             pt.amount,
          description:        pt.description,
          razorpayPaymentId:  razorpay_payment_id,
        });
      }
    } catch (syncErr) {
      console.error('[verifyPayment] transactions sync failed:', syncErr.message);
    }

    res.json({ success: true, payment_id: razorpay_payment_id, message: 'Payment verified successfully.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/mandate ── Create a recurring subscription/mandate
exports.createMandate = async (req, res) => {
  try {
    const { service_name, amount, frequency = 'monthly', notes } = req.body;
    const rzp = getRazorpay();

    // Create a Razorpay plan
    const intervalMap = { weekly: { interval: 1, period: 'weekly' }, monthly: { interval: 1, period: 'monthly' }, quarterly: { interval: 3, period: 'monthly' }, yearly: { interval: 1, period: 'yearly' } };
    const planConfig = intervalMap[frequency] || intervalMap.monthly;

    const plan = await rzp.plans.create({
      period: planConfig.period,
      interval: planConfig.interval,
      item: { name: service_name, amount: Math.round(parseFloat(amount) * 100), currency: 'INR', description: service_name }
    });

    // Create subscription on the plan
    const subscription = await rzp.subscriptions.create({
      plan_id: plan.id,
      total_count: 120, // 10 years max
      quantity: 1,
      notes: { user_id: req.user.id, service: service_name }
    });

    const [result] = await db.query(
      'INSERT INTO payment_mandates (user_id, razorpay_subscription_id, razorpay_plan_id, service_name, amount, frequency, status, notes) VALUES (?,?,?,?,?,?,?,?)',
      [req.user.id, subscription.id, plan.id, service_name, amount, frequency, 'pending', notes || null]
    );

    res.status(201).json({
      mandate_id: result.insertId,
      subscription_id: subscription.id,
      short_url: subscription.short_url,
      key: process.env.RAZORPAY_KEY_ID,
      message: 'Mandate created. Share the payment link or use the checkout.'
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/payments/mandates ── Get all mandates for user
exports.getMandates = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM payment_mandates WHERE user_id=? ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/mandates/:id/pause ── Pause a mandate
exports.pauseMandate = async (req, res) => {
  try {
    const { pause_days = 14 } = req.body;
    const [rows] = await db.query('SELECT * FROM payment_mandates WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Mandate not found.' });

    const pauseUntil = new Date();
    pauseUntil.setDate(pauseUntil.getDate() + parseInt(pause_days));

    await db.query(
      'UPDATE payment_mandates SET status="paused", pause_until=?, resume_date=?, updated_at=NOW() WHERE id=? AND user_id=?',
      [pauseUntil.toISOString().slice(0, 10), pauseUntil.toISOString().slice(0, 10), req.params.id, req.user.id]
    );

    res.json({ message: 'Mandate paused until ' + pauseUntil.toDateString() + '. Will auto-resume on that date.', pause_until: pauseUntil.toISOString().slice(0, 10) });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/mandates/:id/resume ── Resume a paused mandate
exports.resumeMandate = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM payment_mandates WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Mandate not found.' });

    await db.query(
      'UPDATE payment_mandates SET status="active", pause_until=NULL, resume_date=NULL, updated_at=NOW() WHERE id=? AND user_id=?',
      [req.params.id, req.user.id]
    );

    res.json({ message: 'Mandate resumed successfully.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/mandates/:id/cancel ── Cancel a mandate
exports.cancelMandate = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM payment_mandates WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'Mandate not found.' });

    // Cancel on Razorpay if subscription exists
    if (rows[0].razorpay_subscription_id) {
      try {
        const rzp = getRazorpay();
        await rzp.subscriptions.cancel(rows[0].razorpay_subscription_id);
      } catch (e) { /* subscription may already be cancelled */ }
    }

    await db.query(
      'UPDATE payment_mandates SET status="cancelled", updated_at=NOW() WHERE id=? AND user_id=?',
      [req.params.id, req.user.id]
    );

    res.json({ message: 'Mandate cancelled successfully.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/payments/history ── Payment transaction history
exports.getHistory = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT pt.*, pm.service_name FROM payment_transactions pt LEFT JOIN payment_mandates pm ON pm.id=pt.mandate_id WHERE pt.user_id=? ORDER BY pt.created_at DESC LIMIT 50',
      [req.user.id]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/sync-captured ── Backfill captured payments into transactions table
exports.syncCaptured = async (req, res) => {
  try {
    const [captured] = await db.query(
      `SELECT pt.* FROM payment_transactions pt
       WHERE pt.user_id = ? AND pt.status = 'captured' AND pt.razorpay_payment_id IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM transactions t
           WHERE t.transaction_id_external = pt.razorpay_payment_id AND t.user_id = pt.user_id
         )`,
      [req.user.id]
    );

    let synced = 0;
    for (const pt of captured) {
      await lifecycle.syncCapturedPayment({
        userId:            pt.user_id,
        amount:            pt.amount,
        description:       pt.description,
        razorpayPaymentId: pt.razorpay_payment_id,
        createdAt:         pt.created_at,
      });
      synced++;
    }

    res.json({ message: `Synced ${synced} captured payment(s) to transactions.`, synced });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/upi/validate ── Validate UPI ID
exports.validateUPI = async (req, res) => {
  try {
    const { upi_id } = req.body;
    if (!upi_id) return res.status(400).json({ error: 'UPI ID is required.' });

    // UPI format validation
    const upiRegex = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9]+$/;
    if (!upiRegex.test(upi_id)) {
      return res.json({ upi_id, is_valid: false, is_known_bank: false, bank_handle: null, message: 'Invalid UPI ID format. Should be like: name@bankhandle' });
    }

    const handle = upi_id.split('@')[1]?.toLowerCase();

    // Known legitimate bank handles in India
    const knownHandles = {
      'okaxis': 'Axis Bank (Google Pay)',
      'okhdfcbank': 'HDFC Bank (Google Pay)',
      'okicici': 'ICICI Bank (Google Pay)',
      'oksbi': 'SBI (Google Pay)',
      'ybl': 'Yes Bank (PhonePe)',
      'ibl': 'IndusInd Bank (PhonePe)',
      'axl': 'Axis Bank (PhonePe)',
      'paytm': 'Paytm Payments Bank',
      'apl': 'Amazon Pay',
      'jupiteraxis': 'Jupiter (Axis Bank)',
      'upi': 'BHIM UPI',
      'icici': 'ICICI Bank',
      'sbi': 'State Bank of India',
      'hdfc': 'HDFC Bank',
      'kotak': 'Kotak Mahindra Bank',
      'pnb': 'Punjab National Bank',
      'bob': 'Bank of Baroda',
      'federal': 'Federal Bank',
      'rbl': 'RBL Bank',
      'idfc': 'IDFC First Bank',
      'indus': 'IndusInd Bank',
      'aubank': 'AU Small Finance Bank',
      'freecharge': 'Freecharge',
      'mobikwik': 'MobiKwik',
      'airtel': 'Airtel Payments Bank',
      'jio': 'Jio Payments Bank'
    };

    const bankName = knownHandles[handle];
    const isKnown = !!bankName;

    // Check for suspicious patterns
    const suspiciousPatterns = ['pm-', 'pmcares', 'rbi', 'helpline', 'lottery', 'prize', 'refund', 'income-tax'];
    const isSuspicious = suspiciousPatterns.some(p => upi_id.toLowerCase().includes(p));

    if (isSuspicious) {
      return res.json({ upi_id, is_valid: true, is_known_bank: false, is_suspicious: true, bank_handle: handle, message: '⚠️ This UPI ID contains suspicious keywords. Do NOT send money — this may be a scam.' });
    }

    res.json({
      upi_id,
      is_valid: true,
      is_known_bank: isKnown,
      is_suspicious: false,
      bank_handle: handle,
      bank_name: bankName || 'Unknown bank handle',
      message: isKnown ? '✅ Valid UPI ID — registered with ' + bankName + '. Safe to proceed.' : '⚠️ UPI ID format is valid but bank handle is not recognized. Verify with the recipient before sending.'
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/qr ── Generate QR code for receiving payment
exports.generateQR = async (req, res) => {
  try {
    const { amount, description } = req.body;

    // Try Razorpay QR first
    try {
      const rzp = getRazorpay();
      const qrPayload = {
        type: 'upi_qr',
        name: 'FINLIFE Payment',
        usage: 'single_use',
        fixed_amount: !!amount,
        description: description || 'Payment via FINLIFE',
        close_by: Math.floor(Date.now() / 1000) + 3600
      };
      if (amount) qrPayload.payment_amount = Math.round(parseFloat(amount) * 100);

      const qr = await rzp.qrCode.create(qrPayload);
      return res.json({ qr_id: qr.id, image_url: qr.image_url, amount, description, source: 'razorpay' });
    } catch (rzpError) {
      // Fallback: generate UPI deep link QR using a free QR API
      // This creates a standard UPI QR that any app can scan
      const upiString = amount
        ? `upi://pay?pa=finlife@upi&pn=FINLIFE&am=${amount}&cu=INR&tn=${encodeURIComponent(description || 'Payment')}`
        : `upi://pay?pa=finlife@upi&pn=FINLIFE&cu=INR&tn=${encodeURIComponent(description || 'Payment')}`;

      const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(upiString)}`;

      return res.json({
        qr_id: 'local_' + Date.now(),
        image_url: qrImageUrl,
        amount,
        description,
        source: 'upi_deeplink',
        note: 'Using UPI deep link QR. For Razorpay QR, activate your account at razorpay.com'
      });
    }
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── GET /api/payments/finlife-qr ── FinLife's own QR for subscription payments
exports.getFinlifeQR = async (req, res) => {
  try {
    const { amount, plan } = req.query;
    const upiId = process.env.FINLIFE_UPI_ID || 'acharyyaavipsa@oksbi';
    const upiName = process.env.FINLIFE_UPI_NAME || 'FINLIFE';
    const note = plan ? `FINLIFE ${plan} Plan` : 'FINLIFE Subscription';
    const upiString = amount
      ? `upi://pay?pa=${upiId}&pn=${encodeURIComponent(upiName)}&am=${amount}&cu=INR&tn=${encodeURIComponent(note)}`
      : `upi://pay?pa=${upiId}&pn=${encodeURIComponent(upiName)}&cu=INR&tn=${encodeURIComponent(note)}`;
    const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(upiString)}`;
    res.json({ image_url: qrImageUrl, upi_id: upiId, upi_name: upiName, amount, plan });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/webhook ── Razorpay webhook handler
exports.webhook = async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const body = JSON.stringify(req.body);
    const expectedSig = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(body).digest('hex');

    if (signature !== expectedSig) return res.status(400).json({ error: 'Invalid webhook signature.' });

    const { event, payload } = req.body;

    if (event === 'payment.captured') {
      const payment = payload.payment.entity;
      await lifecycle.updatePaymentTxnStatus(payment.order_id, 'captured', {
        razorpayPaymentId: payment.id
      });
      // Sync to transactions table (idempotent)
      const [ptRows] = await db.query(
        'SELECT * FROM payment_transactions WHERE razorpay_order_id = ?',
        [payment.order_id]
      );
      if (ptRows.length) {
        await lifecycle.syncCapturedPayment({
          userId:            ptRows[0].user_id,
          amount:            ptRows[0].amount,
          description:       ptRows[0].description,
          razorpayPaymentId: payment.id,
          createdAt:         ptRows[0].created_at,
        });
      }
    }

    if (event === 'payment.failed') {
      const payment = payload.payment.entity;
      const reason = payment.error_description || payment.error_code || 'Payment failed';
      await lifecycle.updatePaymentTxnStatus(payment.order_id, 'failed', {
        failureReason: reason
      });
      console.log(`[Webhook] Payment failed for order ${payment.order_id}: ${reason}`);
    }

    if (event === 'refund.created' || event === 'refund.processed') {
      const refund = payload.refund.entity;
      // Find the transaction by razorpay_payment_id and mark refunded
      const [txRows] = await db.query(
        'SELECT id FROM transactions WHERE transaction_id_external = ?',
        [refund.payment_id]
      );
      for (const tx of txRows) {
        await lifecycle.markRefunded(tx.id);
      }
      await db.query(
        'UPDATE payment_transactions SET status = "refunded" WHERE razorpay_payment_id = ?',
        [refund.payment_id]
      );
    }

    if (event === 'subscription.charged') {
      const sub = payload.subscription.entity;
      await db.query(
        'UPDATE payment_mandates SET status="active", charge_count=charge_count+1, total_charged=total_charged+? WHERE razorpay_subscription_id=?',
        [sub.plan_id ? parseFloat(sub.plan_id) : 0, sub.id]
      );
    }

    if (event === 'subscription.cancelled') {
      const sub = payload.subscription.entity;
      await db.query('UPDATE payment_mandates SET status="cancelled" WHERE razorpay_subscription_id=?', [sub.id]);
    }

    res.json({ status: 'ok' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/payments/p2p ── User-to-user (P2P) transfer
exports.p2pTransfer = async (req, res) => {
  try {
    const { receiver_id, amount, note } = req.body;

    if (!receiver_id) return res.status(400).json({ error: 'receiver_id is required.' });
    if (!amount)      return res.status(400).json({ error: 'amount is required.' });

    const result = await transferMoney(
      req.user.id,
      parseInt(receiver_id, 10),
      amount,
      note || ''
    );

    // Update spending patterns for both users (non-blocking)
    const month = new Date().toISOString().slice(0, 7);
    const updatePatterns = async (userId) => {
      try {
        await db.query(`
          INSERT INTO spending_patterns
            (user_id, pattern_month, total_income, total_spent,
             food_spending, transport_spending, shopping_spending, entertainment_spending,
             health_spending, subscription_spending, utilities_spending,
             late_night_spending, weekend_spending, post_salary_spending)
          SELECT ?, ?,
            SUM(CASE WHEN type='credit' THEN amount ELSE 0 END),
            SUM(CASE WHEN type='debit'  THEN amount ELSE 0 END),
            SUM(CASE WHEN category='food'         AND type='debit' THEN amount ELSE 0 END),
            SUM(CASE WHEN category='transport'    AND type='debit' THEN amount ELSE 0 END),
            SUM(CASE WHEN category='shopping'     AND type='debit' THEN amount ELSE 0 END),
            SUM(CASE WHEN category='entertainment'AND type='debit' THEN amount ELSE 0 END),
            SUM(CASE WHEN category='health'       AND type='debit' THEN amount ELSE 0 END),
            SUM(CASE WHEN category='subscription' AND type='debit' THEN amount ELSE 0 END),
            SUM(CASE WHEN category='utilities'    AND type='debit' THEN amount ELSE 0 END),
            SUM(CASE WHEN type='debit' AND HOUR(transaction_date)>=22 THEN amount ELSE 0 END),
            SUM(CASE WHEN type='debit' AND DAYOFWEEK(transaction_date) IN (1,7) THEN amount ELSE 0 END),
            SUM(CASE WHEN type='debit' AND DAY(transaction_date)<=5 THEN amount ELSE 0 END)
          FROM transactions WHERE user_id=? AND DATE_FORMAT(transaction_date,'%Y-%m')=?
          ON DUPLICATE KEY UPDATE
            total_income=VALUES(total_income), total_spent=VALUES(total_spent),
            food_spending=VALUES(food_spending), transport_spending=VALUES(transport_spending),
            shopping_spending=VALUES(shopping_spending), entertainment_spending=VALUES(entertainment_spending),
            health_spending=VALUES(health_spending), subscription_spending=VALUES(subscription_spending),
            utilities_spending=VALUES(utilities_spending), late_night_spending=VALUES(late_night_spending),
            weekend_spending=VALUES(weekend_spending), post_salary_spending=VALUES(post_salary_spending)`,
          [userId, `${month}-01`, userId, month]
        );
      } catch (e) { /* non-blocking — do not fail the transfer */ }
    };
    updatePatterns(req.user.id);
    updatePatterns(parseInt(receiver_id, 10));

    res.status(201).json({
      success: true,
      reference_id:   result.reference_id,
      sender_tx_id:   result.sender_tx_id,
      receiver_tx_id: result.receiver_tx_id,
      amount,
      message: 'Transfer successful.'
    });
  } catch (err) {
    const status = err.message.includes('not found') ? 404
                 : err.message.includes('yourself')  ? 400
                 : err.message.includes('positive')  ? 400
                 : 500;
    res.status(status).json({ error: err.message });
  }
};

// ── POST /api/payments/refund ── Issue a refund for a captured payment
exports.refundPayment = async (req, res) => {
  try {
    const { razorpay_payment_id, amount, reason } = req.body;
    if (!razorpay_payment_id) return res.status(400).json({ error: 'razorpay_payment_id is required.' });

    // Verify the payment belongs to this user
    const [ptRows] = await db.query(
      'SELECT * FROM payment_transactions WHERE razorpay_payment_id = ? AND user_id = ?',
      [razorpay_payment_id, req.user.id]
    );
    if (!ptRows.length) return res.status(404).json({ error: 'Payment not found.' });
    if (ptRows[0].status !== 'captured') return res.status(400).json({ error: 'Only captured payments can be refunded.' });

    const rzp = getRazorpay();
    const refundPayload = { speed: 'normal', notes: { reason: reason || 'Refund requested' } };
    if (amount) refundPayload.amount = Math.round(parseFloat(amount) * 100);

    const refund = await rzp.payments.refund(razorpay_payment_id, refundPayload);

    // Update payment_transactions status
    await db.query(
      'UPDATE payment_transactions SET status = "refunded" WHERE razorpay_payment_id = ? AND user_id = ?',
      [razorpay_payment_id, req.user.id]
    );

    // Mark transactions row as refunded
    const [txRows] = await db.query(
      'SELECT id FROM transactions WHERE transaction_id_external = ? AND user_id = ?',
      [razorpay_payment_id, req.user.id]
    );
    for (const tx of txRows) {
      await lifecycle.markRefunded(tx.id);
    }

    res.json({ success: true, refund_id: refund.id, amount: refund.amount / 100, message: 'Refund initiated successfully.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
exports.autoResumeScheduler = async () => {
  try {
    const [paused] = await db.query(
      'SELECT * FROM payment_mandates WHERE status="paused" AND resume_date <= CURDATE()'
    );
    for (const mandate of paused) {
      await db.query('UPDATE payment_mandates SET status="active", pause_until=NULL, resume_date=NULL WHERE id=?', [mandate.id]);
      await db.query(
        'INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)',
        [mandate.user_id, 'Autopay Resumed', mandate.service_name + ' autopay has been automatically resumed.', 'subscription_alert', 'medium']
      );
    }
    if (paused.length) console.log('[PaymentScheduler] Auto-resumed ' + paused.length + ' mandate(s).');
  } catch (e) { console.error('[PaymentScheduler] Error:', e.message); }
};

// ── Auto-resume scheduler (called by cron) ──
exports.autoResumeScheduler = async () => {
  try {
    const [paused] = await db.query(
      'SELECT * FROM payment_mandates WHERE status="paused" AND resume_date <= CURDATE()'
    );
    for (const mandate of paused) {
      await db.query('UPDATE payment_mandates SET status="active", pause_until=NULL, resume_date=NULL WHERE id=?', [mandate.id]);
      await db.query(
        'INSERT INTO notifications (user_id, title, message, type, priority) VALUES (?,?,?,?,?)',
        [mandate.user_id, 'Autopay Resumed', mandate.service_name + ' autopay has been automatically resumed.', 'subscription_alert', 'medium']
      );
    }
    if (paused.length) console.log('[PaymentScheduler] Auto-resumed ' + paused.length + ' mandate(s).');
  } catch (e) { console.error('[PaymentScheduler] Error:', e.message); }
};
