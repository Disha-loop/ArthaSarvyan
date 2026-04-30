const db     = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt    = require('jsonwebtoken');

const generateToken = (admin) =>
  jwt.sign(
    { id: admin.id, email: admin.email, is_admin: true },
    process.env.JWT_SECRET,
    { expiresIn: '8h' }
  );

// POST /api/admin/register
exports.register = async (req, res) => {
  try {
    const { name, email, password, admin_secret } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'name, email and password are required.' });
    }

    // Protect registration with a secret key from .env
    const expectedSecret = process.env.ADMIN_SECRET || 'finlife_admin_2024';
    if (admin_secret !== expectedSecret) {
      return res.status(403).json({ error: 'Invalid admin secret. Registration denied.' });
    }

    const [existing] = await db.query('SELECT id FROM users WHERE email=?', [email]);
    if (existing.length) {
      return res.status(409).json({ error: 'Email already registered.' });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const [result] = await db.query(
      `INSERT INTO users (full_name, email, password_hash, is_admin, subscription_plan)
       VALUES (?, ?, ?, 1, 'free')`,
      [name, email, password_hash]
    );

    // Log admin creation
    await db.query(
      `INSERT INTO admin_activity_log (admin_id, action, details) VALUES (?, ?, ?)`,
      [result.insertId, 'ADMIN_REGISTERED', `Admin account created for ${email}`]
    ).catch(() => {}); // table may not exist yet — safe to ignore

    const admin = { id: result.insertId, email };
    res.status(201).json({
      message: 'Admin account created successfully.',
      token: generateToken(admin),
      admin: { id: result.insertId, name, email, is_admin: true }
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/admin/login
exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const [rows] = await db.query(
      'SELECT * FROM users WHERE email=? AND is_admin=1',
      [email]
    );
    if (!rows.length) {
      return res.status(401).json({ error: 'Invalid credentials or not an admin account.' });
    }

    const admin = rows[0];
    const match = await bcrypt.compare(password, admin.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    // Log login
    await db.query(
      `INSERT INTO admin_activity_log (admin_id, action, details) VALUES (?, ?, ?)`,
      [admin.id, 'ADMIN_LOGIN', `Admin logged in from ${req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown'}`]
    ).catch(() => {});

    res.json({
      token: generateToken(admin),
      admin: { id: admin.id, name: admin.full_name, email: admin.email, is_admin: true }
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// GET /api/admin/requests — all heir access requests
exports.getAllRequests = async (req, res) => {
  try {
    const { status } = req.query; // optional filter: pending, approved, rejected
    let query = `
      SELECT r.*,
             u.full_name AS owner_name,
             u.email     AS owner_email
      FROM legacy_access_requests r
      JOIN users u ON u.id = r.user_id
    `;
    const params = [];
    if (status) {
      query += ' WHERE r.status = ?';
      params.push(status);
    }
    query += ' ORDER BY r.created_at DESC';

    const [rows] = await db.query(query, params);
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/admin/approve/:id
exports.approveRequest = async (req, res) => {
  try {
    const { notes } = req.body;
    const [rows] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=?',
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });
    if (rows[0].status === 'approved') {
      return res.status(400).json({ error: 'Request is already approved.' });
    }

    // Generate OTP
    const otp     = Math.floor(100000 + Math.random() * 900000).toString();
    const expires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await db.query(
      `UPDATE legacy_access_requests
       SET verified_by_admin = 1,
           admin_notes       = ?,
           verified_at       = NOW(),
           status            = 'approved',
           otp_code          = ?,
           otp_expires_at    = ?,
           otp_verified      = 0
       WHERE id = ?`,
      [notes || 'Approved by admin.', otp, expires, req.params.id]
    );

    // Send OTP + approval emails
    const { sendOtpToNominee, sendHeirRequestApprovedNotification } = require('../utils/emailService');
    sendOtpToNominee(rows[0].requester_email, rows[0].requester_name, otp).catch(() => {});
    sendHeirRequestApprovedNotification(rows[0].requester_email, rows[0].requester_name, req.params.id).catch(() => {});

    // Log action
    await db.query(
      `INSERT INTO admin_activity_log (admin_id, action, details, request_id) VALUES (?, ?, ?, ?)`,
      [req.user.id, 'REQUEST_APPROVED', notes || 'Approved by admin.', req.params.id]
    ).catch(() => {});

    res.json({ message: 'Request approved. OTP sent to nominee.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/admin/reject/:id
exports.rejectRequest = async (req, res) => {
  try {
    const { reason } = req.body;
    const [rows] = await db.query(
      'SELECT * FROM legacy_access_requests WHERE id=?',
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Request not found.' });

    await db.query(
      `UPDATE legacy_access_requests
       SET status            = 'rejected',
           verified_by_admin = 0,
           admin_notes       = ?,
           verified_at       = NOW()
       WHERE id = ?`,
      [reason || 'Rejected by admin.', req.params.id]
    );

    // Log action
    await db.query(
      `INSERT INTO admin_activity_log (admin_id, action, details, request_id) VALUES (?, ?, ?, ?)`,
      [req.user.id, 'REQUEST_REJECTED', reason || 'Rejected by admin.', req.params.id]
    ).catch(() => {});

    res.json({ message: 'Request rejected.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// GET /api/admin/activity-log
exports.getActivityLog = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT l.*, u.full_name AS admin_name
       FROM admin_activity_log l
       JOIN users u ON u.id = l.admin_id
       ORDER BY l.created_at DESC
       LIMIT 100`
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// GET /api/admin/stats
exports.getStats = async (req, res) => {
  try {
    const [[total]]    = await db.query('SELECT COUNT(*) AS n FROM legacy_access_requests');
    const [[pending]]  = await db.query('SELECT COUNT(*) AS n FROM legacy_access_requests WHERE status="pending"');
    const [[approved]] = await db.query('SELECT COUNT(*) AS n FROM legacy_access_requests WHERE status="approved"');
    const [[rejected]] = await db.query('SELECT COUNT(*) AS n FROM legacy_access_requests WHERE status="rejected"');
    const [[unverified]] = await db.query('SELECT COUNT(*) AS n FROM legacy_access_requests WHERE status="pending" AND verified_by_admin=0');
    res.json({
      total:      total.n,
      pending:    pending.n,
      approved:   approved.n,
      rejected:   rejected.n,
      needs_review: unverified.n
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
