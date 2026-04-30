const db       = require('../config/db');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
});

const generateToken = (user) =>
  jwt.sign({ id: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '7d' });

// POST /api/auth/register
exports.register = async (req, res) => {
  try {
    const { full_name, email, phone, password, monthly_income, salary_date, city } = req.body;
    if (!full_name || !email || !password)
      return res.status(400).json({ error: 'Name, email and password are required.' });

    const [existing] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length) return res.status(409).json({ error: 'Email already registered.' });

    const password_hash = await bcrypt.hash(password, 10);
    const [result] = await db.query(
      `INSERT INTO users (full_name, email, phone, password_hash, monthly_income, salary_date, city)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [full_name, email, phone || null, password_hash, monthly_income || 0, salary_date || 1, city || null]
    );

    const user = { id: result.insertId, email };
    res.status(201).json({ token: generateToken(user), user: { id: user.id, full_name, email } });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/auth/login
exports.login = async (req, res) => {
  try {
    const { email, password, latitude, longitude } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

    const [rows] = await db.query('SELECT * FROM users WHERE email = ?', [email]);
    if (!rows.length) return res.status(401).json({ error: 'Invalid credentials.' });

    const user = rows[0];
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials.' });

    // Log login session
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || null;
    const ua = req.headers['user-agent'] || null;
    await db.query(
      `INSERT INTO login_sessions (user_id, ip_address, user_agent, latitude, longitude) VALUES (?,?,?,?,?)`,
      [user.id, ip, ua, latitude || null, longitude || null]
    ).catch(() => {});

    // Update last_checkin on every login so the Dead-Man Switch tracks real activity
    await db.query(
      'UPDATE users SET last_checkin = NOW(), deadman_warned = 0 WHERE id = ?',
      [user.id]
    ).catch(() => {});

    res.json({
      token: generateToken(user),
      user: { id: user.id, full_name: user.full_name, email: user.email, subscription_plan: user.subscription_plan, profile_picture: user.profile_picture }
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// GET /api/auth/profile
exports.getProfile = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT id, full_name, email, phone, monthly_income, monthly_investment_target, risk_profile, subscription_plan, salary_date, city, profile_picture, created_at FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });
    res.json(rows[0]);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// PUT /api/auth/profile
exports.updateProfile = async (req, res) => {
  try {
    const { full_name, phone, monthly_income, monthly_investment_target, risk_profile, salary_date, city } = req.body;
    await db.query(
      `UPDATE users SET full_name=?, phone=?, monthly_income=?, monthly_investment_target=?, risk_profile=?, salary_date=?, city=? WHERE id=?`,
      [full_name, phone, monthly_income, monthly_investment_target, risk_profile, salary_date, city, req.user.id]
    );
    res.json({ message: 'Profile updated successfully.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// PUT /api/auth/email
exports.updateEmail = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

    const [rows] = await db.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });

    const match = await bcrypt.compare(password, rows[0].password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid password.' });

    const [existing] = await db.query('SELECT id FROM users WHERE email = ? AND id != ?', [email, req.user.id]);
    if (existing.length) return res.status(409).json({ error: 'Email already in use.' });

    await db.query('UPDATE users SET email = ? WHERE id = ?', [email, req.user.id]);
    res.json({ message: 'Email updated successfully.', email });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// PUT /api/auth/password  (logged-in user changes password)
exports.changePassword = async (req, res) => {
  try {
    const { current_password, new_password } = req.body;
    if (!current_password || !new_password)
      return res.status(400).json({ error: 'Current and new password are required.' });
    if (new_password.length < 6)
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });

    const [rows] = await db.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
    if (!rows.length) return res.status(404).json({ error: 'User not found.' });

    const match = await bcrypt.compare(current_password, rows[0].password_hash);
    if (!match) return res.status(401).json({ error: 'Current password is incorrect.' });

    const hash = await bcrypt.hash(new_password, 10);
    await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [hash, req.user.id]);
    res.json({ message: 'Password changed successfully.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/auth/forgot-password  (send OTP to email)
exports.forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email is required.' });

    const [rows] = await db.query('SELECT id, full_name FROM users WHERE email = ?', [email]);
    if (!rows.length) return res.status(404).json({ error: 'No account found with this email.' });

    const user = rows[0];
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Invalidate old OTPs
    await db.query('UPDATE password_reset_otps SET used=1 WHERE user_id=?', [user.id]);

    // Save new OTP
    await db.query(
      'INSERT INTO password_reset_otps (user_id, otp, expires_at) VALUES (?,?,?)',
      [user.id, otp, expiresAt]
    );

    // Send email
    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: email,
      subject: 'FINLIFE — Password Reset OTP',
      html: `
        <div style="font-family:sans-serif;max-width:500px;margin:auto;background:#1e293b;padding:30px;border-radius:12px;color:#e2e8f0">
          <h2 style="color:#6366f1;margin-bottom:1rem">🔐 Password Reset</h2>
          <p>Hi ${user.full_name},</p>
          <p>Your OTP to reset your FINLIFE password is:</p>
          <div style="background:#0f172a;border:2px solid #6366f1;border-radius:8px;padding:20px;text-align:center;margin:20px 0">
            <span style="font-size:2.5rem;font-weight:800;letter-spacing:0.5rem;color:#6366f1">${otp}</span>
          </div>
          <p style="color:#94a3b8;font-size:0.85rem">This OTP expires in <strong>10 minutes</strong>. Do not share it with anyone.</p>
          <p style="color:#94a3b8;font-size:0.85rem">If you didn't request this, ignore this email.</p>
          <p style="color:#64748b;font-size:0.8rem;margin-top:20px">— FINLIFE Team</p>
        </div>
      `
    });

    res.json({ message: 'OTP sent to your email.', email });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/auth/verify-otp  (verify OTP + reset password)
exports.verifyOtpAndReset = async (req, res) => {
  try {
    const { email, otp, new_password } = req.body;
    if (!email || !otp || !new_password)
      return res.status(400).json({ error: 'Email, OTP and new password are required.' });
    if (new_password.length < 6)
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });

    const [users] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (!users.length) return res.status(404).json({ error: 'User not found.' });

    const userId = users[0].id;
    const [otpRows] = await db.query(
      `SELECT * FROM password_reset_otps
       WHERE user_id=? AND otp=? AND used=0 AND expires_at > NOW()
       ORDER BY created_at DESC LIMIT 1`,
      [userId, otp]
    );

    if (!otpRows.length) return res.status(400).json({ error: 'Invalid or expired OTP.' });

    const hash = await bcrypt.hash(new_password, 10);
    await db.query('UPDATE users SET password_hash=? WHERE id=?', [hash, userId]);
    await db.query('UPDATE password_reset_otps SET used=1 WHERE id=?', [otpRows[0].id]);

    res.json({ message: 'Password reset successfully. You can now log in.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/auth/upload-avatar  (base64 profile picture)
exports.uploadAvatar = async (req, res) => {
  try {
    const { image } = req.body; // base64 data URL
    if (!image) return res.status(400).json({ error: 'Image is required.' });
    if (image.length > 2 * 1024 * 1024) // 2MB limit
      return res.status(400).json({ error: 'Image too large. Max 2MB.' });

    await db.query('UPDATE users SET profile_picture=? WHERE id=?', [image, req.user.id]);
    res.json({ message: 'Profile picture updated.', profile_picture: image });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// GET /api/auth/login-history
exports.getLoginHistory = async (req, res) => {
  try {
    const [rows] = await db.query(
      `SELECT id, ip_address, user_agent, latitude, longitude, logged_in_at
       FROM login_sessions WHERE user_id=? ORDER BY logged_in_at DESC LIMIT 50`,
      [req.user.id]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/auth/update-session-location
exports.updateSessionLocation = async (req, res) => {
  try {
    const { session_id, latitude, longitude } = req.body;
    if (!session_id || !latitude || !longitude)
      return res.status(400).json({ error: 'session_id, latitude and longitude are required.' });

    await db.query(
      'UPDATE login_sessions SET latitude=?, longitude=? WHERE id=? AND user_id=?',
      [latitude, longitude, session_id, req.user.id]
    );
    res.json({ message: 'Location updated.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/auth/send-plus-welcome
exports.sendPlusWelcomeEmail = async (req, res) => {
  try {
    const { email, fullName } = req.body;
    if (!email || !fullName) return res.status(400).json({ error: 'Email and fullName are required.' });
    const { sendPlusPlanWelcomeEmail } = require('../utils/emailService');
    await sendPlusPlanWelcomeEmail(email, fullName);
    res.json({ message: 'Plus plan welcome email sent successfully!', email });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/auth/admin/register ────────────────────────────────────────────
exports.adminRegister = async (req, res) => {
  try {
    const { full_name, email, password, admin_secret } = req.body;
    if (!full_name || !email || !password || !admin_secret)
      return res.status(400).json({ error: 'full_name, email, password and admin_secret are required.' });

    if (admin_secret !== process.env.ADMIN_SECRET)
      return res.status(403).json({ error: 'Invalid admin secret key.' });

    const [existing] = await db.query('SELECT id FROM users WHERE email=?', [email]);
    if (existing.length) return res.status(409).json({ error: 'Email already registered.' });

    // Ensure is_admin column exists
    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin TINYINT(1) DEFAULT 0`).catch(() => {});

    const password_hash = await bcrypt.hash(password, 10);
    const [result] = await db.query(
      `INSERT INTO users (full_name, email, password_hash, is_admin) VALUES (?,?,?,1)`,
      [full_name, email, password_hash]
    );

    const user = { id: result.insertId, email, is_admin: true };
    const token = jwt.sign({ id: user.id, email, is_admin: true }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: user.id, full_name, email, is_admin: true } });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── POST /api/auth/admin/login ───────────────────────────────────────────────
exports.adminLogin = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

    await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin TINYINT(1) DEFAULT 0`).catch(() => {});

    const [rows] = await db.query('SELECT * FROM users WHERE email=? AND is_admin=1', [email]);
    if (!rows.length) return res.status(401).json({ error: 'Invalid credentials or not an admin account.' });

    const match = await bcrypt.compare(password, rows[0].password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials.' });

    const user = rows[0];
    const token = jwt.sign({ id: user.id, email: user.email, is_admin: true }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: user.id, full_name: user.full_name, email: user.email, is_admin: true } });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
