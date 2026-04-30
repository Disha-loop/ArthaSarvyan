const jwt = require('jsonwebtoken');
const db  = require('../config/db');

/**
 * Admin authentication middleware.
 * Verifies JWT and confirms is_admin = 1 in DB.
 * Use AFTER no other auth middleware — this is standalone.
 */
module.exports = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Admin access denied. No token provided.' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;

    // Double-check is_admin in DB (not just JWT payload)
    const [rows] = await db.query('SELECT is_admin FROM users WHERE id=?', [decoded.id]);
    if (!rows.length || !rows[0].is_admin) {
      return res.status(403).json({ error: 'Admin access required.' });
    }

    next();
  } catch (err) {
    res.status(403).json({ error: 'Invalid or expired admin token.' });
  }
};
