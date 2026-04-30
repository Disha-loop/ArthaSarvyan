const db = require('../config/db');

const SUPPORTED_BANKS = [
  'SBI', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra Bank',
  'Bank of Baroda', 'Punjab National Bank', 'Canara Bank', 'Union Bank of India',
  'Bank of India', 'IndusInd Bank', 'Yes Bank', 'IDFC First Bank', 'Federal Bank',
  'South Indian Bank', 'Karnataka Bank', 'Karur Vysya Bank', 'City Union Bank',
  'Tamilnad Mercantile Bank', 'Dhanlaxmi Bank', 'RBL Bank', 'Bandhan Bank',
  'AU Small Finance Bank', 'Ujjivan Small Finance Bank', 'Jana Small Finance Bank',
  'Bajaj Finserv', 'Tata Capital', 'Mahindra Finance', 'Muthoot Finance',
  'IIFL Finance', 'Aditya Birla Finance', 'HDB Financial Services',
  'Cholamandalam Finance', 'Shriram Finance', 'L&T Finance'
];

// GET /api/banks/supported
exports.getSupportedBanks = (req, res) => {
  res.json(SUPPORTED_BANKS);
};

// GET /api/banks/accounts
exports.getAccounts = async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM user_bank_accounts WHERE user_id=? ORDER BY is_primary DESC, created_at ASC',
      [req.user.id]
    );
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// POST /api/banks/accounts
exports.addAccount = async (req, res) => {
  try {
    const { bank_name, account_type, ifsc_code, upi_id, is_primary } = req.body;
    if (!bank_name) return res.status(400).json({ error: 'Bank name is required.' });

    // If setting as primary, unset others
    if (is_primary) {
      await db.query('UPDATE user_bank_accounts SET is_primary=0 WHERE user_id=?', [req.user.id]);
    }

    // Check if already exists
    const [existing] = await db.query(
      'SELECT id FROM user_bank_accounts WHERE user_id=? AND bank_name=? AND account_type=?',
      [req.user.id, bank_name, account_type || 'savings']
    );
    if (existing.length) return res.status(409).json({ error: 'This bank account type is already registered.' });

    const [result] = await db.query(
      `INSERT INTO user_bank_accounts (user_id, bank_name, account_type, ifsc_code, upi_id, is_primary)
       VALUES (?,?,?,?,?,?)`,
      [req.user.id, bank_name, account_type || 'savings', ifsc_code || null, upi_id || null, is_primary ? 1 : 0]
    );
    res.status(201).json({ id: result.insertId, message: 'Bank account added.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// PUT /api/banks/accounts/:id/primary
exports.setPrimary = async (req, res) => {
  try {
    await db.query('UPDATE user_bank_accounts SET is_primary=0 WHERE user_id=?', [req.user.id]);
    await db.query('UPDATE user_bank_accounts SET is_primary=1 WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Primary bank updated.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// DELETE /api/banks/accounts/:id
exports.deleteAccount = async (req, res) => {
  try {
    await db.query('DELETE FROM user_bank_accounts WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
    res.json({ message: 'Bank account removed.' });
  } catch (err) { res.status(500).json({ error: err.message }); }
};
